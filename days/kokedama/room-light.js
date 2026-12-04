import * as THREE from 'three/webgpu';
import { attribute, diffuseColor, float, mix, modelViewMatrix, normalView, normalWorld, positionLocal, positionWorld, texture, texture3D, uniform, vec2, vec3, vec4 } from 'three/tsl';
import { sunAt, toSun } from './window-light.js';

import {nx,ny,nz,step,low,count,index,clamp,poses,columns,wallPigment,bakeBounce} from './room-transport.js';

// Adapted from mrdoob's Codevember 2026 / 19 / bake.js (MIT). Gather outgoing
// radiance from a coarse proxy and let its pigment filter each bounce. The
// reflected field is sampled round the turn; the live sun is always separate.
// Only indirect light lives in this grid. The sash, moving leaf shadows and
// fine fibre illumination are resolved at native shadow/surface resolution.
function gatherSources(ball, tree) {
  const area = new Float32Array(count), color = new Float32Array(3*count);
  const normal = new Float32Array(3*count);
  function raster(mesh, isMoss) {
    const {position:p, normal:n, color:c} = mesh.geometry.attributes;
    const ids = mesh.geometry.index.array, size = isMoss ? ball.scale.y : 1;
    const density = mesh.name === 'Cushion shoots' ? 0.60 : 1;
    const stride = mesh.name === 'Cushion shoots' ? 5 : isMoss ? 2 : 1;
    const drawEnd = Math.min(ids.length, mesh.geometry.drawRange.count);
    for (let i=0; i<drawEnd; i+=3*stride) {
      const a=ids[i], b=ids[i+1], d=ids[i+2];
      const ax=p.getX(a), ay=p.getY(a), az=p.getZ(a);
      const ux=p.getX(b)-ax, uy=p.getY(b)-ay, uz=p.getZ(b)-az;
      const vx=p.getX(d)-ax, vy=p.getY(d)-ay, vz=p.getZ(d)-az;
      const patchArea=Math.hypot(uy*vz-uz*vy,uz*vx-ux*vz,ux*vy-uy*vx)*0.5*size*size*stride*density;
      if (patchArea < 1e-9) continue;
      const px=(ax+(ux+vx)/3)*size;
      const py=(ay+(uy+vy)/3)*size+(isMoss ? ball.position.y : 0);
      const pz=(az+(uz+vz)/3)*size;
      const x=Math.floor((px-low.x)/step), y=Math.floor((py-low.y)/step), z=Math.floor((pz-low.z)/step);
      if (x<0 || x>=nx || y<0 || y>=ny || z<0 || z>=nz) continue;
      const k=index(x,y,z), j=3*k;
      area[k] += patchArea;
      color[j] += patchArea*c.getX(a);
      color[j+1] += patchArea*c.getY(a);
      color[j+2] += patchArea*c.getZ(a);
      normal[j] += n.getX(a)*patchArea;
      normal[j+1] += n.getY(a)*patchArea;
      normal[j+2] += n.getZ(a)*patchArea;
    }
  }
  for (const mesh of ball.children) {
    if (['Peat','Moss cushions','Cushion shoots','Arching moss','Roots'].includes(mesh.name)) raster(mesh,true);
  }
  // Deciduous foliage and its petioles cast live shadows. Only permanent
  // surfaces contribute to the baked field, even when the page starts full.
  for (const mesh of tree.children) if (mesh.isMesh && !mesh.geometry.hasAttribute('bladeID')) raster(mesh,false);
  const active = new Uint8Array(count);
  for (let k=0; k<count; k++) {
    if (!area[k]) continue;
    const j=k*3, length=Math.hypot(normal[j],normal[j+1],normal[j+2]) || 1;
    for (let c=0;c<3;c++) { color[j+c]/=area[k]; normal[j+c]/=length; }
    area[k]=Math.min(1,area[k]/(step*step));
    const x=k%nx, y=Math.floor(k/nx)%ny, z=Math.floor(k/(nx*ny));
    for (let iz=Math.max(0,z-1);iz<=Math.min(nz-1,z+1);iz++)
      for (let iy=Math.max(0,y-1);iy<=Math.min(ny-1,y+1);iy++)
        for (let ix=Math.max(0,x-1);ix<=Math.min(nx-1,x+1);ix++) active[index(ix,iy,iz)]=1;
  }
  return {area,color,normal,active};
}

