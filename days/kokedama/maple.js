import * as THREE from 'three/webgpu';
import { Fn, attribute, diffuseColor, mix, normalGeometry, normalView, positionGeometry, positionView, positionViewDirection, sin, texture, transformNormalToView, uint, uniformArray, uv, vec3, vec4 } from 'three/tsl';
import { cycles } from '/shared/loop.js';
import { GeometryBatch, TAU, clamp, lerp, planePoint, relief, tangentFrame, tint, tube, v3 } from './geometry.js';

export const leafReflectance = 0.74;

// The buds are modelled in the same elevation as the first pose. Each blade
// fans around its own petiole; the third coordinate gives the side elevations.
const leaves = [
  {
    root: [815, 210, 0.04], slope: [0.56, -0.44], palette: 'garnet',
    tips: [[733,222,0,-8],[746,133,7,-10],[951,46,-16,-18],[1065,222,4,-30],[966,342,13,-9],[807,297,4,-4]],
    notches: [[789,199],[814,176],[851,179],[857,210],[832,234]],
  }, {
    root: [656, 225, 0.47], slope: [-0.51, -0.32], palette: 'amber',
    tips: [[615,269,-2,-7],[502,274,-3,-24],[493,221,-2,-19],[519,102,7,-19],[720,112,0,8],[721,171,0,6],[718,251,0,-8]],
    notches: [[621,226],[565,212],[590,184],[654,197],[692,190],[670,219]],
  }, {
    root: [498,280, -0.90], slope: [0.62, -0.18], palette: 'olive',
    tips: [[464,345,-5,-2],[341,411,-12,-26],[286,261,-2,-27],[453,219,6,-3],[505,251,3,-1]],
    notches: [[460,296],[424,275],[465,250],[495,265]],
  }, {
    root: [737,345, 0.33], slope: [0.29, 0.19], palette: 'green',
    tips: [[686,380,0,-5],[728,316,2,0],[846,336,1,-10],[873,454,13,-20],[751,441,8,-7]],
    notches: [[726,348],[750,337],[779,346],[771,380]],
  }, {
    root: [530,392, -0.67], slope: [0.48, 0.25], palette: 'copper',
    tips: [[563,415,2,-3],[512,430,-2,-4],[451,437,-2,-9],[423,387,-1,-14],[495,351,5,0],[558,359,-4,-3]],
    notches: [[532,402],[510,408],[488,386],[505,368],[530,372]],
  }, {
    root: [424,555, 0.68], slope: [-0.72, -0.05], palette: 'rust',
    tips: [[438,634,4,-5],[324,693,-12,-18],[197,635,-2,-18],[264,573,-4,-13],[308,523,2,-13],[375,517,5,2]],
    notches: [[407,576],[342,593],[305,573],[392,550],[395,537]],
  },
];

const palettes = {
  garnet: [[91,32,35],[151,57,51],[182,88,77],[222,146,123]],
  amber:  [[93,73,32],[168,133,62],[188,108,71],[231,177,110]],
  olive:  [[78,82,36],[140,115,50],[179,88,45],[213,158,93]],
  green:  [[41,49,11],[83,84,18],[132,74,27],[172,127,50]],
  copper: [[93,43,36],[148,67,51],[180,96,77],[220,142,115]],
  rust:   [[120,56,38],[185,90,62],[206,111,78],[237,156,111]],
};

// Each short petiole grows from a node on an existing twig. The lamina
// points away from the parent blade, like the smaller leaf of a maple pair.
const lateralBuds = [
  { from:[760,253,0.12], root:[779,270,0.22], donor:0, size:0.36, roll:-0.55, yaw:0.32 },
  { from:[664,246,0.33], root:[647,258,0.52], donor:1, size:0.39, roll:0.89, yaw:-0.65 },
  { from:[537,306,-0.69], root:[523,319,-0.91], donor:2, size:0.42, roll:0.43, yaw:0.23 },
];
const point2 = (x, y) => new THREE.Vector2(x, y);
const between = (a, b, t) => a.clone().lerp(b, t);
const rgb = (c, alpha = 1) => 'rgba(' + c.slice(0, 3).map(Math.round).join(',') + ',' + alpha + ')';
function maplePoint(coords) {
  const p = planePoint(coords);
  p.z += 0.20 + 0.15 * clamp(p.y);
  p.x -= 0.055 * (1 - clamp(p.y / 0.55));
  return p;
}

// Reserve a cylinder for the rope, its stray fibres and the eye. A plane
// tangent to that cylinder separates each blade from it. Bound the rotation
// of every vertex about its own petiole, including the shader's breathing bend.
function maximumLeafTurn(geometry, root) {
  const positions = geometry.getAttribute('position'), flex = geometry.getAttribute('flex');
  const radius = Math.hypot(root.x, root.z);
  const outward = v3(root.x / radius, 0, root.z / radius), p = v3();
  let turn = Math.PI;
  for (let i = 0; i < positions.count; i++) {
    p.fromBufferAttribute(positions, i);
    const length = p.length();
    const bend = 0.038 * Math.hypot(1, 0.16) * flex.getX(i) ** 1.6;
    const room = radius - 0.115 - bend;
    if (length <= room) continue;
    const restAngle = Math.acos(clamp(p.dot(outward) / length, -1, 1));
    turn = Math.min(turn, Math.acos(clamp(-room / length, -1, 1)) - restAngle);
  }
  return Math.max(0, turn);
}

