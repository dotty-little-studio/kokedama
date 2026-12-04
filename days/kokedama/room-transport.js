import {Matrix4} from 'three/src/math/Matrix4.js';
import {Vector3} from 'three/src/math/Vector3.js';
import {toHalfFloat} from 'three/src/extras/DataUtils.js';
import {sunAt, toSun} from './window-aperture.js';

// Pure CPU portion of the deterministic room bake. Both execution paths
// use the same transport and texel encoding.
export {nx, ny, nz, step, low, count, index, clamp, poses, columns, wallPigment};

const nx = 26, ny = 30, nz = 26, step = 0.142;
const low = new Vector3(-nx*step/2, -1.89, -nz*step/2);
const count = nx * ny * nz;
const index = (x,y,z) => x + nx * (y + ny*z);
const clamp = x => Math.max(0,Math.min(1,x));

const poses = 8, columns = 4;
const axes = Array.from({ length: poses }, (_, i) => {
  const angle = i * Math.PI * 2 / poses, c = Math.cos(angle), s = Math.sin(angle);
  return [c * toSun.x - s * toSun.z, toSun.y, s * toSun.x + c * toSun.z];
});
// The small return from the far wall. The sunlit near reveal is integrated
// separately and keeps its actual position when the ball swings towards it.
const wallPigment = [0.0141, 0.0144, 0.0165];

function gatherPaths() {
  const paths = [];
  const rayCount = 48;
  for (let i = 0; i < rayCount; i++) {
    const dy = 1 - 2 * (i + 0.5) / rayCount;
    const ring = Math.sqrt(1 - dy * dy), angle = i * 2.399963229728653;
    const dx = ring * Math.cos(angle), dz = ring * Math.sin(angle);
    const steps = [];
    let previous = 0;
    for (let t = 0.85; t < 26; t += 0.79) {
      const x = Math.round(t * dx), y = Math.round(t * dy), z = Math.round(t * dz);
      const offset = index(x, y, z);
      if (offset !== previous) steps.push({ x, y, z, offset });
      previous = offset;
    }
    // A ray leaving the plant can meet the patch lit by the window on the
    // opposite wall. The inner disk is sunlit, its outer edge is in penumbra.
    const wall = axes.map(([lx, ly, lz]) => {
      const cosine = -(dx * lx + dy * ly + dz * lz);
      const edge = clamp((cosine - 0.48) / 0.38);
      return edge * edge * (3 - 2 * edge);
    });
    paths.push({ dx, dy, dz, steps, wall });
  }
  return paths;
}

function gatherLinks({ area, normal, active }, ballY) {
  const paths = gatherPaths(), offsets = new Uint32Array(count + 1);
  const wall = new Float32Array(count * axes.length);
  const wallDirections = new Float32Array(wall.length * 3);
  const coarseNormals = new Float32Array(3 * count);
  const senders = [], weights = [], directions = [];
  const seen = new Float32Array(count), touched = [];
  const hitDirections = new Float32Array(3 * count);
  for (let k = 0; k < count; k++) {
    offsets[k] = weights.length;
    if (!active[k]) continue;
    const x = k % nx, y = Math.floor(k / nx) % ny, z = Math.floor(k / (nx * ny));
    const px = (x + 0.5) * step + low.x, py = (y + 0.5) * step + low.y - ballY;
    const pz = (z + 0.5) * step + low.z, radius = Math.hypot(px, py, pz);
    const onBall = radius < 1.20;
    if (onBall) {
      coarseNormals[3 * k] = px / radius;
      coarseNormals[3 * k + 1] = py / radius;
      coarseNormals[3 * k + 2] = pz / radius;
    }
    let total = 0;
    for (const ray of paths) {
      const cosine = onBall ? Math.max(0, (px * ray.dx + py * ray.dy + pz * ray.dz) / radius) : 1;
      if (cosine <= 0) continue;
      total += cosine;
      let throughput = 1;
      for (const hit of ray.steps) {
        const ix = x + hit.x, iy = y + hit.y, iz = z + hit.z;
        if (ix < 0 || ix >= nx || iy < 0 || iy >= ny || iz < 0 || iz >= nz) break;
        const sender = k + hit.offset;
        if (!area[sender]) continue;
        const n = sender * 3;
        const facing = Math.abs(normal[n] * ray.dx + normal[n + 1] * ray.dy + normal[n + 2] * ray.dz);
        const opacity = area[sender] * (0.24 + 0.76 * facing);
        if (!seen[sender]) touched.push(sender);
        const share = cosine * throughput * opacity;
        seen[sender] += share;
        hitDirections[n] += share * ray.dx;
        hitDirections[n + 1] += share * ray.dy;
        hitDirections[n + 2] += share * ray.dz;
        throughput *= 1 - opacity;
        if (throughput < 0.025) break;
      }
      const open = cosine * throughput;
      for (let j = 0; j < axes.length; j++) {
        if (!ray.wall[j]) continue;
        const patch = k * poses + j, share = open * ray.wall[j];
        wall[patch] += share;
        wallDirections[3 * patch] += share * ray.dx;
        wallDirections[3 * patch + 1] += share * ray.dy;
        wallDirections[3 * patch + 2] += share * ray.dz;
      }
    }
    for (const sender of touched) {
      senders.push(sender);
      weights.push(seen[sender] / total);
      for (let c = 0; c < 3; c++) {
        const component = 3 * sender + c;
        directions.push(Math.round(127 * hitDirections[component] / seen[sender]));
        hitDirections[component] = 0;
      }
      seen[sender] = 0;
    }
    touched.length = 0;
    for (let j = 0; j < axes.length; j++) {
      const patch = k * poses + j;
      wall[patch] /= total;
      for (let c = 0; c < 3; c++) wallDirections[3 * patch + c] /= total;
    }
  }
  offsets[count] = weights.length;
  return { offsets, senders: Uint16Array.from(senders), weights: Float32Array.from(weights),
    directions: Int8Array.from(directions), wall, wallDirections, coarseNormals };
}