// Erosion 19/bake.js:338–370 (mrdoob, MIT). A sunlit floor returns light
// upwards. Integrate just the window footprint outside the plant's shadow;
// four area-weighted centroids retain its direction below the moss.
function floorPatches(ballY) {
  const height = -2.52, tile = 0.16;
  const patches = Array.from({length:4},()=>({x:0,y:height,z:0,area:0}));
  for (let x=-3; x<4; x+=tile) for (let z=-2; z<4; z+=tile) {
    const y = height-ballY;
    const along = Math.max(0,-(x*toSun.x+y*toSun.y+z*toSun.z));
    const distance = Math.hypot(x+along*toSun.x,y+along*toSun.y,z+along*toSun.z);
    const incident = sunAt(x,height,z)*toSun.y*clamp((distance-0.88)/0.15);
    const area = incident * tile*tile;
    const p = patches[Number(x>1.1)+2*Number(z>0.85)];
    p.area+=area; p.x+=x*area; p.z+=z*area;
  }
  for (const p of patches) { p.x/=p.area; p.z/=p.area; }
  return patches;
}

// All poses in the plant atlas see the same broad sunspot on the far wall
// (gatherPaths). Integrate its angular width for an arbitrary sheet normal.
// Red and green store the reflected and through-sheet cosine integrals.
function openRoom(patches,windowRadiance,plaster) {
  const bins=65, rayCount=256, data=new Uint16Array(bins*4);
  const direct=new Float64Array(bins), secondary=new Float64Array(bins);
  const spot=z=>{
    const u=clamp((z-.48)/.38);
    return u*u*(3-2*u);
  };
  // The unlit plaster opposite the sunspot receives its cosine-weighted
  // irradiance. This next bounce reaches the shaded face from other angles.
  function integrate(profile,table) {
    for(let i=0;i<bins;i++){
      const n=2*i/(bins-1)-1,t=Math.sqrt(1-n*n);
      for(let j=0;j<rayCount;j++){
        const z=2*(j+.5)/rayCount-1;
        const cosine=n*z+t*Math.sqrt(1-z*z)*Math.cos(j*2.399963229728653);
        table[i]+=4/rayCount*profile(z)*Math.max(0,cosine);
      }
    }
  }
  integrate(spot,direct);
  // Integrate successive returns between the side walls and pale ceiling.
  let incoming=direct;
  const ceiling=new THREE.Color('#e1dace');
  const albedo=(ceiling.g+plaster.g)*.5;
  for(let bounce=0;bounce<5;bounce++){
    const outgoing=new Float64Array(bins);
    integrate(z=>{
      const at=(1-z)*.5*(bins-1),i=Math.floor(at);
      return (1-spot(z))*(incoming[i]+(incoming[i+1]-incoming[i])*(at-i));
    },outgoing);
    for(let i=0;i<bins;i++)secondary[i]+=outgoing[i]*albedo**(bounce+1);
    incoming=outgoing;
  }
  for(let i=0;i<bins;i++){
    const reverse=bins-1-i;
    data.set([direct[i],direct[reverse],secondary[i],secondary[reverse]].map(THREE.DataUtils.toHalfFloat),4*i);
  }
  const chart=new THREE.DataTexture(data,bins,1,THREE.RGBAFormat,THREE.HalfFloatType);
  chart.minFilter=chart.magFilter=THREE.LinearFilter;chart.needsUpdate=true;
  return function receive(pigment,tissue,nearWeight) {
    const toward=normalWorld.dot(vec3(toSun)).negate().clamp(-1,1);
    const wall=texture(chart,vec2(toward.mul((bins-1)/(2*bins)).add(.5),.5));
    const flux=pigment.mul(wall.r).add(tissue.mul(wall.g)).mul(vec3(...wallPigment));
    // The floor patches already include the window footprint and the ball's
    // solar shadow. Evaluate their solid angles at the actual leaf position.
    let front=float(0),back=float(0);
    for(const p of patches){
      const ray=vec3(p.x,p.y,p.z).sub(positionWorld),distance2=ray.dot(ray).max(.0001);
      const share=ray.y.negate().max(0).mul(p.area).div(distance2.mul(distance2.mul(Math.PI).add(p.area)));
      const projected=normalWorld.dot(ray);
      front=front.add(share.mul(projected.max(0)));back=back.add(share.mul(projected.negate().max(0)));
    }
    const floor=pigment.mul(front).add(tissue.mul(back)).mul(vec3(.062,.054,.044));
    // Diffuse room rays sample a range of depths in a folded blade.
    // Rays returning from halfway through the tissue traverse half the
    // absorbing path (square root of its Beer transmittance).
    const shallow=pigment.sqrt();
    const scattered=mix(pigment,shallow,.36).mul(wall.b)
      .add(mix(tissue,tissue.sqrt(),.36).mul(wall.a)).mul(vec3(...wallPigment));
    return flux.add(floor).mul(nearWeight.oneMinus()).add(scattered).mul(windowRadiance);
  };
}

