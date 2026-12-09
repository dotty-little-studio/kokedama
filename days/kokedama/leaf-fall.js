import { Box3, Euler, Quaternion, Vector2, Vector3 } from 'three/webgpu';
import { clamp, lerp, TAU } from './geometry.js';

const rise = x => { x = clamp(x); return x*x*(3-2*x); };
const Y = new Vector3(0,1,0);
// Release times for the two filmed shakes are independent of the turn.
const demoTimes = [12.82,12.36,1.78,4.88,5.32,13.08,5.13,12.60,4.72];
function autumnSchedule(random) {
  function shuffle(list) {
    for(let i=list.length-1;i>0;i--) {
      const j=Math.floor(random()*(i+1)); [list[i],list[j]]=[list[j],list[i]];
    }
    return list;
  }
  const large=shuffle([0,1,2,3,4,5]), small=shuffle([6,7,8]);
  const order=[large[0],small[0],large[1],large[2],small[1],large[3],small[2],large[4],large[5]];
  // Paired early and late intervals keep a season near two minutes for
  // every seed without making successive releases come at a regular beat.
  const intervals=[];
  for(let i=0;i<4;i++) { const d=10+random()*4.6; intervals.push(d,30-d); }
  shuffle(intervals);
  let at=1.25+random()*1.35;
  const times=[];
  order.forEach((id,i)=>{times[id]=at;if(i<intervals.length)at+=intervals[i];});
  return times;
}
const puffLife = 1.20;

// Horizontal supports of the actual moss and wood, sliced by height. A
// rotationally symmetric envelope invents wood on the far side of the twig
// socket and would kick a departing stalk sideways on its very first frame.
function obstacleProfile(ball,trunk) {
  const step=.065,bottom=-2.3,bins=68,sectors=32;
  const bin=y=>Math.max(0,Math.min(bins-1,Math.floor((y-bottom)/step)));
  const roof=new Float32Array(sectors*(bins+1)).fill(.075);
  // Collect small angular boxes once. Their four corners conservatively
  // bound the support of every vertex inside, for all 32 lighting-independent
  // collision directions. Both adjacent roof levels cover each height bin.
  const wedges=128, boxes=new Float32Array(bins*wedges*4);
  for(let i=0;i<boxes.length;i+=4){boxes[i]=boxes[i+2]=Infinity;boxes[i+1]=boxes[i+3]=-Infinity;}
  function include(mesh,scale,dy) {
    const pos=mesh.geometry.attributes.position, ids=mesh.geometry.index.array;
    const low=new Uint8Array(pos.count).fill(bins),high=new Uint8Array(pos.count),height=new Uint8Array(pos.count);
    for(let i=0;i<pos.count;i++)height[i]=bin(pos.getY(i)*scale+dy);
    for(let i=0;i<ids.length;i+=3) {
      const a=ids[i],b=ids[i+1],c=ids[i+2],lo=Math.min(height[a],height[b],height[c]),hi=Math.max(height[a],height[b],height[c]);
      for(let k=i;k<i+3;k++) {const v=ids[k];low[v]=Math.min(low[v],lo);high[v]=Math.max(high[v],hi);}
    }
    for(let i=0;i<pos.count;i++) {
      const x=pos.getX(i)*scale,z=pos.getZ(i)*scale;
      const w=Math.min(wedges-1,Math.floor((Math.atan2(z,x)/TAU+.5)*wedges));
      for(let k=low[i];k<=high[i];k++) {
        const j=4*(k*wedges+w);
        boxes[j]=Math.min(boxes[j],x);boxes[j+1]=Math.max(boxes[j+1],x);
        boxes[j+2]=Math.min(boxes[j+2],z);boxes[j+3]=Math.max(boxes[j+3],z);
      }
    }
  }
  for(const mesh of ball.children)include(mesh,ball.scale.y,ball.position.y);
  include(trunk,1,0);
  for(let j=0;j<sectors;j++) {
    const theta=TAU*j/sectors,x=Math.cos(theta),z=Math.sin(theta),base=j*(bins+1);
    for(let k=0;k<bins;k++) {
      let r=.075;
      for(let w=0;w<wedges;w++) {
        const i=4*(k*wedges+w);if(boxes[i]===Infinity)continue;
        r=Math.max(r,x*boxes[i+Number(x>=0)]+z*boxes[i+2+Number(z>=0)]);
      }
      roof[base+k]=Math.max(roof[base+k],r);roof[base+k+1]=Math.max(roof[base+k+1],r);
    }
  }
  const profile=new Float32Array(bins+1), arc=TAU/sectors, span=Math.sin(arc);
  const level=u=>{const i=Math.floor(u);return lerp(profile[i],profile[Math.min(i+1,bins)],u-i);};
  return {
    orient(x,z) {
      let t=Math.atan2(z,x)/arc;if(t<0)t+=sectors;
      const lo=Math.floor(t)%sectors, f=t-Math.floor(t);
      const a=Math.sin((1-f)*arc)/span,b=Math.sin(f*arc)/span;
      for(let k=0;k<=bins;k++)profile[k]=a*roof[lo*(bins+1)+k]+b*roof[((lo+1)%sectors)*(bins+1)+k];
    },
    radius(y0,y1) {
      const u=clamp((y0-bottom)/step,0,bins),v=clamp((y1-bottom)/step,0,bins);
      let r=Math.max(level(u),level(v));
      for(let k=Math.ceil(u);k<v;k++)r=Math.max(r,profile[k]);
      return r;
    }
  };
}