function incomingSun({ area, normal }, [dx, dy, dz], pose) {
  const sun = new Float32Array(count);
  const angle = pose * Math.PI * 2 / poses, c = Math.cos(angle), s = Math.sin(angle);
  const ray = [];
  for (let t = 0.88; t < 50; t += 0.82) {
    const x = Math.round(dx*t), y = Math.round(dy*t), z = Math.round(dz*t);
    const offset = index(x,y,z);
    if (offset && ray.at(-1)?.offset !== offset) ray.push({ x, y, z, offset });
  }
  for (let k = 0; k < count; k++) {
    if (!area[k]) continue;
    const n = k * 3, dot = normal[n] * dx + normal[n + 1] * dy + normal[n + 2] * dz;
    const cosine = Math.max(0, dot);
    if (!cosine) continue;
    const x = k % nx, y = Math.floor(k / nx) % ny, z = Math.floor(k / (nx * ny));
    const px = low.x + (x + 0.5) * step, py = low.y + (y + 0.5) * step, pz = low.z + (z + 0.5) * step;
    let visibility = sunAt(c * px + s * pz, py, -s * px + c * pz);
    for (const tap of ray) {
      const ix = x + tap.x, iy = y + tap.y, iz = z + tap.z;
      if (visibility < 0.012 || ix < 0 || ix >= nx || iy < 0 || iy >= ny || iz < 0 || iz >= nz) break;
      const h = k + tap.offset;
      if (!area[h]) continue;
      const j = h * 3;
      const facing = Math.abs(normal[j] * dx + normal[j + 1] * dy + normal[j + 2] * dz);
      visibility *= 1 - area[h] * (0.24 + 0.76 * facing);
    }
    sun[k] = visibility * cosine;
  }
  return sun;
}

const luminance = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

function floorReturn(patches, face, coarseNormals, active) {
  const field=new Float32Array(count*4);
  const theta=face*2*Math.PI/poses, c=Math.cos(theta), s=Math.sin(theta);
  for (const p of patches) {
    const sx=c*p.x-s*p.z, sz=s*p.x+c*p.z;
    for (let k=0; k<count; k++) {
      const j=3*k;
      if (!active[k]) continue;
      const x=low.x+(k%nx+0.5)*step, y=low.y+(Math.floor(k/nx)%ny+0.5)*step;
      const z=low.z+(Math.floor(k/(nx*ny))+0.5)*step;
      const dx=sx-x, dy=p.y-y, dz=sz-z, d2=dx*dx+dy*dy+dz*dz;
      const facing=dx*coarseNormals[j]+dy*coarseNormals[j+1]+dz*coarseNormals[j+2];
      if (facing<=0) continue;
      const share=p.area*(-dy)*facing/(d2*(Math.PI*d2+p.area));
      const m=4*k, moment=share/Math.sqrt(d2);
      field[m]+=share; field[m+1]+=moment*dx; field[m+2]+=moment*dy; field[m+3]+=moment*dz;
    }
  }
  return field;
}