function roomAtlas(active) {
  function volume(bytes, type) {
    const texture = new THREE.Data3DTexture(bytes, columns * nx, 2 * ny, nz);
    texture.format = THREE.RGBAFormat;
    texture.type = type;
    texture.minFilter = texture.magFilter = THREE.LinearFilter;
    texture.needsUpdate = true;
    return texture;
  }
  const texels=poses*count*4;
  const support=new THREE.Data3DTexture(Uint8Array.from(active,covered=>covered*255),nx,ny,nz);
  support.format=THREE.RedFormat; support.minFilter=support.magFilter=THREE.LinearFilter;
  support.needsUpdate=true;
  return {color:volume(new Uint8Array(texels), THREE.UnsignedByteType),
    lobe:volume(new Uint16Array(texels), THREE.HalfFloatType),support};
}

// How much moss is above a point, including the fine shoots that do not
// render into the shadow map. Record their actual heights in six square
// charts. A shoot tip sees open air; peat under a tuft sees filtered light.
function bakeFiberShade(ball) {
  const side = 48, tile = side*side, length = 6*tile;
  const top = new Float32Array(length), mean = new Float32Array(length), samples = new Uint32Array(length);
  const heights = new Float32Array(length);
  let face, u, v;
  function project(x,y,z) {
    const ax = Math.abs(x), ay = Math.abs(y), az = Math.abs(z);
    if (ax >= ay && ax >= az) { face = x < 0 ? 0 : 1; u = y/ax; v = z/ax; }
    else if (ay >= az) { face = y < 0 ? 2 : 3; u = x/ay; v = z/ay; }
    else { face = z < 0 ? 4 : 5; u = x/az; v = y/az; }
    u = (u+1)*0.5*(side-1); v = (v+1)*0.5*(side-1);
  }
  for (const mesh of ball.children) {
    if (!['Peat','Moss cushions','Cushion shoots','Fine moss tips','Arching moss'].includes(mesh.name)) continue;
    const a=mesh.geometry.attributes.position.array;
    for (let i=0;i<a.length;i+=3) {
      const x=a[i], y=a[i+1], z=a[i+2], r=Math.sqrt(x*x+y*y+z*z);
      project(x,y,z);
      const k=face*tile+Math.round(u)+side*Math.round(v);
      top[k]=Math.max(top[k],r); mean[k]+=r; samples[k]++;
    }
  }
  for (let k=0;k<length;k++) {
    const x=k%side, y=Math.floor(k/side)%side;
    let sum=0, weight=0;
    for (let j=Math.max(-1,-y);j<=Math.min(1,side-1-y);j++)
      for (let i=Math.max(-1,-x);i<=Math.min(1,side-1-x);i++) {
        const h=k+i+j*side;
        if (!samples[h]) continue;
        const w=1/(0.35+i*i+j*j);
        sum+=(top[h]*0.87+mean[h]/samples[h]*0.13)*w; weight+=w;
      }
    heights[k]=weight ? sum/weight : 0.94;
  }
  for (const mesh of ball.children) {
    const a=mesh.geometry.attributes.position.array, access=new Float32Array(a.length/3);
    for (let i=0;i<access.length;i++) {
      const x=a[3*i], y=a[3*i+1], z=a[3*i+2];
      project(x,y,z);
      const ix=Math.min(side-2,Math.floor(u)), iy=Math.min(side-2,Math.floor(v));
      const fx=u-ix, fy=v-iy, k=face*tile+ix+side*iy;
      const h=(heights[k]*(1-fx)+heights[k+1]*fx)*(1-fy)
        +(heights[k+side]*(1-fx)+heights[k+side+1]*fx)*fy;
      const depth=Math.max(0,h-Math.sqrt(x*x+y*y+z*z)-0.004);
      access[i]=Math.exp(-depth*28);
    }
    mesh.geometry.setAttribute('fiberLight',new THREE.BufferAttribute(access,1));
  }
}

