import * as THREE from 'three/webgpu';
import { Fn, attribute, cameraProjectionMatrix, diffuseColor, positionViewDirection,
  reference, screenSize, texture3D, uv, vec3 } from 'three/tsl';
import { cycles } from '/shared/loop.js';
import { beamCenter, sunAt, toSun } from './window-light.js';

// mrdoob's Erosion 19/streams.js:129–136 and Spore 16/spores.js:139–149
// (MIT). Neutral dust scatters incident window light towards the lens. The
// same aperture and shadow map light both the suspended mass and the air.
class DustLighting extends THREE.LightingModel {
  direct({ lightDirection, lightColor, reflectedLight }) {
    const cosine = positionViewDirection.dot(lightDirection).negate();
    const g = 0.40;
    const phase = cosine.mul(-2 * g).add(1 + g * g).pow(-1.5).mul((1 - g * g) / (4 * Math.PI));
    reflectedLight.directDiffuse.addAssign(diffuseColor.rgb.mul(lightColor).mul(phase));
  }
}

class DustMaterial extends THREE.MeshLambertNodeMaterial {
  setupLightingModel() { return new DustLighting(); }
}

export function roomDust({ random, uLoop }, opening) {
  const count = 13200;
  const positions = new Float32Array(count * 3), grains = new Float32Array(count * 4);
  const cross = new THREE.Vector3(-toSun.z, 0, toSun.x).normalize();
  const up = cross.clone().cross(toSun).normalize(), point = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    const angle = random() * 2 * Math.PI, radial = Math.sqrt(-2 * Math.log(Math.max(1e-6, random())));
    point.copy(beamCenter).addScaledVector(toSun, -0.65 + 5.2 * random())
      .addScaledVector(cross, Math.cos(angle) * radial * 0.32).addScaledVector(up, Math.sin(angle) * radial * 0.27);
    const radius = 0.0010 + 0.0036 * random() ** 3;
    const mass = 0.010 + 0.14 * random() ** 3.5;
    const phase = random() * 2 * Math.PI, drift = 0.04 + 0.12 * random();
    point.toArray(positions, 3 * i);
    grains.set([radius, phase, mass, drift], 4 * i);
  }
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(12), 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute([0,0, 1,0, 1,1, 0,1], 2));
  geometry.setAttribute('grainOrigin', new THREE.InstancedBufferAttribute(positions, 3));
  geometry.setAttribute('grain', new THREE.InstancedBufferAttribute(grains, 4));
  geometry.setIndex([0,1,2, 0,2,3]);
  geometry.instanceCount = count;
  // The average flux of unresolved grains is integrated below. For the
  // resolved points keep the brightest core in each covered sample. MAX is
  // order independent when several subpixel grains share a half-float pixel.
  const mat = new DustMaterial({ transparent: true, depthWrite: false, blending: THREE.CustomBlending,
    blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    blendEquationAlpha: THREE.AddEquation, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor });
  const grain = attribute('grain', 'vec4'), tick = cycles(uLoop, 1);
  const a = tick.add(grain.y), b = tick.mul(2).add(grain.y.mul(3));
  const drift = vec3(a.cos().add(b.sin().mul(0.19)), a.sin().mul(0.82), b.cos().mul(0.32)).mul(grain.w);
  const pixel = cameraProjectionMatrix.element(1).y.mul(screenSize.y).reciprocal().mul(2);
  const radius = grain.x.max(pixel.mul(0.85));
  const corner = uv().mul(2).sub(1);
  mat.positionNode = attribute('grainOrigin','vec3').add(drift).add(vec3(corner.mul(radius), 0));
  const disk = corner.dot(corner).min(1).oneMinus().pow(1.8);
  mat.colorNode = vec3(disk.mul(grain.x.div(radius).pow2().mul(grain.z).toVarying()).mul(1.35));
  mat.receivedShadowNode = Fn(([shadow]) => shadow.mul(opening));
  const mesh = new THREE.Mesh(geometry, mat);
  mesh.name = 'Dust in the high window';
  mesh.frustumCulled = false;
  // Only submit grains that can enter the fixed orthographic view at any
  // loop phase. Preserve the seeded order and allow the full billboard radius.
  mesh.userData.fitView = (camera, pixelsPerUnit) => {
    if (new URLSearchParams(location.search).has('orbit')) return;
    const origin = geometry.attributes.grainOrigin, grain = geometry.attributes.grain;
    if (origin.array === positions) {
      origin.array = positions.slice(); grain.array = grains.slice();
    }
    let n = 0;
    for (let i = 0; i < count; i++) {
      const p = i*3, g = i*4, drift = grains[g+3];
      const r = Math.max(grains[g], 0.85/pixelsPerUnit) + .002;
      const x = positions[p], y = positions[p+1];
      if (x+1.19*drift+r < camera.left || x-1.19*drift-r > camera.right ||
          y+.82*drift+r < camera.bottom || y-.82*drift-r > camera.top) continue;
      for(let j=0;j<3;j++)origin.array[3*n+j]=positions[p+j];
      for(let j=0;j<4;j++)grain.array[4*n+j]=grains[g+j];
      n++;
    }
    geometry.instanceCount=n; origin.needsUpdate=true; grain.needsUpdate=true;
  };
  mesh.receiveShadow = true;
  mesh.renderOrder = 2;
  return mesh;
}