// Box complete triangles in local cells. The support of each box along
// gravity and the outward normal bounds every pixel of the falling plate.
function bladeCells(geometry) {
  geometry.computeBoundingBox();
  const bounds = geometry.boundingBox, p = geometry.attributes.position, ids = geometry.index.array;
  const a = new Vector3(), b = new Vector3(), c = new Vector3(), mid = new Vector3(), rel = new Vector3();
  const tiles = new Map();
  for (let i = 0; i < ids.length; i += 3) {
    a.fromBufferAttribute(p,ids[i]); b.fromBufferAttribute(p,ids[i+1]); c.fromBufferAttribute(p,ids[i+2]);
    mid.copy(a).add(b).add(c).multiplyScalar(1/3);
    bounds.getParameter(mid,rel);
    const key = Math.min(11,Math.floor(rel.x*12)) + 12*Math.min(9,Math.floor(rel.y*10));
    if (!tiles.has(key)) tiles.set(key,{box:new Box3(),flex:0});
    const cell=tiles.get(key), flex=geometry.attributes.flex;
    cell.box.expandByPoint(a).expandByPoint(b).expandByPoint(c);
    cell.flex=Math.max(cell.flex,flex.getX(ids[i]),flex.getX(ids[i+1]),flex.getX(ids[i+2]));
  }
  return [...tiles.values()].map(({box,flex}) => {
    const center = box.getCenter(new Vector3()), half = box.getSize(new Vector3()).multiplyScalar(0.5);
    return {center,half,length:center.length()+half.length(), bend:.039*flex**1.6, tipWeight:Math.min(1,2*flex)};
  });
}

const extent = (n,h) => Math.abs(n.x)*h.x + Math.abs(n.y)*h.y + Math.abs(n.z)*h.z;