export function bakeRoomLight(ball, tree, fittings, key, daylight, worker) {
  bakeFiberShade(ball);
  const floor = floorPatches(ball.position.y);
  const proxy = gatherSources(ball, tree), atlas = roomAtlas(proxy.active);
  // Trace the same seeded proxy while the first frame's pipelines compile.
  // Keep the proxy on the main thread as a fallback if module workers fail.
  const baked = new Promise(resolve => {
    const fallback = () => {
      worker?.terminate();
      bakeBounce(proxy,ball.position.y,daylight,floor,atlas);
      resolve();
    };
    if (!worker) { setTimeout(fallback,0); return; }
    worker.onerror = e => { e.preventDefault(); fallback(); };
    worker.onmessage = ({data}) => {
      for (const name of ['color','lobe']) {
        atlas[name].image.data = data[name];
        atlas[name].needsUpdate = true;
      }
      worker.terminate();
      resolve();
    };
    worker.postMessage({proxy, ballY:ball.position.y, floor, length:atlas.color.image.data.length,
      normal:daylight.normal.toArray(), plaster:daylight.plaster.toArray(),
      groups:daylight.groups.map(p=>({center:p.center.toArray(),area:p.area}))});
  });
  const toWindow = key.position.clone().normalize();
  const windowRadiance = vec3(key.color.r, key.color.g, key.color.b).mul(key.intensity / Math.PI);
  const receiveOpenRoom = openRoom(floor,windowRadiance,daylight.plaster);
  const localKey = uniform(new THREE.Vector3());
  const offsets = [uniform(new THREE.Vector3()), uniform(new THREE.Vector3())];
  const fraction = uniform(0);
  const inset = vec3(0.5 / nx, 0.5 / ny, 0.5 / nz);

  function apply(mesh, isMoss) {
    const mat = mesh.material;
    const p = isMoss ? positionLocal.mul(ball.scale.y).add(vec3(0, ball.position.y, 0))
      : positionLocal.add(vec3(mesh.position));
    const encoded = p.sub(vec3(low)).div(vec3(nx * step, ny * step, nz * step));
    const uvw = encoded.clamp(inset, inset.oneMinus()).div(vec3(columns, 2, 1));
    const first = texture3D(atlas.color, uvw.add(offsets[0])), second = texture3D(atlas.color, uvw.add(offsets[1]));
    // The bounce grid is much coarser than a moss triangle. Interpolate its
    // two low-frequency fields across the mesh; each pixel still resolves
    // the surface normal, fibre occlusion, direct sun and pigment.
    const field = node => isMoss ? node.toVarying() : node;
    const irradiance = field(mix(first.rgb.mul(first.rgb), second.rgb.mul(second.rgb), fraction));
    const distance = encoded.sub(0.5).abs();
    const boxWeight = mat.lamina ? distance.x.max(distance.y).max(distance.z).smoothstep(0.47,0.65).oneMinus() : 1;
    const localWeight = mat.lamina ? texture3D(atlas.support,encoded.clamp(inset,inset.oneMinus())).r.mul(boxWeight).toVarying() : 1;
    const revealVisibility = field(mix(1, mix(first.a, second.a, fraction), boxWeight));
    const lobe = field(mix(texture3D(atlas.lobe, uvw.add(offsets[0])), texture3D(atlas.lobe, uvw.add(offsets[1])), fraction));
    const level = lobe.w.max(0.000001);
    const direction = lobe.xyz.div(level), reach = direction.length().clamp(0.0001, 0.85);
    const normal = vec4(normalView, 0).mul(modelViewMatrix).xyz.normalize();
    const cosine = direction.dot(normal).div(reach).clamp(-1, 1);
    const exponent = reach.mul(2).add(1), base = reach.oneMinus().div(reach.add(1));
    function reading(angle) {
      const q = angle.mul(0.5).add(0.5).max(0.0001);
      return base.add(base.oneMinus().mul(exponent.add(1)).mul(q.pow(exponent)));
    }
    const response = mat.lamina ? reading(cosine).mul(0.76).add(reading(cosine.negate()).mul(0.24))
      : reading(cosine);
    const mean = irradiance.dot(vec3(0.2126, 0.7152, 0.0722));
    const turned = response.mul(level).div(mean.max(0.000001)).clamp(0.25, 3);
    const access = isMoss ? attribute('fiberLight', 'float').mul(0.67).add(0.33) : 1;
    const surfaceReturn = irradiance.mul(turned).mul(windowRadiance);
    const localReturn = surfaceReturn.mul(boxWeight);
    const plaster = isMoss ? daylight.bounceOnMoss(diffuseColor.rgb)
      : daylight.bounce(diffuseColor.rgb, mat.diffuseTransmission, mat.underside);
    const reflected = plaster.mul(revealVisibility);
    let returned = diffuseColor.rgb.mul(localReturn);
    if(mat.lamina) {
      // A cell without measured transport contains the old open-wall
      // approximation. Replace its share exactly once when resolving shade.
      const placeholder=diffuseColor.rgb.mul(surfaceReturn).mul(boxWeight.sub(localWeight));
      mat.roomCorrection=receiveOpenRoom(diffuseColor.rgb,mat.roomTransmission,localWeight).sub(placeholder);
      mat.crownReturn=returned.add(reflected);
    }
    if (isMoss && mat.userData.thinShoot) {
      // Spore 16/materials.js:94–99 and 157–161 (MIT). The exposed ribbons
      // share this material. Light returned to their reverse face picks out
      // the tips while the peat underneath stays in its own shade.
      const tips = attribute('fiberLight', 'float').pow(2);
      const reverse = irradiance.mul(windowRadiance).mul(reading(cosine.negate()));
      returned = returned.add(diffuseColor.rgb.max(0).pow(0.76).mul(tips).mul(reverse).mul(0.42));
    }
    mat.emissiveNode = returned.add(reflected).mul(access);
  }
  const visited = new Set();
  for (const [group, isMoss] of [[ball, true], [tree, false]]) {
    for (const mesh of group.children) {
      if (!mesh.isMesh || visited.has(mesh.material)) continue;
      visited.add(mesh.material);
      apply(mesh, isMoss);
    }
  }
  for (const mesh of fittings) apply(mesh, false);

  const inverse = new THREE.Quaternion(), local = localKey.value;
  function updatePose(suspended) {
    suspended.getWorldQuaternion(inverse).invert();
    local.copy(toWindow).applyQuaternion(inverse);
    ball.getWorldPosition(daylight.ballCenter.value);
    const angle = Math.atan2(toWindow.x, toWindow.z) - Math.atan2(local.x, local.z);
    const at = THREE.MathUtils.euclideanModulo(angle * poses / (Math.PI * 2), poses);
    const first = Math.floor(at);
    fraction.value = at - first;
    for (let i = 0; i < 2; i++) {
      const face = (first + i) % poses;
      offsets[i].value.set(face % columns / columns, Math.floor(face / columns) / 2, 0);
    }
  }
  return { localKey, updatePose, baked };
}