function makeLeaf(spec, ctx, phase) {
  const { random, noise } = ctx;
  const root = point2(...spec.root), palette = palettes[spec.palette];
  const lobes = spec.tips.map(([x, y, bx, by], i) => {
    const tip = point2(x, y), axis = tip.clone().sub(root), length = axis.length();
    const lateral = point2(-axis.y, axis.x).normalize();
    const center = t => between(root, tip, t).addScaledVector(point2(bx, by), 4.5 * (t - t ** 2.26));
    const split = 0.22;
    const margins = [0,1].map(() => {
      const count = Math.max(4, Math.round(length / (14.3 + random() * 3.0)));
      const ends = [0], heights = [], peaks = [];
      for (let j = 0; j < count; j++) {
        ends.push(ends[j] + 0.54 + random() * 1.00);
        heights.push(0.44 + random() * 0.78 + 0.23 * Math.cos(j * 2.72));
        peaks.push(0.70 + random() * 0.14);
      }
      const total = ends.at(-1);
      return { ends: ends.map(value => value / total), heights, peaks };
    });
    const sides = [i === 0 ? root : point2(...spec.notches[i - 1]), i === spec.tips.length - 1 ? root : point2(...spec.notches[i])];
    function edge(t, k, toothed = true) {
      if (t <= split) return between(root, sides[k], t / split);
      const s = (t - split) / (1 - split);
      const sign = k === 0 ? -1 : 1;
      const valley = sides[k].clone().sub(center(split));
      const width = Math.sin(Math.PI * s) ** 0.99 * (1 - 0.82 * s) ** 1.26;
      const p = center(t).addScaledVector(valley, (1 - s) ** 2.04)
        .addScaledVector(lateral, sign * length * 0.124 * width);
      if (toothed) {
        const { ends, heights, peaks } = margins[k];
        const j = Math.max(0, ends.findIndex(end => end >= s) - 1);
        const tooth = clamp((s - ends[j]) / (ends[j + 1] - ends[j]));
        const peak = peaks[j];
        let wave = tooth < peak ? tooth / peak : (1 - tooth) / (1 - peak);
        if (tooth < 0.43) wave += 0.18 * Math.max(0, 1 - Math.abs(tooth - 0.31) / 0.12);
        const depth = Math.min(7.9, 0.056 * length) * heights[j] * width ** 0.69;
        p.addScaledVector(lateral, sign * depth * wave ** 1.6).addScaledVector(axis, depth / length * wave * 2.42);
      }
      return p;
    }
    const samples = new Set([0, split * 0.5, split]);
    for (const { ends, peaks } of margins) for (let j = 0; j < peaks.length; j++) {
      for (const f of [0.31, 0.43, peaks[j], 1]) samples.add(split + (1 - split) * lerp(ends[j], ends[j + 1], f));
    }
    const rows = [...samples].sort((a,b) => a - b);
    return { tip, center, edge, axis: axis.clone().normalize(), lateral, length, split, rows };
  });
  const outline = lobes.flatMap(l => l.rows.flatMap(t => [l.edge(t, 0), l.edge(t, 1)]));
  const x0 = Math.floor(Math.min(...outline.map(p => p.x))) - 3, y0 = Math.floor(Math.min(...outline.map(p => p.y))) - 3;
  const w = Math.ceil(Math.max(...outline.map(p => p.x)) - x0) + 3, h = Math.ceil(Math.max(...outline.map(p => p.y)) - y0) + 3;
  const canvas = document.createElement('canvas'), scale = 1;
  canvas.width = w * scale; canvas.height = h * scale;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  const pixels = g.createImageData(canvas.width, canvas.height);
  const [shadow, body, flush, vein] = palette;
  const seed = random() * 150;
  for (let y = 0, k = 0; y < canvas.height; y++) for (let x = 0; x < canvas.width; x++, k += 4) {
    const px = x0 + x / scale, py = y0 + y / scale;
    const d = Math.hypot(px - root.x, py - root.y);
    const patches = noise.noise(px * 0.019 + seed, py * 0.024) * 0.20 + noise.noise(px * 0.079, py * 0.068) * 0.13;
    const bloom = clamp((d / Math.max(w, h) - 0.18) * 0.85 + patches);
    const mottling = 0.65 + patches + noise.noise(px * 0.22, py * 0.20 + seed) * 0.15;
    const grain = (random() - 0.5) * 21 + noise.noise(px * 0.58, py * 0.62) * 13;
    for (let c = 0; c < 3; c++) pixels.data[k + c] = lerp(lerp(shadow[c], body[c], mottling), flush[c], bloom) + grain;
    pixels.data[k + 3] = 255;
  }
  // Keep the original seeded vein and leaf sequence after downsampling the
  // pigment field from two texels per design pixel to one.
  for (let i = 0; i < 3 * w * h; i++) random();
  g.putImageData(pixels, 0, 0);
  g.setTransform(scale, 0, 0, scale, -x0 * scale, -y0 * scale);
  // A fine, interrupted net between the major veins.
  g.strokeStyle = rgb(vein, 0.16);
  g.lineWidth = 0.34;
  for (let y = y0; y < y0 + h; y += 4.0) {
    for (let x = x0; x < x0 + w; x += 5.8) {
      const j = noise.noise(x * 0.12, y * 0.08) * 2;
      const k = noise.noise(x * 0.10, y * 0.16) * 2;
      g.beginPath(); g.moveTo(x + j, y + k); g.lineTo(x + 2 + j, y + k - 2.1);
      g.lineTo(x + 5.2 + j, y + k - 1.4); g.stroke();
    }
  }
  const vessels = [];
  function stroke(points, color, width, absorption = 0) {
    const path = new Path2D();
    path.moveTo(points[0].x, points[0].y);
    for (const p of points.slice(1)) path.lineTo(p.x, p.y);
    g.strokeStyle = color; g.lineWidth = width; g.stroke(path);
    if (absorption) vessels.push({ path, width, absorption });
  }
  const positions = [], normals = [], uvs = [], flex = [], thinness = [], indices = [];
  const maxLength = Math.max(...lobes.map(l => l.length));
  for (let i = 0; i < lobes.length; i++) {
    const l = lobes[i];
    for (const side of [0, 1]) {
      const ribCount = Math.max(4, Math.round(l.length / 17));
      for (let j = 1; j < ribCount; j++) {
        const f = j / ribCount * 0.93, out = Math.min(0.98, f + 0.16 + random() * 0.09);
        const begin = l.center(f), finish = l.edge(out, side, false);
        const knee = between(l.center(f + (out - f) * 0.25), finish, 0.48)
          .addScaledVector(l.lateral, (side ? 1 : -1) * l.length * 0.035 * (1 - f));
        const lineWidth = Math.min(1.12, l.length * 0.007) * (1 - f * 0.38);
        const curve = fraction => between(between(begin, knee, fraction), between(knee, finish, fraction), fraction);
        const rib = [0,0.2,0.4,0.6,0.8,1].map(curve);
        const shaded = rib.map(p => p.clone().add(point2(0.77, 0.60)));
        const ink = rgb(shadow.map(c => c * 0.67), 0.58);
        stroke(shaded.slice(0,4), ink, lineWidth + 0.54);
        stroke(shaded.slice(3), ink, lineWidth * 0.76);
        stroke(rib, rgb(vein, 0.56), lineWidth * 0.81, 0.60);
        for (let k = 1; k < 5; k++) {
          const p = between(knee, finish, k / 5), end = between(l.center(Math.min(1, out + 0.037)), l.edge(Math.min(1, out + 0.039), side), k / 5 * 0.52 + 0.42);
          stroke([p, end], rgb(vein, 0.23), 0.35, 0.24);
        }
      }
      const margin = l.rows.filter(t => t >= l.split).map(t => l.edge(t, side));
      stroke(margin, rgb(flush, 0.40), Math.min(5.5, l.length * 0.036));
      stroke(margin, rgb(flush.map(v => v * 1.25), 0.75), 0.95);
    }
    for (let j = 0; j < 25; j++) {
      const f = j / 25, p = l.center(f), q = l.center((j + 1) / 25);
      const width = (1.18 - 1.04 * f) * clamp(l.length / 160, 0.42, 1);
      stroke([p.clone().add(point2(0.7, 0.6)), q.clone().add(point2(0.7, 0.6))], rgb(shadow, 0.62), width + 0.7);
      stroke([p, q], rgb(vein, 0.89), width, 0.76);
    }
    let previous;
    for (const t of l.rows) {
      const row = [], center = l.center(t);
      const halfWidths = [0, 1].map(side => Math.abs(l.edge(t, side, false).sub(center).dot(l.lateral)));
      for (const s of [-1, -0.52, 0, 0.52, 1]) {
        const p = between(center, l.edge(t, s < 0 ? 0 : 1), Math.abs(s));
        const dx = p.x - root.x, dy = p.y - root.y;
        const distance = Math.hypot(dx, dy) / maxLength;
        // The midrib is folded up, the margins cup, and the long tips curl back.
        const bow = Math.sin(t * Math.PI) * l.length * 0.10 * (1 - Math.abs(s)) + (t ** 3) * l.length * (0.045 + 0.08 * Math.sin(i * 2 + phase));
        const ripple = Math.sin(dx * 0.054 + dy * 0.036 + i) * Math.abs(s) * 1.55 * Math.sin(Math.PI * t);
        // Use the smooth lamina tangent here: a saw-tooth changes the outline,
        // but it does not make a heavy crease across the entire leaf.
        const lengthSlope = 0.10 * Math.PI * Math.cos(t * Math.PI) * (1 - Math.abs(s))
          + 3 * t * t * (0.045 + 0.08 * Math.sin(i * 2 + phase));
        // A narrow lobe of the same height has a steeper fold. Recover its
        // slope from its smooth margin so the two faces catch different
        // amounts of light when the broad reflected source passes overhead.
        const lift = 0.10 * l.length * Math.sin(Math.PI * t);
        const slope = Math.min(1.35, lift / Math.max(4, halfWidths[s < 0 ? 0 : 1]));
        const crossSlope = -Math.tanh(3 * s) * slope + 0.045 * Math.cos(dx * 0.055 + dy * 0.033);
        const gx = spec.slope[0] + l.axis.x * lengthSlope + l.lateral.x * crossSlope;
        const gy = spec.slope[1] + l.axis.y * lengthSlope + l.lateral.y * crossSlope;
        const normal = v3(-gx, gy, 1).normalize();
        row.push(positions.length / 3);
        normals.push(normal.x, normal.y, normal.z);
        positions.push(dx / 313.5, -dy / 313.5, (dx * spec.slope[0] + dy * spec.slope[1] + bow + ripple) / 313.5);
        uvs.push((p.x - x0) / w, 1 - (p.y - y0) / h);
        flex.push(distance);
        thinness.push(0.32 + 0.45 * Math.abs(s) ** 0.65 + 0.23 * t);
      }
      if (previous) for (let k = 0; k < 4; k++) indices.push(previous[k], previous[k + 1], row[k], row[k], previous[k + 1], row[k + 1]);
      previous = row;
    }
  }
  // Alpha stores how much light gets past the veins, in the same atlas as
  // the pigment. The silhouette still comes entirely from the mesh.
  g.globalCompositeOperation = 'destination-out';
  for (const { path, width, absorption } of vessels) {
    g.strokeStyle = 'rgba(0,0,0,' + absorption + ')';
    g.lineWidth = width * 1.52;
    g.stroke(path);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('thinness', new THREE.Float32BufferAttribute(thinness, 1));
  geometry.setAttribute('flex', new THREE.Float32BufferAttribute(flex, 1));
  geometry.setIndex(indices);
  const pivot = new THREE.Object3D();
  pivot.position.copy(maplePoint(spec.root));
  pivot.userData.maxTurn = maximumLeafTurn(geometry, pivot.position);
  pivot.updateMatrix();
  const samples = [v3()];
  for (const lobe of lobes) for (const t of [0.40, 0.72, 0.98]) {
    const p = lobe.center(t), dx = p.x - root.x, dy = p.y - root.y;
    samples.push(v3(dx, -dy, dx * spec.slope[0] + dy * spec.slope[1] + Math.sin(t * Math.PI) * lobe.length * 0.1).divideScalar(313.5));
  }
  const transmission = { garnet: 0.50, amber: 0.54, olive: 0.44, green: 0.28, copper: 0.28, rust: 0.29 };
  const hinge = v3(0.7 * Math.cos(phase),0.91,0.37 + 0.43*spec.slope[0]).normalize();
  return { canvas, geometry, pivot, samples, hinge, phase, upper:v3(-spec.slope[0],spec.slope[1],1).normalize(), transmission:transmission[spec.palette],
    lobeRows:lobes.map(lobe => lobe.rows.length) };
}

function makeSmallBlade(parts, bud, id) {
  const parent = parts[bud.donor], geometry = new THREE.BufferGeometry();
  const vertices = [], indices = [];
  // Three points across a folded lobe keep its midrib. At this size the
  // smaller secondary teeth fit inside a pixel; the atlas retains the veins.
  let start = 0;
  for (const rows of parent.lobeRows) {
    let previous;
    for (let row = 0; ; row = Math.min(rows - 1, row + 3)) {
      const next = vertices.length;
      for (const col of [0,2,4]) vertices.push(start + row*5 + col);
      if (previous !== undefined) {
        for (let col=0; col<2; col++) indices.push(previous+col,previous+col+1,next+col,
          next+col,previous+col+1,next+col+1);
      }
      previous = next;
      if (row === rows-1) break;
    }
    start += rows*5;
  }
  for (const [name,attr] of Object.entries(parent.geometry.attributes)) {
    const data = new Float32Array(vertices.length * attr.itemSize);
    vertices.forEach((vertex,i) => {
      for (let j=0; j<attr.itemSize; j++) data[i*attr.itemSize+j] = attr.array[vertex*attr.itemSize+j];
    });
    geometry.setAttribute(name,new THREE.BufferAttribute(data,attr.itemSize));
  }
  geometry.attributes.bladeID.array.fill(id);
  geometry.setIndex(indices);
  const turn = new THREE.Quaternion().setFromEuler(new THREE.Euler(0,bud.yaw,bud.roll,'ZXY'));
  geometry.applyQuaternion(turn).scale(bud.size,bud.size,bud.size);
  const pivot = new THREE.Object3D();
  pivot.position.copy(maplePoint(bud.root));
  pivot.userData.maxTurn = maximumLeafTurn(geometry,pivot.position);
  pivot.userData.pigment = bud.donor;
  pivot.updateMatrix();
  return { geometry, pivot, samples:parent.samples.map(p=>p.clone().applyQuaternion(turn).multiplyScalar(bud.size)),
    hinge:parent.hinge.clone().applyQuaternion(turn), upper:parent.upper.clone().applyQuaternion(turn),
    phase:0.87 + id*1.21, transmission:parent.transmission };
}

// Diffuse transmission through a thin pigmented sheet, using the same
// shadowed incident light as reflection. The central rib transmits less.
class LeafLighting extends THREE.PhongLightingModel {
  constructor() { super(false); }
  direct(input, builder) {
    super.direct(input, builder);
    const back = builder.material.sheetNormal.dot(input.lightDirection).negate().max(0);
    // Spore 16/leaf-material.js and tissue.js (mrdoob, MIT). A slanting
    // ray travels farther through the same thickness. Veins remain dense.
    const material = builder.material;
    const path = material.opticalDepth.div(back.max(0.24));
    const transmitted = material.lamina.pow(path).mul(material.openTissue)
      .mul(back).mul(1 / Math.PI).mul(input.lightColor);
    input.reflectedLight.directDiffuse.addAssign(transmitted);
    // In the crown, retain the calibrated near-field estimate when the
    // window dominates. Compare the two transport estimates at the same
    // pigment; the wall behind the leaf never enters this calculation.
    const sun=diffuseColor.rgb.mul(normalView.dot(input.lightDirection).max(0))
      .mul(input.lightColor).mul(1/Math.PI).add(transmitted);
    const luma=vec3(.2126,.7152,.0722);
    const near=sun.rgb.add(material.crownReturn).dot(luma);
    const distant=material.roomCorrection.dot(luma).max(0);
    const share=distant.div(near.add(distant).max(.000001));
    input.reflectedLight.indirectDiffuse.addAssign(material.roomCorrection.mul(share.smoothstep(.39,.63)));
  }
}

class LeafMaterial extends THREE.MeshStandardNodeMaterial {
  setupLightingModel() { return new LeafLighting(); }
}

// One pigment atlas and one draw, with a separate petiole transform and
// contact stamp for each leaf. The seed still draws every blade from scratch.
function joinPetiole(part, stalk, id) {
  const g=part.geometry, p=g.attributes.position, n=p.count;
  const offset=part.pivot.position.clone().sub(stalk.base);
  const wood=stalk.mesh.geometry, wp=wood.attributes.position, wn=wood.attributes.normal;
  const uv=g.attributes.uv, attach=stalk.base;
  g.translate(offset.x,offset.y,offset.z);
  for (const sample of part.samples) sample.add(offset);
  const indices=Array.from(g.index.array);
  for (const index of wood.index.array) indices.push(index+n);
  for(const [name,attr] of Object.entries(g.attributes)) {
    const width=attr.itemSize, data=new Float32Array((n+wp.count)*width);
    data.set(attr.array);
    for(let i=0; i<wp.count; i++) {
      const k=(n+i)*width;
      if(name==='position') data.set([wp.getX(i)-attach.x,wp.getY(i)-attach.y,wp.getZ(i)-attach.z],k);
      if(name==='normal') data.set([wn.getX(i),wn.getY(i),wn.getZ(i)],k);
      if(name==='uv') data.set([uv.getX(0),uv.getY(0)],k);
      if(name==='bladeID') data[k]=id;
    }
    g.setAttribute(name,new THREE.BufferAttribute(data,width));
  }
  // A petiole is a tube. Its lower skin rotates with the blade even though
  // both sides have outward-facing triangles. Zero denotes the blade and
  // [1,3] encodes the stalk's circumference in the existing vertex channel.
  const stalkSkin=new Float32Array(n+wp.count), radial=v3();
  for(let i=0;i<wp.count;i++) stalkSkin[n+i]=2-radial.fromBufferAttribute(wn,i).dot(part.upper);
  g.setAttribute('stalk',new THREE.BufferAttribute(stalkSkin,1));
  g.setIndex(indices);
  part.pivot.position.copy(attach);
  part.pivot.userData.maxTurn=maximumLeafTurn(g,attach);
  part.pivot.updateMatrix();
}

function leafLayer(ctx, parts, map, folds) {
  const mat = new LeafMaterial({ side:THREE.DoubleSide, roughness:0.77 });
  const id = uint(attribute('bladeID','float'));
  const all = parts.map(() => ({ placement:new THREE.Vector4(0,0,0,1),
    base:new THREE.Vector4(0,0,0,1), tip:new THREE.Vector4(0,0,0,1) }));
  // Both the shadow and beauty passes read the same nine leaf records. One
  // upload per pass retains the original transforms and tissue coefficients.
  const records=uniformArray(all.flatMap(({placement,base,tip},i)=>{
    const {pivot,transmission}=parts[i];
    return [placement,base,tip,new THREE.Vector4(...pivot.position,transmission)];
  }),'vec4');
  const slot=id.mul(uint(4));
  const placement=records.element(slot),rest=records.element(slot.add(uint(1)));
  const tips=records.element(slot.add(uint(2))),optics=records.element(slot.add(uint(3)));
  const flex = attribute('flex', 'float'), phase = attribute('bladeID', 'float').mul(1.21).add(0.87);
  const orientation = mix(rest, tips, flex.clamp()).normalize().toVar();
  const orient = Fn(([q, p]) => p.add(q.xyz.cross(q.xyz.cross(p).add(p.mul(q.w))).mul(2)))
    .setLayout({name: 'orientMaple', type: 'vec3', inputs: [{name:'q',type:'vec4'},{name:'p',type:'vec3'}]});
  // The midrib is a hinge. Turn the two sides toward each other while
  // keeping the petiole fixed. The same position node drives the shadows.
  let surface=positionGeometry, surfaceNormal=normalGeometry;
  if(folds){
    const chart=uniformArray(folds.flatMap(f=>[f.origin,f.side,f.turn]),'vec4');
    const k=id.mul(uint(3)),axis=chart.element(k),side=chart.element(k.add(uint(1)));
    const q=chart.element(k.add(uint(2))), local=positionGeometry.sub(axis.xyz);
    const rotation=vec4(q.xyz.mul(local.dot(side.xyz).sign()),q.w);
    const folding=axis.w.greaterThan(0).and(attribute('stalk','float').equal(0));
    surface=folding.select(orient(rotation,local).add(axis.xyz),positionGeometry);
    surfaceNormal=folding.select(orient(rotation,normalGeometry),normalGeometry);
  }
  const normal = transformNormalToView(orient(orientation, surfaceNormal)).toVarying().normalize();
  const sheetNormal = normal.mul(normal.dot(positionViewDirection).sign());
  mat.sheetNormal = sheetNormal;
  const stalkSkin=attribute('stalk','float'), stalk=stalkSkin.min(1).toVarying();
  const pigment = mix(texture(map),vec4(vec3(...tint('#976044').toArray()),1),stalk);
  // The atlas chart has a single anatomical orientation on every lobe.
  // Its projected handedness also works at folded teeth with reversed winding.
  const sx=positionView.dFdx(), sy=positionView.dFdy(), du=uv().dFdx(), dv=uv().dFdy();
  const jacobian=du.x.mul(dv.y).sub(du.y.mul(dv.x));
  const reverse=sx.cross(sy).dot(positionViewDirection).mul(jacobian).lessThan(0);
  const underside=mix(reverse.select(1,0),stalkSkin.smoothstep(2,2.55),stalk);
  mat.underside=underside;
  // The same rib that blocks transmitted light stands proud on the reverse.
  // Height-gradient normal adapted from mrdoob, Kelp 17/materials.js (MIT).
  const ribs=pigment.a.oneMinus(), height=ribs.mul(0.00165);
  const a=sy.cross(sheetNormal), b=sheetNormal.cross(sx), det=sx.dot(a);
  const slope=a.mul(height.dFdx()).add(b.mul(height.dFdy())).mul(det.sign());
  const ridged=sheetNormal.mul(det.abs().max(1e-10)).sub(slope).normalize();
  mat.normalNode=reverse.and(stalk.lessThan(0.5)).select(ridged,sheetNormal);
  // Mussita's November Acer palmatum photographs (see ref-underside).
  // Retain each lobe's mottling under a softer, less saturated lower skin.
  const gray=pigment.rgb.dot(vec3(0.2126,0.7152,0.0722));
  const skin=mix(pigment.rgb,vec3(gray),0.31).mul(1.14).add(vec3(0.088,0.053,0.051));
  const vein=skin.mul(1.17).add(vec3(0.17,0.095,0.064));
  const lower=mix(skin,vein,ribs.mul(1.35).min(1));
  // The two-sided sheet shares incident energy between reflected light,
  // transmission and absorption. The atlas describes the pigment hue.
  mat.colorNode = vec4(mix(pigment.rgb,lower,underside).mul(leafReflectance), 1);
  const thin = attribute('thinness', 'float');
  const opticalDepth = thin.mul(-0.46).add(1.35).add(pigment.a.oneMinus().mul(0.82));
  mat.opticalDepth = opticalDepth.mul(0.62);
  mat.openTissue = optics.w.toVarying().mul(0.64).add(0.16).mul(thin).mul(pigment.a);
  mat.lamina = pigment.rgb.max(0.0001).mul(vec3(1, 0.98, 0.91));
  mat.diffuseTransmission = mat.lamina.pow(mat.opticalDepth).mul(mat.openTissue);
  // Plaster and floor light also enter the opposite side of the petiole
  // and scatter back through its pith. It has no blade thinness attribute.
  mat.roomTransmission=mix(mat.diffuseTransmission,pigment.rgb.sqrt().mul(.32),stalk);
  mat.castShadowNode = vec4(mat.diffuseTransmission.min(1), 1);
  const bend = sin(cycles(ctx.uLoop,2).add(phase)).sub(sin(phase)).mul(flex.pow(1.6)).mul(0.019);
  mat.positionNode = orient(orientation, surface.add(vec3(0,bend.mul(0.16),bend)))
    .mul(placement.w).add(placement.xyz);
  return {material:mat, poses:all};
}

function makeCanopy(ctx, parts, petioles) {
  const atlas = document.createElement('canvas');
  const pad = 4, widths = [0,0], heights = [];
  parts.forEach(({canvas},i) => {
    const col = i%2, row = Math.floor(i/2);
    widths[col] = Math.max(widths[col],canvas.width + 2*pad);
    heights[row] = Math.max(heights[row] || 0,canvas.height + 2*pad);
  });
  atlas.width = widths[0]+widths[1];
  atlas.height = heights.reduce((a,b)=>a+b,0);
  const pen = atlas.getContext('2d');
  parts.forEach(({canvas,geometry},i) => {
    const x = pad + (i%2 ? widths[0] : 0);
    const y = pad + heights.slice(0,Math.floor(i/2)).reduce((a,b)=>a+b,0);
    pen.drawImage(canvas,x,y);
    const uv = geometry.attributes.uv;
    for (let v=0; v<uv.count; v++) {
      uv.setXY(v,(x+uv.getX(v)*canvas.width)/atlas.width,1-(y+(1-uv.getY(v))*canvas.height)/atlas.height);
    }
    geometry.setAttribute('bladeID',new THREE.BufferAttribute(new Float32Array(uv.count).fill(i),1));
  });
  const map = new THREE.CanvasTexture(atlas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  for (const bud of lateralBuds) parts.push(makeSmallBlade(parts,bud,parts.length));
  parts.forEach((part,id)=>joinPetiole(part,petioles[id],id));
  ctx.touch.register(parts);
  const folds=parts.map(()=>({origin:new THREE.Vector4(0,0,0,0),
    side:new THREE.Vector4(),turn:new THREE.Vector4(0,0,0,1)}));
  const {material:mat,poses}=leafLayer(ctx,parts,map,folds);
  const merged = new THREE.BufferGeometry();
  const vertices = parts.reduce((sum,p)=>sum+p.geometry.attributes.position.count,0);

  for (const [key,attr] of Object.entries(parts[0].geometry.attributes)) {
    const values = new Float32Array(vertices * attr.itemSize);
    let offset = 0;
    for (const {geometry} of parts) {
      const source = geometry.attributes[key].array;
      values.set(source,offset);
      offset += source.length;
    }
    merged.setAttribute(key,new THREE.BufferAttribute(values,attr.itemSize));
  }
  const indices = [];
  let startVertex = 0;
  for (const {geometry} of parts) {
    for (const i of geometry.index.array) indices.push(startVertex+i);

    startVertex += geometry.attributes.position.count;
  }

  merged.setIndex(indices);
  const mesh = new THREE.Mesh(merged,mat);
  mesh.name = 'Maple canopy';
  // A single bounded batch also contains the released blades as they pass the pot.
  mesh.frustumCulled = false;
  // The buffers contain petiole-local coordinates for nine different origins.
  // Use the bounds of all possible leaf poses, including a strong brush.
  const center = v3(0, 0.95, 0);
  let radius = 0;
  for (const {geometry, pivot} of parts) {
    const positions = geometry.attributes.position, flex = geometry.attributes.flex, p = v3();
    let span = 0;
    for (let i = 0; i < positions.count; i++) {
      span = Math.max(span, p.fromBufferAttribute(positions, i).length() + 0.039 * flex.getX(i) ** 1.6);
    }
    radius = Math.max(radius, pivot.position.distanceTo(center) + span);
  }
  mesh.geometry.boundingSphere = new THREE.Sphere(center, radius);
  // The outgoing blades need independent transforms while their buds open.
  // Both layers use the same atlas, tissue lighting and petiole chart.
  const flight=leafLayer(ctx,parts,map);
  const fading=new THREE.Mesh(merged,flight.material);
  fading.name='Departing maple leaves';
  fading.frustumCulled=false;
  fading.visible=false;
  fading.material.transparent=true;
  fading.material.forceSinglePass=true;
  fading.material.depthWrite=false;
  // The film uses alpha as a pigment tag (0.14 for maple). Blend that
  // tag at the same coverage as RGB so a red leaf cannot flash pink.
  fading.material.blending=THREE.CustomBlending;
  fading.material.blendSrc=THREE.SrcAlphaFactor;
  fading.material.blendDst=THREE.OneMinusSrcAlphaFactor;
  fading.material.blendSrcAlpha=THREE.ConstantAlphaFactor;
  fading.material.blendDstAlpha=THREE.OneMinusSrcAlphaFactor;
  fading.material.blendAlpha=.14;
  return {canopy:mesh,poses,folds,fading,flightPoses:flight.poses};
}

export function makeMaple(ctx) {
  const { random, noise } = ctx;
  const tree = new THREE.Group(), batch = new GeometryBatch(), stalks = new GeometryBatch();
  const petioles = [];
  function budAt(base, direction, size) {
    const side=tangentFrame(direction)[0], scar=tint('#b58963'), red=tint('#793d2b'), gold=tint('#ab7850');
    // A small cork scar plugs the cut. A tapered, overlapping pair of bud
    // scales sits just alongside it, with the point facing up the shoot.
    tube(stalks,[base.clone().addScaledVector(direction,-size*0.18),base,base.clone().addScaledVector(direction,size*0.05)],
      f=>size*(0.46-0.42*f**4),()=>scar,7);
    const axis=direction.clone().multiplyScalar(0.85).add(v3(0,0.36,0)).addScaledVector(side,0.22).normalize();
    const foot=base.clone().addScaledVector(side,size*0.48).addScaledVector(direction,-size*0.55);
    const opposite=base.clone().addScaledVector(side,-size*0.59).addScaledVector(direction,-size*0.67);
    const flank=direction.clone().multiplyScalar(0.88).addScaledVector(side,-0.47).normalize();
    tube(stalks,[0,0.34,0.70,1].map(f=>opposite.clone().addScaledVector(flank,1.80*size*f)),
      f=>size*(0.04+0.46*Math.sin(Math.PI*(0.18+0.82*f))),()=>red,6);
    for(const [length,width,slip] of [[2.7,0.72,0],[1.54,0.51,-0.30]]) {
      const path=[0,0.24,0.50,0.76,1].map(f=>foot.clone().addScaledVector(axis,size*f*length).addScaledVector(side,size*slip));
      tube(stalks,path,f=>size*width*(0.12+0.88*Math.sin(Math.PI*(0.13+0.87*f))**0.79),
        (f,a)=>red.clone().lerp(gold,0.21+0.29*f+0.15*Math.cos(a)),7);
    }
  }
  function branch(coords, widths, woody = false, leafID = -1, split = 0.65) {
    const path = new THREE.CatmullRomCurve3(coords.map(maplePoint));
    // Keep the basal twig's original sampling and pigment seed sequence.
    const steps = leafID===5 ? 24 : Math.max(8, Math.ceil(path.getLength() * (woody ? 62 : 37)));
    const points = path.getPoints(steps);
    const seed = random() * 40;
    const radiusAt = f => {
      const t = f * (widths.length - 1), i = Math.min(Math.floor(t), widths.length - 2);
      return lerp(widths[i], widths[i + 1], t - i) / 313.5;
    };
    const dark = tint(woody ? '#493321' : '#803c24'), light = tint(woody ? '#aa8b63' : '#c5804d');
    tube(woody ? batch : stalks, points, radiusAt, (f, a) => {
      const grain = noise.noise(Math.cos(a) * 3 + Math.sin(a) * 2 + seed, f * (woody ? 15 : 4));
      return dark.clone().lerp(light, clamp(0.32 + grain * 0.35 + 0.20 * random()));
    }, woody ? 17 : 9, (f, a) => 0.99 + 0.054 * Math.sin(5 * a + f * 14) + 0.031 * Math.sin(9 * a + f * 7));
    if (!woody) {
      if (leafID >= 0) {
        const cut=Math.round(steps*split), rings=steps-cut+1;
        const firstVertex=stalks.count-rings*9, firstIndex=stalks.indexCount-(rings-1)*54;
        const distal=new GeometryBatch();
        for(let i=firstVertex;i<stalks.count;i++) {
          const p=v3().fromArray(stalks.positions,3*i), normal=v3().fromArray(stalks.normals,4*i).divideScalar(127);
          distal.vertex(p,normal,tint('#976044'));
        }
        for(let i=firstIndex;i<stalks.indexCount;i+=3) distal.triangle(...stalks.indices.slice(i,i+3).map(v=>v-firstVertex));
        stalks.count=firstVertex+9; stalks.indexCount=firstIndex;
        petioles[leafID]={mesh:distal.mesh(),base:points[cut]};
        budAt(points[cut],points[cut+1].clone().sub(points[cut]).normalize(),radiusAt(cut/steps)*1.8);
      }
      return;
    }
    for (let j = 0; j < Math.round(path.getLength() * 80); j++) {
      const start = 0.92 * random(), length = 0.012 + random() * 0.105, a = random() * TAU;
      const strip = [];
      for (let k = 0; k < 5; k++) {
        const t = start + (1 - start) * length * k / 4;
        const [u, v] = tangentFrame(path.getTangent(t));
        const r = radiusAt(t) * 1.015;
        strip.push(path.getPoint(t).addScaledVector(u, r * Math.cos(a + t)).addScaledVector(v, r * Math.sin(a + t)));
      }
      const hue = dark.clone().lerp(light, random());
      tube(batch, strip, f => (0.0005 + 0.0008 * Math.sin(f * Math.PI)), () => hue, 3);
    }
    if (widths[0] < 10) return;
    for (let j = 0; j < 105; j++) {
      const start = 0.90 * random(), length = 0.011 + random() ** 1.4 * 0.087;
      const a = random() * TAU, hue = tint('#795631').lerp(tint('#bc9d71'), random());
      const width = 0.0011 + 0.0037 * random();
      let previous;
      for (let k = 0; k <= 5; k++) {
        const f = k / 5, t = start + f * length, tangent = path.getTangent(t);
        const [u,v] = tangentFrame(tangent);
        const theta = a + 0.10 * Math.sin(t * 8 + a);
        const face = u.multiplyScalar(Math.cos(theta)).addScaledVector(v, Math.sin(theta));
        const side = tangent.clone().cross(face);
        const p = path.getPoint(t).addScaledVector(face, radiusAt(t) * (1.03 + 0.028 * f));
        const w = width * (0.07 + Math.sin(Math.PI * f) * (0.75 + 0.25 * random()));
        const left = batch.vertex(p.clone().addScaledVector(side, -w), face, hue);
        const right = batch.vertex(p.clone().addScaledVector(side, w), face, hue);
        if (previous !== undefined) batch.quad(previous, previous + 1, left, right);
        previous = left;
      }
    }
  }
  branch([[612,589,0.01],[605,541,0.022],[601,516,0.012],[594,503,0.004],[574,435,-0.045],[578,421,-0.030],[584,403,-0.018],[590,385,0],[612,369,0.019],[643,335,0.052],[668,307,0.09],[677,287,0.116],[695,273,0.117]],
    [16,13,10,9.4,10.2,9.0,6.8,9.1,6.4,5.8,5.5,6.3,1.3], true);
  branch([[578,427,-0.035],[574,411,-0.135],[568,392,-0.29],[559,375,-0.45],[551,358,-0.51]],
    [6.6,5.1,4.0,3.4,2.4], true);
  branch([[564,385,-0.36],[558,392,-0.45],[548,397,-0.54],[530,392,-0.67]], [2.6,2.1,1.7,1.2],false,4,0.67);
  branch([[551,358,-0.51],[551,330,-0.60],[537,306,-0.69],[518,293,-0.78],[498,280,-0.90]],
    [3.2,2.6,2.2,1.9,1.6],false,2,0.74);
  branch([[672,302,0.09],[672,275,0.17],[664,246,0.33],[656,225,0.47]], [3.3,2.7,2.1,1.5],false,1,0.76);
  branch([[674,294,0.1],[713,276,0.13],[760,253,0.12],[794,227,0.075],[815,210,0.04]], [4.1,3.2,2.6,2.1,1.4],false,0,0.73);
  branch([[666,311,0.085],[695,322,0.15],[718,335,0.24],[737,345,0.33]], [3,2.2,1.8,1.4],false,3,0.60);
  branch([[594,579,0.12],[565,592,0.16],[524,563,0.32],[480,549,0.52],[445,551,0.62],[424,555,0.68]], [4.8,3.7,3.1,2.5,2.0,1.5],false,5,0.82);
  for (const [a, b, r] of [
    [[582,405,-0.02],[586,365,-0.025],4.9],[[673,301,0.085],[680,276,0.015],3.8],
    [[578,441,-0.06],[563,414,-0.16],3.4],[[606,516,0.02],[615,491,0.041],2.9],
  ]) branch([a,b], [r,0.3], true);
  for (const [base, middle, end, r] of [
    [[582,396,0.022],[587,380,0.042],[584,366,0.046],7.2],
    [[579,440,0.002],[570,426,0.032],[565,416,0.048],4.9],
    [[667,302,0.097],[679,290,0.132],[690,278,0.141],6.6],
    [[600,525,0.031],[604,511,0.050],[613,502,0.066],4.6],
  ]) {
    branch([base,middle,end], [r,r * 0.65,r * 0.36], true);
    const tip = maplePoint(end), direction = tip.clone().sub(maplePoint(middle)).normalize();
    const ring = [0,0.30,0.75,1].map(f => tip.clone().addScaledVector(direction, f * 0.004));
    tube(stalks, ring, f => r * 0.38 * (1.02 - f ** 4) / 313.5,
      f => tint(f > 0.7 ? '#bd9c6f' : '#866144'), 10);
  }
  for (const bud of lateralBuds) {
    const start = maplePoint(bud.from), end = maplePoint(bud.root);
    const mid = start.clone().lerp(end,0.53); mid.y += 0.014;
    const path = new THREE.QuadraticBezierCurve3(start,mid,end).getPoints(5);
    const brown = tint('#904c32');
    const distal=new GeometryBatch();
    tube(distal,path,f=>lerp(0.006,0.003,f),()=>brown,6);
    petioles.push({mesh:distal.mesh(),base:start});
    budAt(start,mid.clone().sub(start).normalize(),0.010);
  }
  const material = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.91, side: THREE.DoubleSide });
  const bark = ctx.grainAt(6.5, 1.8).r.sub(0.5).mul(3.1);
  material.colorNode = bark.mul(0.62).add(0.96).max(0.29);
  material.normalNode = relief(bark.mul(0.0014));
  tree.add(batch.mesh(material), stalks.mesh(new THREE.MeshStandardNodeMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.58 })));
  const parts = leaves.map((s, i) => makeLeaf(s, ctx, 0.87 + i * 1.21));
  const layers = makeCanopy(ctx,parts,petioles), blades = parts.map(p=>p.pivot);
  tree.add(layers.canopy,...blades,layers.fading);
  return { tree, blades, parts, ...layers };
}
