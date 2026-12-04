import * as THREE from 'three/webgpu';
import { positionLocal, texture, vec2 } from 'three/tsl';
import { mulberry32 } from '/shared/random.js';

// One tile stores both the rough peat/bark height and the rounded tips of
// cushion moss. The mip chain averages their relief when a phone pixel
// covers several grains. Object-space sampling also works on the roots.
export function makeSurfaceGrain(noise) {
  const random = mulberry32(Math.floor((noise.noise(3.17, 9.42) + 1) * 1e9));
  const size = 128, cells = 32, grid = cells * cells;
  const heights = Float32Array.from({length: grid}, () => random());
  const offsets = Float32Array.from({length: 2 * grid}, () => 0.09 + 0.82 * random());
  const data = new Uint8Array(size * size * 4);
  const wrap = (x, y) => (x & (cells - 1)) + (y & (cells - 1)) * cells;
  const smooth = t => t * t * (3 - 2 * t);
  function layer(x, y) {
    const i = Math.floor(x), j = Math.floor(y);
    const u = smooth(x - i), v = smooth(y - j);
    const a = heights[wrap(i, j)] * (1 - u) + heights[wrap(i + 1, j)] * u;
    const b = heights[wrap(i, j + 1)] * (1 - u) + heights[wrap(i + 1, j + 1)] * u;
    return a * (1 - v) + b * v;
  }
  for (let y = 0, k = 0; y < size; y++) for (let x = 0; x < size; x++, k += 4) {
    const u = x * cells / size, v = y * cells / size;
    data[k] = 255 * (0.58 * layer(u, v) + 0.24 * layer(2*u+3, 2*v)
      + 0.18 * layer(v-u+4, v+u+5));
    let nearest = 1;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const cx = Math.floor(u) + i, cy = Math.floor(v) + j;
      const cell = 2 * wrap(cx, cy);
      const dx = cx + offsets[cell] - u, dy = cy + offsets[cell + 1] - v;
      nearest = Math.min(nearest, dx*dx + dy*dy);
    }
    data[k+1] = 255 * Math.sqrt(nearest);
    data[k+3] = 255;
  }
  const tile = new THREE.DataTexture(data, size, size);
  tile.wrapS = tile.wrapT = THREE.RepeatWrapping;
  tile.magFilter = THREE.LinearFilter;
  tile.minFilter = THREE.LinearMipmapLinearFilter;
  tile.generateMipmaps = true;
  tile.needsUpdate = true;
  return (across, along = across) => {
    const p = positionLocal;
    const uv = vec2(p.x.add(p.z.mul(0.69)).mul(across), p.y.add(p.z.mul(0.39)).mul(along));
    return texture(tile, uv);
  };
}
