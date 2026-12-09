import { Matrix4, Quaternion, Raycaster, Mesh, MeshBasicMaterial, DoubleSide, Vector2, Vector4 } from 'three/webgpu';
import { TAU, clamp, lerp, v3 } from './geometry.js';

const settle = 1.55;
const ease = x => { x = clamp(x); return x * x * (3 - 2 * x); };
const strokes = [
  { start:4.10,end:5.21,from:[0.3,-0.65],via:[-0.46,-0.36],to:[-0.30,-0.42] },
  { start:11.76,end:12.90,from:[-0.2,-0.65],via:[0.55,-0.37],to:[0.44,-0.48] },
];

function distanceToStroke(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const lengthSq = dx * dx + dy * dy;
  const t = lengthSq > 0 ? clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq) : 0;
  return Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t);
}

export function makeLeafTouch({ canvas, set, uLoop }, camera, hanger, ball) {
  const demo = Number(set.demo) === 1;
  const leaves = [], toView = new Matrix4(), sample = v3(), ballCenter = v3();
  const facing = v3(), fold = new Quaternion(), roll = new Quaternion(), identity = new Quaternion();
  const demoPoint = new Vector2();
  const point = new Vector2(), previous = new Vector2();
  let paused = false;
  let falling, brushTravel = 0, dragTravel = 0;
  let pointer = null, previousAt = -Infinity, lastHit = -Infinity, epoch = 0;
  const seconds = () => performance.now() / 1000;
  const pickMaterial=new MeshBasicMaterial({side:DoubleSide}), raycaster=new Raycaster();
  const bendPose=new Quaternion(), pickPoint=v3(), rayOrigin=v3(), rayDirection=v3(0,0,-1);
  const hits=[], blocked=[];
  let lastShake=-Infinity;

  // Hit the visible, currently bent triangle under the swept pointer.
  // These meshes exist only for picking. Rebuild the nearby blade positions
  // on contact; no readback or per-frame deformation on the CPU is needed.
  function pick(a,b) {
    const candidates=[];
    for(let id=0;id<leaves.length;id++) {
      const l=leaves[id];
      if(falling.slots[id].stage!=='attached') continue;
      l.pivot.getWorldPosition(pickPoint);
      if(distanceToStroke(pickPoint,a,b)>l.span) continue;
      if(!l.pickMesh) {
        const g=l.geometry.clone();
        l.pickMesh=new Mesh(g,pickMaterial);
        l.pickMesh.userData.leaf=id;
      }
      const g=l.pickMesh.geometry, pos=g.attributes.position, src=l.geometry.attributes.position;
      const phase=0.87+id*1.21;
      const bend=(Math.sin(TAU*2*uLoop.value+phase)-Math.sin(phase))*0.019;
      for(let i=0;i<src.count;i++) {
        const f=l.geometry.attributes.flex.getX(i), u=clamp(f);
        bendPose.set(lerp(l.base.x,l.tip.x,u),lerp(l.base.y,l.tip.y,u),
          lerp(l.base.z,l.tip.z,u),lerp(l.base.w,l.tip.w,u)).normalize();
        pickPoint.fromBufferAttribute(src,i);
        const dz=bend*f**1.6;pickPoint.y+=0.16*dz;pickPoint.z+=dz;
        pickPoint.applyQuaternion(bendPose).add(l.pivot.position);
        pos.setXYZ(i,pickPoint.x,pickPoint.y,pickPoint.z);
      }
      g.computeBoundingSphere();g.boundingBox=null;
      l.pickMesh.matrixWorld.copy(l.pivot.parent.matrixWorld);
      candidates.push(l.pickMesh);
    }
    if(!candidates.length) return -1;
    const steps=Math.min(96,Math.max(1,Math.ceil(a.distanceTo(b)/0.025)));
    for(let i=0;i<=steps;i++) {
      rayOrigin.set(lerp(a.x,b.x,i/steps),lerp(a.y,b.y,i/steps),camera.position.z);
      raycaster.set(rayOrigin,rayDirection); hits.length=0;
      raycaster.intersectObjects(candidates,false,hits);
      if(hits.length) {
        const front=hits[0], tree=leaves[0].pivot.parent;
        raycaster.far=front.distance-0.0005;blocked.length=0;
        raycaster.intersectObjects([ball.getObjectByName('Peat'),tree.children[0],tree.children[1]],false,blocked);
        raycaster.far=Infinity;
        if(!blocked.length)return front.object.userData.leaf;
      }
    }
    return -1;
  }

  function brush(a, b, now, tap) {
    const fresh = now - lastHit >= settle;
    if (fresh) epoch = now;
    const time = now - epoch;
    const dx = b.x - a.x, dy = b.y - a.y;
    const speed = a.distanceTo(b) / Math.max(now - previousAt, 1 / 120);
    const impulse = clamp(0.87 + 0.12 * speed);
    let best = 0;
    for (const { pivot, samples, hit: stamp } of leaves) {
      // Latch the swept contact to the leaf. Moving the mouse on into empty
      // space must not take the flutter away with it. Only pointer events do
      // the hit tests; the latched impulse can then decay without another event.
      pivot.updateWorldMatrix(true, false);
      if(falling.slots[pivot.userData.leafID].stage!=='attached') continue;
      toView.multiplyMatrices(camera.matrixWorldInverse, pivot.matrixWorld);
      let distance = Infinity;
      for (const p of samples) {
        sample.copy(p).applyMatrix4(toView);
        distance = Math.min(distance, distanceToStroke(sample, a, b));
      }
      const local = 1 - ease((distance - 0.10) / 0.36);
      best = Math.max(local,best);
      const strength = Math.max(local * impulse, tap ? 0.32 : 0);
      if (fresh) stamp.set(-10, -10, 0, 1);
      if (strength < 0.035) continue;
      const age = time - stamp.y;
      const remaining = stamp.z * (1 - ease((age - 0.10) / (settle - 0.10)));
      // A weak tail at the edge of the hit radius shouldn't re-charge a
      // strong contact made earlier in the same stroke.
      if (strength < remaining * 0.84) continue;
      if (age > 0.42 || stamp.z === 0) {
        stamp.x = time;
        stamp.w = (Math.abs(dx) >= Math.abs(dy) ? dx : dy) < 0 ? -1 : 1;
      }
      stamp.y = time;
      stamp.z = Math.max(remaining, strength);
      lastHit = now;
    }
    if (now - previousAt > 0.22 || best < 0.45) brushTravel = 0;
    if (best > 0.45 && !tap) {
      brushTravel += a.distanceTo(b);
      if (brushTravel > 0.065 && falling.release(pick(a,b),now)) brushTravel=0;
    }
  }

  function locate(e) {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return false;
    point.set(lerp(camera.left, camera.right, (e.clientX - rect.left) / rect.width),
      lerp(camera.top, camera.bottom, (e.clientY - rect.top) / rect.height));
    return true;
  }
  function overBall() {
    ball.getWorldPosition(ballCenter).applyMatrix4(camera.matrixWorldInverse);
    return Math.hypot(point.x - ballCenter.x, point.y - ballCenter.y) < 0.98;
  }
  function down(e) {
    if (paused || pointer !== null || e.button !== 0 || !locate(e)) return;
    pointer = e.pointerId;
    if (e.isTrusted) canvas.setPointerCapture(pointer);
    const now = seconds(), onLeaf = falling.underFinger(point), hit=onLeaf ? -1 : pick(point,point);
    const onMoss = !onLeaf && hit<0 && overBall();
    if(hit>=0) falling.release(hit,now);
    dragTravel = brushTravel = 0;
    if (onMoss) {
      hanger.grab(point, point.x - ballCenter.x, now);
      canvas.style.cursor = 'grabbing';
    }
    if (!onLeaf) brush(point, point, now, onMoss);
    previous.copy(point);
    previousAt = now;
  }
  function move(e) {
    if (paused || (pointer !== null && e.pointerId !== pointer)) return;
    if (e.pointerType === 'touch' && pointer === null) return;
    if (!locate(e)) return;
    const now = seconds();
    if (now - previousAt < 0.24) falling?.stir(previous, point, now);
    if (hanger.held) {
      if (!point.equals(previous)) {
        hanger.move(point, now);
        const distance = point.distanceTo(previous);
        dragTravel += distance;
        if (dragTravel>0.38 && distance/Math.max(now-previousAt,0.006)>1.1 && now-lastShake>0.26) {
          if(falling.shake(now)) { lastShake=now; dragTravel=0; }
        }
      }
    } else {
      canvas.style.cursor = overBall() ? 'grab' : '';
      if (now - previousAt > 0.22 || !point.equals(previous)) {
        brush(now - previousAt < 0.22 ? previous : point, point, now, false);
      }
    }
    previous.copy(point);
    previousAt = now;
  }
  function lift(e) {
    if (pointer === null || (e.pointerId !== undefined && e.pointerId !== pointer)) return;
    const now = seconds();
    if (hanger.held && e.type === 'pointerup' && locate(e) && !point.equals(previous)) hanger.move(point, now);
    hanger.release(now);
    pointer = null;
    previousAt = -Infinity;
    canvas.style.cursor = e.type === 'pointerup' && e.pointerType === 'mouse' && overBall() ? 'grab' : '';
  }
  if (!demo) {
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointermove', move);
    for (const event of ['pointerup','pointercancel','lostpointercapture']) canvas.addEventListener(event, lift);
    canvas.addEventListener('pointerleave', () => { if (pointer === null) previousAt = -Infinity; });
    window.addEventListener('blur', lift);
  }

  function register(parts) {
    for (const { pivot, samples, hinge, phase, geometry } of parts) {
      geometry.computeBoundingSphere();
      pivot.userData.leafID=leaves.length;
      leaves.push({
      pivot, samples, hinge, phase, geometry, span:geometry.boundingSphere.center.length()+geometry.boundingSphere.radius+0.05, hit: new Vector4(-10, -10, 0, 1), base: new Vector4(), tip: new Vector4(),
      placement: new Vector4(pivot.position.x, pivot.position.y, pivot.position.z, 1),
    });
    }
    return leaves;
  }

  function update(t) {
    let now = t, demoEnergy = 0;
    if (!demo) {
      now = hanger.active || lastHit !== -Infinity ? seconds() : 0;
      if (now - lastHit >= settle) lastHit = -Infinity;
    } else {
      for (const { start, end, from, via, to } of strokes) {
        if (t < start || t >= end + settle) continue;
        const s = ease((t - start) / (end - start));
        demoPoint.set((1-s)**2 * from[0] + 2*s*(1-s)*via[0] + s*s*to[0],
          (1-s)**2 * from[1] + 2*s*(1-s)*via[1] + s*s*to[1]);
        demoEnergy = ease((t - start) / 0.12) * (1 - ease((t - end) / settle));
      }
    }
    const elapsed = hanger.update(now, demo), v = hanger.velocity;
    const gust = Math.min(1, 0.50 * v.length());
    const wind = clamp(-0.72*v.z - 0.44*v.y + 0.45*v.x, -1, 1);
    const windPhase = gust > 0 ? elapsed * TAU * 2.3 : 0;
    const active = gust > 0 || (demo ? demoEnergy > 0 : lastHit !== -Infinity);
    for (const {pivot, samples, hit, hinge, phase, base, tip} of leaves) {
      base.copy(pivot.quaternion);
      tip.copy(base);
      if (!active) continue;
      pivot.updateWorldMatrix(true, false);
      toView.multiplyMatrices(camera.matrixWorldInverse, pivot.matrixWorld);
      const e = toView.elements;
      facing.set(e[2], e[6], e[10]).normalize();
      let strength, beat, direction;
      if (demo) {
        let nearest = Infinity;
        for (const p of samples) {
          sample.copy(p).multiplyScalar(0.66).applyMatrix4(toView);
          nearest = Math.min(nearest, Math.hypot(sample.x - demoPoint.x, sample.y - demoPoint.y));
        }
        strength = demoEnergy * (1 - ease((nearest - 0.13) / 0.73));
        beat = t * TAU * 2.55;
        direction = 1;
      } else {
        const since = now - epoch - hit.x, age = now - epoch - hit.y;
        strength = lastHit === -Infinity ? 0 : hit.z * (1 - ease((age - 0.10) / (settle - 0.10)))
          * (0.28 + 0.72 * ease(since / 0.074));
        beat = since * TAU * 2.55;
        direction = hit.w;
      }
      if (strength === 0 && gust === 0) continue;
      // Two petiole poses per leaf. The vertex shader interpolates between
      // them down the midrib, leaving the tip slightly behind the shoulder.
      for (let f = 0; f <= 1; f++) {
        const angle = beat + phase * 0.72 - f * 0.79, weight = f * 0.35 + 0.74;
        const bend = (Math.sin(angle) * 0.72 + 0.44) * strength * direction
          + wind * 0.35 + Math.sin(windPhase + phase - f) * gust * 0.39;
        const sweep = (Math.cos(angle) * 0.39 + 0.22) * strength * direction
          + wind * 0.27 + Math.cos(windPhase + phase) * gust * 0.16;
        fold.setFromAxisAngle(hinge, bend * weight);
        roll.setFromAxisAngle(facing, sweep * weight).multiply(fold).premultiply(pivot.quaternion);
        // Both endpoint quaternions lie in the same bounded cone. Normalized
        // interpolation along the blade stays inside it for every flex value.
        if (roll.w < 0) roll.set(-roll.x, -roll.y, -roll.z, -roll.w);
        const totalTurn = 2 * Math.acos(clamp(roll.w, 0, 1));
        if (totalTurn > pivot.userData.maxTurn) roll.rotateTowards(identity, totalTurn - pivot.userData.maxTurn);
        (f ? tip : base).copy(roll);
      }
    }
  }

  function pauseForGrowth(value) {
    paused=value;
    if (!paused) return;
    if (pointer!==null && canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer);
    pointer=null;
    brushTravel=dragTravel=0;
    lastShake=previousAt=lastHit=-Infinity;
    for (const leaf of leaves) leaf.hit.set(-10,-10,0,1);
    canvas.style.cursor='';
    hanger.reset();
  }

  return { update, register, leaves, pauseForGrowth, get active(){return !demo && lastHit!==-Infinity;}, connect(controller) { falling = controller; } };
}
