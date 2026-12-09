import { run } from '/shared/runtime.js';
import { fold } from '/shared/loop.js';
import { SimplexNoise } from 'three/addons/math/SimplexNoise.js';
import { Fn, ShadowNode, attribute, output, positionGeometry, positionWorld, screenUV, texture, uniform, vec3, vec4 } from 'three/tsl';
import { filmResolve } from './optics.js';
import { GeometryBatch, TAU, tint, tube, v3 } from './geometry.js';
import { makeSurfaceGrain } from './surface-grain.js';
import { bakeRoomLight } from './room-light.js';
import { makeWindow, sunPosition } from './window-light.js';
import { bakeAir, roomDust } from './window-dust.js';
import { makeMaple } from './maple.js';
import { makeMossBall } from './moss.js';
import { makeLeafTouch } from './leaf-touch.js';
import { makeLeafFall } from './leaf-fall.js';
import { makeDew } from './dew.js';
import { makeRegrowth } from './regrow.js';
import { minimumCeiling, makeHanger } from './hanger.js';

function studioBackdrop({ THREE, noise, random }) {
  const canvas = document.createElement('canvas');
  const size = 320;
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d'), pixels = g.createImageData(size, size);
  for (let y = 0, i = 0; y < size; y++) for (let x = 0; x < size; x++, i += 4) {
    const u = x / size, v = y / size;
    const haze = noise.noise(u * 3.2 + 12, v * 3.4) * 0.095 + noise.noise(u * 8, v * 9 + 31) * 0.019;
    const corner = 1.04 * Math.exp(-6.2 * u - 6.4 * v);
    const alongWall = u - 0.09 - 0.14 * v;
    const wash = 0.40 * Math.exp(-16 * alongWall ** 2 - 2.15 * v)
      + 0.13 * Math.exp(-5.6 * (u - 0.35) ** 2 - 0.68 * (v - 0.55) ** 2);
    const amount = Math.max(0, corner + wash + haze * (0.30 + corner + wash));
    const grain = random() - 0.5;
    pixels.data[i] = 17 + amount * 77 + grain;
    pixels.data[i + 1] = 13 + amount * 58 + grain;
    pixels.data[i + 2] = 8 + amount * 42 + grain;
    pixels.data[i + 3] = 255;
  }
  g.putImageData(pixels, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function suspension({ THREE, random }, bottom) {
  const strands = new GeometryBatch();
  const dark = tint('#9f8c6d'), light = tint('#dac7a3');
  const height = minimumCeiling - bottom;
  for (let j = 0; j < 3; j++) {
    const path = [];
    for (let i = 0; i <= 360; i++) {
      const y = bottom + height * i / 360;
      const a = y * 177 + j * TAU / 3;
      path.push(v3(0.003 * Math.cos(a), y, 0.003 * Math.sin(a)));
    }
    const hue = dark.clone().lerp(light, 0.26 + j * 0.28);
    tube(strands, path, () => 0.0038, () => hue, 4);
  }
  for (let j = 0; j < 225; j++) {
    const y = bottom + random() * height, a = random() * TAU;
    const dir = v3(Math.sin(a), 0, Math.cos(a));
    const root = v3(0, y, 0).addScaledVector(dir, 0.004);
    const length = 0.003 + random() ** 2 * 0.021, rise = (random() - 0.25) * 0.045;
    const mid = root.clone().addScaledVector(dir, length * 0.85); mid.y += rise * 0.30;
    const end = root.clone().addScaledVector(dir, length); end.y += rise;
    tube(strands, [root, mid, end], f => 0.00078 * (1 - f * 0.86), () => light, 3);
  }
  const cord = strands.mesh(new THREE.MeshStandardNodeMaterial({ roughness: 0.97, vertexColors: true, side: THREE.DoubleSide }));
  cord.name = 'Suspension cord';
  cord.geometry.translate(0, -bottom, 0);
  cord.position.y = bottom;
  return cord;
}

// The two buried legs of a florist's wire eye hold the root ball. The standing
// cord turns under the eye and its tail takes three turns around the loaded end.
function tiedEye({ THREE }, seat) {
  const batch = new GeometryBatch(), jute = tint('#af9870'), wire = tint('#715841');
  const eye = new THREE.CatmullRomCurve3([
    v3(-0.060,-0.17,0.015), v3(-0.059,0.047,0.014), v3(-0.040,0.119,0.009),
    v3(0,0.135,0), v3(0.042,0.116,-0.010), v3(0.054,0.052,-0.013), v3(0.050,-0.16,-0.012),
  ]);
  tube(batch, eye.getPoints(48), () => 0.0063, (f,a) => wire.clone().multiplyScalar(0.85 + 0.16 * Math.cos(a)), 8);
  const hitch = new THREE.CatmullRomCurve3([
    v3(0,0.186,0), v3(0.001,0.155,-0.009), v3(0.001,0.134,-0.012),
    v3(0.001,0.122,0), v3(0.002,0.134,0.012), v3(0.003,0.151,0.008), v3(0.009,0.159,0),
  ]).getPoints(30);
  for (let i = 1; i <= 48; i++) {
    const f = i/48, a = 3 * TAU * f;
    hitch.push(v3(0.009 * Math.cos(a), 0.159 + 0.027 * f, 0.009 * Math.sin(a)));
  }
  hitch.push(v3(0.014,0.185,0.006),v3(0.021,0.179,0.014),v3(0.026,0.166,0.016),v3(0.030,0.150,0.015));
  tube(batch, hitch, f => 0.0048 * (1 - 0.25 * f), (f,a) => jute.clone().multiplyScalar(0.90 + 0.14 * Math.sin(f*115+a)), 7);
  const mesh = batch.mesh(new THREE.MeshStandardNodeMaterial({vertexColors: true, roughness: 0.83}));
  mesh.position.y = seat;
  mesh.castShadow = true;
  mesh.name = 'Buried eye and hitch';
  return mesh;
}


// A capture may seek twice before the next animation frame. A shadow map is
// valid for one render of this pose, including when two seeks share a frame.
class PoseShadow extends ShadowNode {
  updateBefore(frame) {
    super.updateBefore({ ...frame, frameId: frame.renderId });
  }
}

run(ctx => {
  const { THREE, random, uLoop } = ctx;
  let roomWorker;
  try { roomWorker = new Worker(new URL('./room-bake-worker.js', import.meta.url), {type:'module'}); }
  catch { /* The same transport can run locally. */ }
  const noise = new SimplexNoise({ random });
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-2, 2, 2, -2, 0.1, 30);
  camera.position.set(0, 0, 7);
  camera.lookAt(0, 0, 0);
  const workshop = { ...ctx, noise, grainAt: makeSurfaceGrain(noise) };
  const suspended = new THREE.Group();
  const { ball, setPixelScale } = makeMossBall(workshop);
  ball.scale.setScalar(0.942);
  ball.position.y += 0.033;
  const hanger = makeHanger();
  const touch = makeLeafTouch(ctx, camera, hanger, ball);
  const maple = makeMaple({ ...workshop, touch });
  const { tree, blades, canopy, fading } = maple;
  const fade = uniform(0);
  suspended.add(ball, tree);
  const peat = ball.getObjectByName('Peat').geometry.getAttribute('position');
  const seat = ball.position.y + ball.scale.y * peat.getY(0);
  const cordBaseY = seat + 0.181;
  const cord = suspension(workshop, cordBaseY);
  const eye = tiedEye(workshop, seat);
  suspended.add(eye, cord);
  hanger.group.add(suspended);
  scene.add(hanger.group);
  scene.background = studioBackdrop(workshop);

  ctx.renderer.shadowMap.enabled = true;
  ctx.renderer.shadowMap.type = THREE.PCFShadowMap;
  ctx.renderer.shadowMap.transmitted = true;
  // Lighting reference: mrdoob, Codevember 2026 / 19 / Erosion (MIT),
  // sky.js and display-transform.js separate incident energy from exposure.
  // Give the tissue a shared RGB shoulder: a bright red blade stays red.
  const key = new THREE.DirectionalLight('#ffecd6', 118);
  const air = bakeAir(noise, key);
  const viewSize = uniform(new THREE.Vector2(2, 2));
  const wallPoint = vec3(screenUV.flipY().mul(2).sub(1).mul(viewSize), -3);
  scene.backgroundNode = vec4(texture(scene.background, screenUV.flipY()).rgb.add(air(wallPoint)), 1);
  suspended.traverse(mesh => {
    if (mesh.isMesh) {
      mesh.receiveShadow = true;
      mesh.material.outputNode = vec4(output.rgb.add(air(positionWorld)), mesh === fading ? fade : mesh === canopy ? 0.14 : 1);
    }
  });
  tree.traverse(mesh => { if (mesh.isMesh) mesh.castShadow = mesh !== fading; });
  key.position.copy(sunPosition);
  const daylight = makeWindow(key), opening = daylight.opening;
  key.castShadow = true;
  key.shadow.shadowNode = new PoseShadow(key);
  key.shadow.mapSize.set(1024, 1024);
  Object.assign(key.shadow.camera, { left: -2, right: 2, top: 2, bottom: -2, near: 1.2, far: 11 });
  key.shadow.camera.updateProjectionMatrix();
  key.shadow.bias = -0.00018;
  key.shadow.normalBias = 0.0012;
  key.shadow.radius = 1.75;
  scene.add(key);
  const dust=roomDust(workshop, opening);
  scene.add(dust);

  const room = bakeRoomLight(ball, tree, [eye, cord], key, daylight, roomWorker);
  // runtime.js awaits this compile before rendering its first pose. Wait for
  // the baked texels at that same boundary, including a compile fallback.
  const compile = ctx.renderer.compileAsync;
  ctx.renderer.compileAsync = async function(...args) {
    this.compileAsync = compile;
    // Compile the outgoing pass with the rest of the plant. A first press
    // should spend its first frames fading the leaves, not compiling them.
    fading.visible=Number(ctx.set.demo)!==1;
    try { return await compile.apply(this,args); }
    finally { fading.visible=false; await room.baked; }
  };
  const falling = makeLeafFall(ctx,camera,hanger,suspended,ball,maple,touch.leaves);
  const windowShadow = Fn(([shadow]) => shadow.mul(opening));
  suspended.traverse(mesh => { if (mesh.isMesh) mesh.material.receivedShadowNode = windowShadow; });
  // A tip can see slightly over its hummock. Farther round the root ball
  // the solid peat blocks the source, even for a shoot turned towards it.
  const sunHeight = positionGeometry.normalize().dot(room.localKey);
  const horizon = sunHeight.add(attribute('fiberLight', 'float').mul(0.18)).smoothstep(-0.02, 0.14).toVarying();
  const filteredKey = Fn(([shadow]) => shadow.mul(opening).mul(horizon)
    .mul(attribute('fiberLight','float').mul(0.75).add(0.25)));
  for (const mesh of ball.children) mesh.material.receivedShadowNode = filteredKey;
  const optics = filmResolve(ctx, scene);
  // Flush the moss bundle before this translucent layer depth-tests. If
  // the dust sorts behind the falling leaves it cannot do this for us.
  fading.onBeforeRender=optics.finishOpaque;
  const dew=makeDew(ctx,{maple,ball,cord,suspended,falling,camera,background:scene.background,opening,optics});
  if(dew){scene.add(dew.mesh);dust.onBeforeRender=optics.finishOpaque;dew.mesh.onBeforeRender=optics.finishOpaque;}
  if(dew?.exposureMesh)scene.add(dew.exposureMesh);
  touch.connect({...falling,shake(now){
    const water=dew?.shake(now)??0;
    return falling.shake(now)+water;
  }});
  const growth=makeRegrowth(ctx,maple,falling,touch,hanger,dew,fade);
  let season=0;
  function posePlant(clock){
    const a=fold(uLoop.value)*TAU;
    suspended.rotation.y=a;
    for(let i=0;i<blades.length;i++){
      const phase=1.21*i;
      blades[i].rotation.x=0.035*(Math.sin(a*2+phase)-Math.sin(phase));
      blades[i].rotation.z=0.018*(Math.sin(a+phase)-Math.sin(phase));
    }
    touch.update(clock);
    growth.settleSwing();
    falling.update(clock,growth.epoch);
  }
  return {
    camera, scene, target: v3(),
    state() {
      return { clock:ctx.clock,season,regrowing:growth.active,dew:dew?.state()??[],
        leaves:falling.slots.map(s=>({id:s.id, stage:s.stage, age:s.age, start:s.start, duration:s.duration, picked:s.spent || s.born!==null,
        center:s.stage === 'flight' ? s.world.toArray() : null, radius:s.radius,
        clearance:s.margin, correction:s.correction})) };
    },
    resize(w, h) {
      optics.resize(ctx.canvas.width, ctx.canvas.height);
      ctx.renderer.setRenderTarget(optics.plate);
      const aspect = w / h;
      camera.left = -2 * Math.max(1, aspect);
      camera.right = -camera.left;
      camera.top = 2 / Math.min(1, aspect);
      camera.bottom = -camera.top;
      viewSize.value.set(camera.right, camera.top);
      camera.updateProjectionMatrix();
      const ceiling = Math.max(minimumCeiling, camera.top + 0.04);
      hanger.setCeiling(ceiling);
      dew?.invalidate();
      cord.scale.y = (ceiling - cordBaseY) / (minimumCeiling - cordBaseY);
      const pixelsPerUnit = h * ctx.renderer.getPixelRatio() / (camera.top - camera.bottom);
      dust.userData.fitView(camera,pixelsPerUnit);
      setPixelScale(pixelsPerUnit);
      key.shadow.mapSize.setScalar(pixelsPerUnit < 180 ? 512 : 1024);
    },
    update(t) {
      ctx.renderer.setRenderTarget(optics.plate);
      season=growth.beginFrame();
      if(dew)dew.update(season,posePlant,touch.active || hanger.active ||
        falling.slots.some(s=>s.born!==null || s.puffs.length),growth.epoch);
      else posePlant(season);
      growth.finishFrame();
      dew?.fit();
      room.updatePose(suspended);
    },
  };
}, { loop: 10, fps: 30, seed: 704, background: '#130f0a' });