// Finite plaster patches can be hidden by the crown or a moss cushion.
// Trace to their centroids in object space. Store the visible fraction for
// live shading and return irradiance for the next surface-to-surface bounce.
function incomingPlaster({ active, area, normal }, daylight, pose) {
  const rotation = new Matrix4().makeRotationY(-pose * Math.PI * 2 / poses);
  const patches = daylight.groups.map(p => ({ center: p.center.clone().applyMatrix4(rotation), area: p.area }));
  const panelNormal = daylight.normal.clone().transformDirection(rotation);
  const cosSun = daylight.normal.dot(toSun);
  const visibility = new Float32Array(count).fill(1), incident = new Float32Array(count);
  for (let k = 0; k < count; k++) {
    if (!active[k]) continue;
    const x = k % nx, y = Math.floor(k / nx) % ny, z = Math.floor(k / (nx * ny));
    const px = low.x + (x + 0.5) * step, py = low.y + (y + 0.5) * step, pz = low.z + (z + 0.5) * step;
    let visible = 0, total = 0;
    for (const patch of patches) {
      const vx = patch.center.x - px, vy = patch.center.y - py, vz = patch.center.z - pz;
      const distance2 = vx * vx + vy * vy + vz * vz, distance = Math.sqrt(distance2);
      const dx = vx / distance, dy = vy / distance, dz = vz / distance;
      const emit = Math.max(0, -(panelNormal.x * dx + panelNormal.y * dy + panelNormal.z * dz));
      const share = emit * patch.area / (Math.PI * distance2 + patch.area);
      if (share <= 0) continue;
      let open = 1, previous = k;
      for (let t = 1.35; t < distance / step; t += 0.9) {
        const ix = x + Math.round(t * dx), iy = y + Math.round(t * dy), iz = z + Math.round(t * dz);
        if (ix < 0 || ix >= nx || iy < 0 || iy >= ny || iz < 0 || iz >= nz || open < 0.025) break;
        const h = index(ix, iy, iz);
        if (h === previous) continue;
        previous = h;
        if (!area[h]) continue;
        const j = h * 3;
        const facing = Math.abs(normal[j] * dx + normal[j + 1] * dy + normal[j + 2] * dz);
        open *= 1 - area[h] * (0.24 + 0.76 * facing);
      }
      total += share;
      visible += share * open;
      const j = 3 * k, facing = normal[j] * dx + normal[j + 1] * dy + normal[j + 2] * dz;
      incident[k] += cosSun * share * open * Math.max(0, facing);
    }
    if (total) visibility[k] = visible / total;
  }
  return { visibility, incident };
}

// mrdoob, 19/bake.js, turned() (MIT, see Erosion-LICENSE.txt): recover the
// incoming lobe from cosine-weighted rays at the coarse normal. For the open
// probes around the crown the rays already cover the entire sphere.
function storeLobe(pixels, texel, mx, my, mz, energy, normals, j) {
  energy = Math.max(energy, 1e-6);
  let vx = mx / energy, vy = my / energy, vz = mz / energy;
  const x = normals[j], y = normals[j + 1], z = normals[j + 2];
  const surface = x !== 0 || y !== 0 || z !== 0;
  if (surface) {
    const along = vx * x + vy * y + vz * z;
    const up = Math.max(-1.5, Math.min(1.5, 18 * (along - 2 / 3)));
    const denominator = 3 * Math.max(0.08, 1 - 2 / 3 * up);
    vx = (4 * (vx - x * along) + x * up) / denominator;
    vy = (4 * (vy - y * along) + y * up) / denominator;
    vz = (4 * (vz - z * along) + z * up) / denominator;
  }
  const length = Math.max(Math.hypot(vx, vy, vz), 1e-5), reach = Math.min(length, 0.85);
  const scale = reach / length;
  let level = energy;
  if (surface) {
    const q = Math.max(1e-4, 0.5 + 0.5 * (vx * x + vy * y + vz * z) / length);
    const exponent = 2 * reach + 1, base = (1 - reach) / (1 + reach);
    level /= Math.max(0.05, base + (1 - base) * (1 + exponent) * q ** exponent);
  }
  const half = toHalfFloat;
  pixels[texel] = half(vx * scale * level);
  pixels[texel + 1] = half(vy * scale * level);
  pixels[texel + 2] = half(vz * scale * level);
  pixels[texel + 3] = half(level);
}

