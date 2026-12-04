import {Vector3} from 'three/src/math/Vector3.js';

export const sunPosition = new Vector3(-4.25, 5.25, -2.8);
export const toSun = sunPosition.clone().normalize();
export const across = new Vector3(-toSun.z, 0, toSun.x).normalize();
export const upright = across.clone().cross(toSun).normalize();
export const beamCenter = across.clone().multiplyScalar(-0.30).addScaledVector(upright, 0.075);

function smooth(lo, hi, x) {
  const t = Math.max(0, Math.min(1, (x - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
}

// A narrow gap admits direct sun to the plant. A larger opening farther left
// lights the near window reveal. Use the same projected aperture for the
// live key, the baked irradiance, and the light leaving that plaster surface.
export function aperture(u, v) {
  // Penumbra of the high opening on a plane perpendicular to the sun.
  // Its centreline passes through the planting socket and the moss crest.
  const du = (u + 0.30 - 0.18 * v) / 1.23, dv = (v - 0.62) / 1.19;
  // Soft shadow of the edge of a sash intruding into one side. The same
  // variation crosses the air and the plant, as the fins do in Erosion.
  const sash = (0.43 * (u + 0.30) + 0.90 * (v - 0.075) - 0.15) / 0.12;
  const slit = 0.55 * Math.exp(-1.15 * du * du - 0.90 * dv * dv) * (1 - 0.54 * Math.exp(-sash*sash));
  const reveal = (1 - smooth(0.39, 0.78, Math.abs(u + 2.16 - 0.15 * v)))
    * smooth(-2.45, -1.50, v) * (1 - smooth(1.65, 2.45, v));
  return Math.max(slit, reveal);
}

export function sunAt(x, y, z) {
  return aperture(x * across.x + z * across.z, x * upright.x + y * upright.y + z * upright.z);
}