// Spore 16/grove-light.js:18–36 (mrdoob, MIT) caches a spatial light field.
// Here the field integrates steady, unresolved dust along the fixed camera rays.
// A visible surface reads the path from the lens to its own world depth:
// a grain behind a leaf makes no contribution to the colour of that leaf.
// One lookup also avoids order-dependent half-float sums between layers.
export function bakeAir(noise, key) {
  const width = 86, height = 92, depth = 28;
  const low = new THREE.Vector3(-3.4, -0.85, -1.75);
  const span = new THREE.Vector3(4.9, 4.65, 2.55);
  const values = new Uint16Array(width * height * depth);
  const cross = new THREE.Vector3(-toSun.z, 0, toSun.x).normalize();
  const up = cross.clone().cross(toSun).normalize(), p = new THREE.Vector3();
  const dz = span.z / (depth - 1);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const wx = low.x + x * span.x / (width - 1), wy = low.y + y * span.y / (height - 1);
    let integral = 0, prior = 0;
    const edge = THREE.MathUtils.smoothstep(Math.min(x,y,width-1-x,height-1-y), 0, 4);
    for (let z = depth - 1; z >= 0; z--) {
      const wz = low.z + z * dz;
      p.set(wx, wy, wz).sub(beamCenter);
      const a = p.dot(cross), b = p.dot(up), along = p.dot(toSun);
      const entry = THREE.MathUtils.smoothstep(along, -0.45, 0.32);
      let current = 0;
      if(entry && edge){
        const eddy = 0.90 + 0.23 * noise.noise3d(3.1*a, 3.1*b, 0.55*along);
        current = sunAt(wx, wy, wz) * Math.exp(-6.1*a*a - 8.9*b*b) * eddy * entry * edge;
      }
      if (z < depth - 1) integral += 0.5 * dz * (current + prior);
      values[x + width * (y + height*z)] = THREE.DataUtils.toHalfFloat(integral);
      prior = current;
    }
  }
  const map = new THREE.Data3DTexture(values, width, height, depth);
  map.type = THREE.HalfFloatType;
  map.format = THREE.RedFormat;
  map.minFilter = map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  const g = 0.4, cosine = -toSun.z;
  const phase = (1-g*g) / (4*Math.PI * (1+g*g-2*g*cosine)**1.5);
  const sunColor = vec3(key.color.r, key.color.g, key.color.b);
  const energy = sunColor.mul(reference('intensity','float',key)).mul(0.0051 * phase);
  const scale = vec3((width-1)/width,(height-1)/height,(depth-1)/depth);
  const inset = vec3(0.5/width,0.5/height,0.5/depth);
  return point => energy.mul(texture3D(map, point.sub(vec3(low)).div(vec3(span)).mul(scale).add(inset)).r);
}
