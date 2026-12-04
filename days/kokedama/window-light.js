import * as THREE from 'three/webgpu';
import { cameraViewMatrix, dot, mix, normalWorld, positionViewDirection, positionWorld, texture, uniform, vec2, vec3 } from 'three/tsl';

import {across, upright, aperture, sunAt, toSun} from './window-aperture.js';
export {beamCenter, sunAt, sunPosition, toSun} from './window-aperture.js';

function makeAperture() {
  const width = 160, height = 192;
  const image = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    image[y * width + x] = Math.round(255 * aperture(6 * (x + 0.5) / width - 3, 7 * (y + 0.5) / height - 3.5));
  }
  const map = new THREE.DataTexture(image, width, height, THREE.RedFormat);
  map.minFilter = map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return texture(map, vec2(dot(positionWorld, vec3(across)).div(6).add(0.5),
    dot(positionWorld, vec3(upright)).div(7).add(0.5))).r;
}

function litPlaster() {
  const center = new THREE.Vector3(-1.90, 0.65, 1.58);
  const normal = new THREE.Vector3(0.10, 0.43, -0.90).normalize();
  const horizontal = new THREE.Vector3(-normal.z, 0, normal.x).normalize();
  const vertical = horizontal.clone().cross(normal).normalize();
  const groups = Array.from({ length: 3 }, () => ({ center: new THREE.Vector3(), area: 0 }));
  const point = new THREE.Vector3();
  const cols = 16, rows = 30, width = 2.40, height = 2.80;
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    point.copy(center).addScaledVector(horizontal, width * ((x + 0.5) / cols - 0.5))
      .addScaledVector(vertical, height * ((y + 0.5) / rows - 0.5));
    const area = sunAt(point.x, point.y, point.z) * width * height / (rows * cols);
    const group = groups[Math.floor(y * groups.length / rows)];
    group.area += area;
    group.center.addScaledVector(point, area);
  }
  for (const group of groups) group.center.divideScalar(Math.max(group.area, 1e-5));
  return { normal, groups };
}

export function makeWindow(key) {
  const opening = makeAperture();
  const { normal, groups } = litPlaster();
  const ballCenter = uniform(new THREE.Vector3());
  // The darker limewash absorbs the same fraction on the live first return
  // and on subsequent diffuse bounces traced through the room.
  const plaster = new THREE.Color('#f1e7d5').multiplyScalar(0.30);
  const incident = key.intensity / Math.PI * normal.dot(toSun);
  const exitance = plaster.clone().multiply(key.color).multiplyScalar(incident);
  const color = vec3(exitance.r, exitance.g, exitance.b);
  // mrdoob, 19/bake.js, spots() (MIT, Erosion-LICENSE.txt). Each piece of
  // lit plaster subtends a finite solid angle. Check the ray to it against
  // the peat before letting that return reach a leaf or exposed fibre.
  function bounceOnMoss(pigment) {
    // All three patches lie on the same plaster plane. Their emission
    // cosine has a common numerator. The two cosine denominators combine
    // into squared distance, so the opaque moss needs no unit ray vectors.
    const origin = positionWorld.sub(ballCenter);
    const emission = positionWorld.sub(vec3(groups[0].center)).dot(vec3(normal)).max(0);
    let sum;
    for (const {center,area} of groups) {
      const ray = vec3(center).sub(positionWorld), d2 = ray.dot(ray).max(0.00001);
      const along = origin.dot(ray).negate().div(d2).clamp(0,1);
      const nearest = origin.add(ray.mul(along));
      const open = nearest.dot(nearest).smoothstep(0.68,0.80);
      const gain = normalWorld.dot(ray).max(0).mul(area).mul(open).div(d2.mul(d2.mul(Math.PI).add(area)));
      sum = sum ? sum.add(gain) : gain;
    }
    return color.mul(pigment).mul(emission).mul(sum);
  }

  function bounce(pigment, transmission, underside) {
    const origin = positionWorld.sub(ballCenter);
    let energy = vec3(0);
    for (const { center, area } of groups) {
      const delta = vec3(center).sub(positionWorld);
      const d2 = delta.dot(delta).max(0.00001), direction = delta.mul(d2.inverseSqrt());
      const facing = normalWorld.dot(direction);
      let receive = pigment.mul(facing.max(0));
      if (transmission) {
        // Broad leaf cuticle reflection, distinct from the filtering of the
        // light passing through tissue. Spore 16/materials.js:63–65,162–167.
        const view = positionViewDirection.transformNormalByInverseViewMatrix(cameraViewMatrix);
        const half = direction.add(view).normalize();
        const cosine = normalWorld.dot(half).max(0);
        const cuticle = mix(cosine.pow(16).mul(0.045),cosine.pow(8).mul(0.013),underside).mul(facing.max(0));
        receive = receive.add(cuticle);
        receive = receive.add(transmission.mul(facing.negate().max(0)).mul(0.55));
      }
      const seen = vec3(normal).dot(direction).negate().max(0);
      const along = origin.dot(direction).negate().clamp(0, d2.sqrt());
      const nearest = origin.add(direction.mul(along));
      const visible = nearest.dot(nearest).smoothstep(0.68, 0.80);
      const share = receive.mul(seen).mul(area).div(d2.mul(Math.PI).add(area));
      energy = energy.add(color.mul(share).mul(visible));
    }
    return energy;
  }
  return { opening, bounce, bounceOnMoss, ballCenter, plaster, normal, groups };
}