export function bakeBounce(proxy, ballY, daylight, floor, atlas) {
  const { offsets, senders, weights, directions, wall, wallDirections, coarseNormals } = gatherLinks(proxy, ballY);
  const { color, active } = proxy;
  const pixels=atlas.color.image.data, lobes=atlas.lobe.image.data;
  const rgba = new Uint32Array(pixels.buffer);
  const moment = new BigUint64Array(lobes.buffer);
  const probes = [], surfaces = [];
  for (let k=0; k<count; k++) {
    if (active[k]) probes.push(k);
    if (proxy.area[k]) surfaces.push(k);
  }
  // Outside the geometry's one-cell apron, every probe sees exactly the
  // same open wall. Initialize that part of each atlas tile in scanlines.
  const openColor = Uint8Array.from([...wallPigment.map(v=>Math.round(255*Math.sqrt(.15*v))),255]);
  const openWord = new Uint32Array(openColor.buffer)[0];
  const openMoment = new Uint16Array(4), freeNormal = [0,0,0];
  rgba.fill(openWord);
  const wallLuminance = luminance(...wallPigment);
  const floorPigment = [0.062,0.054,0.044], floorLuminance = luminance(...floorPigment);
  for (const [face, axis] of axes.entries()) {
    storeLobe(openMoment,0,...axis.map(x=>wallLuminance*(-.12*x)),luminance(...wallPigment.map(v=>.15*v)),freeNormal,0);
    const openLobe = new BigUint64Array(openMoment.buffer)[0];
    for (let z=0; z<nz; z++) for (let y=0; y<ny; y++) {
      const start = (face%columns)*nx + columns*nx*(y + Math.floor(face/columns)*ny + 2*ny*z);
      moment.fill(openLobe,start,start+nx);
    }
    const below = floorReturn(floor,face,coarseNormals,active);
    const sun = incomingSun(proxy, axis, face);
    const reveal = incomingPlaster(proxy, daylight, face), plaster = daylight.plaster.toArray();
    let exitance = new Float32Array(3 * count), next = new Float32Array(3 * count);
    for (const k of surfaces) {
      for (let c = 0; c < 3; c++) exitance[3 * k + c] = (sun[k] + reveal.incident[k] * plaster[c]) * color[3 * k + c];
    }
    // Each pass adds a diffuse reflection. Direct sun remains in the shadow
    // map; the atlas stores only surface-to-surface and wall return.
    for (let bounce = 0; bounce < 2; bounce++) {
      for (const k of (bounce === 0 ? surfaces : probes)) {
        const j = 3 * k;
        const visibleWall = wall[poses * k + face];
        let r = visibleWall * wallPigment[0], g = visibleWall * wallPigment[1], b = visibleWall * wallPigment[2];
        const wp = (poses * k + face) * 3;
        let mx = wallLuminance * wallDirections[wp];
        let my = wallLuminance * wallDirections[wp + 1];
        let mz = wallLuminance * wallDirections[wp + 2];
        const f = 4*k;
        r += below[f]*floorPigment[0]; g += below[f]*floorPigment[1]; b += below[f]*floorPigment[2];
        mx += below[f+1]*floorLuminance; my += below[f+2]*floorLuminance; mz += below[f+3]*floorLuminance;
        for (let hit = offsets[k]; hit < offsets[k + 1]; hit++) {
          const source = 3 * senders[hit], w = weights[hit];
          r += exitance[source] * w;
          g += exitance[source + 1] * w;
          b += exitance[source + 2] * w;
          if (bounce === 1) {
            const radiance = w * luminance(exitance[source], exitance[source + 1], exitance[source + 2]) / 127;
            mx += directions[3 * hit] * radiance;
            my += directions[3 * hit + 1] * radiance;
            mz += directions[3 * hit + 2] * radiance;
          }
        }
        if (bounce === 0) {
          const returned = reveal.incident[k];
          next[j] = (sun[k] + returned * plaster[0] + r) * color[j];
          next[j + 1] = (sun[k] + returned * plaster[1] + g) * color[j + 1];
          next[j + 2] = (sun[k] + returned * plaster[2] + b) * color[j + 2];
        } else {
          const x = k % nx + face % columns * nx;
          const y = Math.floor(k / nx) % ny + Math.floor(face / columns) * ny;
          const z = Math.floor(k / (nx * ny)), texel = 4 * (x + columns * nx * (y + 2 * ny * z));
          pixels[texel] = Math.round(255 * Math.sqrt(clamp(r)));
          pixels[texel + 1] = Math.round(255 * Math.sqrt(clamp(g)));
          pixels[texel + 2] = Math.round(255 * Math.sqrt(clamp(b)));
          pixels[texel + 3] = Math.round(255 * reveal.visibility[k]);
          storeLobe(lobes, texel, mx, my, mz, luminance(r, g, b), coarseNormals, j);
        }
      }
      [exitance, next] = [next, exitance];
    }
  }
  for(const map of [atlas.color,atlas.lobe])map.needsUpdate=true;
}