export function makeLeafFall({ random,set }, camera, hanger, suspended, ball, maple, leaves) {
  const {tree,parts,poses,canopy} = maple;
  const demo = Number(set.demo) === 1;
  let solid;
  const prepareObstacle = () => solid ??= obstacleProfile(ball, tree.children[0]);
  // Attached leaves cannot hit the pot. Warm the flight index after the
  // opening frame; a direct seek or an early shake still builds it on demand.
  function warmObstacle(){
    if(!globalThis.__art?.ready){requestAnimationFrame(warmObstacle);return;}
    if(globalThis.requestIdleCallback)requestIdleCallback(prepareObstacle,{timeout:500});
    else setTimeout(prepareObstacle,0);
  }
  requestAnimationFrame(warmObstacle);
  const schedule = demo ? demoTimes : autumnSchedule(random);
  const slots = parts.map(({geometry,pivot},id) => {
    const cells = bladeCells(geometry);
    const center = geometry.boundingBox?.getCenter(new Vector3()) ?? new Vector3();
    const heading = new Vector3(pivot.position.x,0,pivot.position.z).normalize();
    const radius = cells.reduce((r,c)=>Math.max(r,c.center.distanceTo(center)+c.half.length()),0)+0.039;
    const span = cells.reduce((r,c)=>Math.max(r,c.length),0);
    return { id, blade:leaves[id], start:schedule[id], cells, center, radius, span, heading, seed:random()*TAU, frequency:4.3+1.1*random(),
      duration:2.95+0.35*random(), born:null, spent:false, puffs:[], stage:'attached', age:0,
      world:new Vector3(), margin:Infinity, correction:0 };
  });
  const radial = new Vector3(), tangent = new Vector3(), center = new Vector3(), pivot = new Vector3();
  const global = new Vector3(), fixed = new Vector3(), localUp = new Vector3(), localOut = new Vector3();
  const yaw = new Quaternion(), bank = new Quaternion(), pose = new Quaternion(), tip = new Quaternion();
  const petiole = new Quaternion(), tipPetiole = new Quaternion(), inverse = new Quaternion(), invYaw = new Quaternion();
  const euler = new Euler(), push = new Vector2(), proj = new Vector3();
  let lastAngle = 0;

  function release(id, now) {
    const slot=slots[id];
    if (demo || !slot || slot.stage!=='attached' || slot.born!==null || slot.spent) return false;
    slot.born=now; slot.launch=lastAngle; slot.stage='flight';
    return true;
  }
  function shake(now) {
    let count=0;
    for(const slot of [...slots].sort((a,b)=>a.start-b.start)) {
      if(release(slot.id,now) && ++count===3) break;
    }
    return count;
  }


  function stir(a,b,now) {
    // mrdoob, Feather 12/feather-field.js:113–124 (MIT). Swept distance
    // localises the gust; a bounded analytic impulse also works on a paused loop.
    const dx = b.x-a.x, dy = b.y-a.y, dist = dx*dx+dy*dy;
    if (dist < 1e-6) return;
    for (const slot of slots) {
      if (slot.stage !== 'flight') continue;
      const p = slot.world, u = clamp(((p.x-a.x)*dx + (p.y-a.y)*dy)/dist);
      const w = Math.exp(-((a.x+u*dx-p.x)**2+(a.y+u*dy-p.y)**2)/0.13);
      if (w < 0.04) continue;
      if (slot.puffs.length === 6) slot.puffs.shift();
      slot.puffs.push({ at:now, x:dx*w, y:dy*w });
    }
  }

  function underFinger(point) {
    const moss = ball.getWorldPosition(proj);
    const d2 = (point.x-moss.x)**2 + (point.y-moss.y)**2;
    const front = d2 < 1 ? moss.z+Math.sqrt(1-d2) : -Infinity;
    return slots.some(s=>s.stage === 'flight' && s.world.z >= front &&
      (s.world.x-point.x)**2+(s.world.y-point.y)**2 < 0.26**2);
  }

  function poseFlight(slot, age, launch, now, air=poses[slot.id]) {
    const {id, seed, frequency, duration, blade:state} = slot, root = state.pivot.position;
    const unhook = rise(age/0.6), bankIn = rise((age-0.12)/0.63);
    // Follow the petiole during separation; take the release heading into
    // free flight. Both rotations are evaluated from the requested times.
    const angle = launch + Math.atan2(Math.sin(lastAngle-launch),Math.cos(lastAngle-launch))*(1-unhook);
    yaw.setFromAxisAngle(Y, angle);
    radial.copy(slot.heading).applyQuaternion(yaw);
    tangent.set(radial.z,0,-radial.x);
    const phase = frequency*age + seed;
    const slip = Math.sin(phase)-Math.sin(seed);
    const catchTime = age*age/(age+0.27);
    // Closed integral of positive vertical speed 1 - .27 cos(2ωt + φ).
    // Feather 12/feather-field.js:68–104 (mrdoob, MIT). The heavier maple
    // slips between banks and rolls through one half-turn on some descents.
    const descent = catchTime - 0.27*(Math.sin(2*frequency*catchTime+seed)-Math.sin(seed))/(2*frequency);
    push.set(0,0);
    for (const puff of slot.puffs) {
      const u = (now-puff.at)/puffLife;
      if (u < 0 || u >= 1) continue;
      const gain = 8*u*(1-u)**3;
      push.x += gain*puff.x; push.y += gain*puff.y;
    }
    push.clampLength(0,0.55);
    const tilt = (0.76*Math.cos(phase) + 0.20*Math.sin(2*phase))*bankIn;
    const tumble = (id%2===0 ? 1 : -1)*Math.PI*rise((age-0.58)/(0.82+0.16*Math.sin(seed)));
    bank.setFromEuler(euler.set(tilt+tumble, 0.38*Math.sin(phase-0.21)*bankIn,
      -0.65*Math.sin(phase)*bankIn+push.x*1.1,'ZXY'));
    petiole.set(state.base.x,state.base.y,state.base.z,state.base.w);
    tipPetiole.set(state.tip.x,state.tip.y,state.tip.z,state.tip.w);
    // The contact pose vanishes continuously as the plate becomes a rigid body.
    petiole.slerp(identity,unhook); tipPetiole.slerp(identity,unhook);
    pose.copy(yaw).multiply(bank).multiply(petiole);
    tip.copy(yaw).multiply(bank).multiply(tipPetiole);
    center.copy(slot.center).add(root).applyQuaternion(yaw);
    center.addScaledVector(radial, (0.76+0.12*Math.cos(seed))*(1-Math.exp(-2.45*age)));
    center.addScaledVector(tangent, (0.37*slip+0.11*Math.sin(2.1*age))*unhook);
    center.y -= (1.13+0.12*Math.sin(seed))*descent;
    // Catch-up below the pot carries the entire plate beyond even a tall
    // phone's bottom edge. World gravity takes over from the swinging crown.
    center.y -= (Math.max(2,-camera.bottom)-1.45)*rise((age/duration-0.46)/0.54);
    global.copy(center);
    hanger.group.localToWorld(global);
    fixed.copy(center);
    const across = fixed.x*0.72 + (0.43*Math.sin(phase-0.30)+0.07*Math.sin(2.1*age+seed))*bankIn;
    const shoulder = camera.right-0.74;
    fixed.x = Math.abs(across) <= shoulder ? across : Math.sign(across) *
      (shoulder+0.28*Math.tanh((Math.abs(across)-shoulder)/0.28));
    fixed.z += Math.sign(slot.heading.z*Math.cos(launch)-slot.heading.x*Math.sin(launch)) *
      0.29*unhook;
    // The first blade slips towards the lens as it crosses the shaft. One
    // lobe of this gust carries its copper face clear of the dark moss.
    if (id === 2 || id === 8) fixed.z += 2.85*rise((age-0.21)/0.93) *
      (1-0.83*rise((age-1.98)/0.72));
    global.lerp(fixed,unhook);
    global.x += push.x; global.y += push.y;
    global.y = lerp(global.y, Math.min(global.y,camera.bottom-1.55), rise((age/duration-0.76)/0.24));
    hanger.group.worldToLocal(center.copy(global));

    // Start with the exact rotating petiole position, including its current
    // bend. Rotate about the lamina's centre of mass once it is free.
    pivot.copy(center).sub(proj.copy(slot.center).applyQuaternion(pose));
    pivot.addScaledVector(proj.copy(slot.center).applyQuaternion(pose).sub(fixed.copy(slot.center).applyQuaternion(yaw)),1-unhook);
    // The separating plane follows the leaf around the pot. If a drag
    // brings the plant across its path, keep the launch side well defined.
    const forward = Math.max(0.26,center.dot(radial));
    radial.multiplyScalar(forward).addScaledVector(tangent,center.dot(tangent)).normalize();
    inverse.copy(pose).invert();
    localUp.copy(Y).applyQuaternion(inverse);
    localOut.copy(radial).applyQuaternion(inverse);
    const c=Math.cos(lastAngle),s=Math.sin(lastAngle);
    prepareObstacle().orient(c*radial.x-s*radial.z,s*radial.x+c*radial.z);
    const angularPad = 2*Math.sin(pose.angleTo(tip)/2);
    // The small blade usually clears the whole pot with a single sphere.
    // Only test individual pieces of lamina when that sphere grazes the pot.
    const radius = slot.radius + angularPad*slot.span;
    const cy = pivot.y+slot.center.dot(localUp), outward = pivot.dot(radial);
    let margin = outward+slot.center.dot(localOut)-radius-solid.radius(cy-radius,cy+radius);
    if (margin < 0.003) {
      margin = Infinity;
      for (const cell of slot.cells) {
        const pad = cell.bend + angularPad*cell.length*cell.tipWeight;
        const y = pivot.y+cell.center.dot(localUp), h = extent(localUp,cell.half)+pad;
        const rim = outward+cell.center.dot(localOut)-extent(localOut,cell.half)-pad;
        margin = Math.min(margin, rim-solid.radius(y-h,y+h));
      }
    }
    slot.correction = Math.max(0,0.003-margin);
    pivot.addScaledVector(radial,slot.correction);
    slot.margin = margin + slot.correction;
    invYaw.setFromAxisAngle(Y,-lastAngle);
    proj.copy(pivot).applyQuaternion(invYaw);
    air.placement.set(proj.x,proj.y,proj.z,1);
    air.base.copy(pose.premultiply(invYaw)); air.tip.copy(tip.premultiply(invYaw));
    slot.world.copy(slot.center).applyQuaternion(pose).add(proj);
    suspended.localToWorld(slot.world);
  }

  const identity = new Quaternion();
  function update(clock, epoch=0) {
    lastAngle = suspended.rotation.y;
    const live = slots.some(s=>s.born !== null || s.puffs.length);
    const now = live ? performance.now()/1000 : 0;
    let visible=0;
    for (const slot of slots) {
      const {blade,id} = slot, root=blade.pivot.position, out=poses[id];
      out.base.copy(blade.base); out.tip.copy(blade.tip);
      out.placement.set(root.x,root.y,root.z,1);
      slot.margin=Infinity; slot.correction=0;
      while (slot.puffs.length && now-slot.puffs[0].at >= puffLife) slot.puffs.shift();
      const manual=slot.born !== null;
      const age=manual ? now-slot.born : clock-slot.start;
      slot.age=Math.max(0,age);
      if (slot.spent || age>=slot.duration) {
        slot.stage='gone'; out.placement.w=0;
        if(manual) { slot.spent=true; slot.born=null; }
        slot.puffs.length=0;
      } else if (age>=0) {
        slot.stage='flight'; visible++;
        poseFlight(slot,age,manual ? slot.launch : TAU*((slot.start+epoch)%10)/10,now);
      } else {
        slot.stage='attached'; visible++;
      }
    }
    canopy.visible=visible>0;
  }
  function clearWater(p,r) {
    const radial=Math.hypot(p.x,p.z);
    if(!radial)return;
    prepareObstacle().orient(p.x/radial,p.z/radial);
    const outside=solid.radius(p.y-r,p.y+r)+r+.002;
    if(radial<outside){p.x*=outside/radial;p.z*=outside/radial;}
  }
  function reset(epoch) {
    const outgoing=[];
    for (const slot of slots) {
      if (slot.stage==='flight') {
        const launch=slot.born!==null ? slot.launch : TAU*((slot.start+epoch)%10)/10;
        outgoing.push({...slot,launch,puffs:slot.puffs.slice(),world:slot.world.clone()});
      }
      slot.puffs.length=0;
      slot.spent=false;
      slot.born=null;
    }
    return (elapsed,now)=>{
      for(const pose of maple.flightPoses)pose.placement.w=0;
      for(const flight of outgoing){
        const age=flight.age+elapsed;
        if(age<flight.duration)poseFlight(flight,age,flight.launch,now,maple.flightPoses[flight.id]);
      }
      maple.fading.visible=maple.flightPoses.some(p=>p.placement.w>0);
    };
  }
  return {update,release,shake,stir,underFinger,slots,clearWater,reset};
}
