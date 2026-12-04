import * as THREE from 'three/webgpu';
import { attribute, diffuseColor, normalView, normalViewGeometry, positionViewDirection, vec3 } from 'three/tsl';
import { GeometryBatch, TAU, clamp, leaflet, mixPoint, relief, ribbon, tangentFrame, tint, tube, v3 } from './geometry.js';

const peat = tint('#38271b');
const wetMoss = tint('#48551b');
const leafBase = tint('#2d3d10');
const fernBase = tint('#43561a');
const fernTip = tint('#929f36');
const paleBase = tint('#69743b');
const paleTip = tint('#c3bc80');

class ShootLighting extends THREE.PhongLightingModel {
  constructor() { super(false); }

  direct(input, builder) {
    // mrdoob, Moss 05/materials.js:30–41 (MIT). Split each shoot's
    // intercepted sunlight according to its exposure above the cushion.
    const fraction = attribute('fiberLight','float').pow(2).mul(0.38);
    super.direct({ ...input, lightColor: input.lightColor.mul(fraction.oneMinus()) }, builder);
    const back = normalView.dot(input.lightDirection).negate().max(0);
    const transmission = diffuseColor.rgb.max(0.012).pow(0.65);
    input.reflectedLight.directDiffuse.addAssign(input.lightColor.mul(transmission)
      .mul(fraction).mul(back).mul(1 / Math.PI));
  }
}

class ShootMaterial extends THREE.MeshLambertNodeMaterial {
  setupLightingModel() { return new ShootLighting(); }
}

// Average the actual fine shoots onto the surfaces beneath them. Equal-area
// spherical bins hold linear colour times blade area, so a dense golden patch
// stays golden even when the individual tips are too small to draw.
function undercoat(fine, meshes) {
  const cols = 48, rows = 32;
  const cells = new Float32Array(cols * rows * 4);
  const cellAt = (x, y, z) => {
    const col = Math.floor((Math.atan2(z, x) / TAU + 1) * cols) % cols;
    const row = Math.min(rows - 1, Math.floor((y / Math.hypot(x, y, z) + 1) * 0.5 * rows));
    return 4 * (row * cols + col);
  };
  const p = fine.positions, c = fine.colors;
  for (let i = 0; i < fine.count; i += 4) {
    const root = i * 3, left = root + 3, right = root + 6, tip = root + 9;
    const span = Math.hypot(p[right]-p[left], p[right+1]-p[left+1], p[right+2]-p[left+2]);
    const reach = Math.hypot(p[tip]-p[root], p[tip+1]-p[root+1], p[tip+2]-p[root+2]);
    const area = 0.5 * span * reach;
    const cell = cellAt(p[left], p[left+1], p[left+2]);
    for (let k = 0; k < 3; k++) {
      cells[cell+k] += area * (0.68 * c[4*(i+1)+k] + 0.32 * c[4*(i+3)+k]) / 65535;
    }
    cells[cell+3] += area;
  }
  return meshes.map(({geometry}) => {
    const p = geometry.getAttribute('position'), original = geometry.getAttribute('color');
    const coarse = original.clone(), colour = v3(), deposit = v3();
    for (let i = 0; i < p.count; i++) {
      const cell = cellAt(p.getX(i), p.getY(i), p.getZ(i)), area = cells[cell+3];
      if (!area) continue;
      deposit.fromArray(cells, cell).multiplyScalar(1 / area);
      const coverage = Math.min(0.32, 0.75 * area * cols * rows / (4 * Math.PI));
      colour.fromBufferAttribute(original, i).lerp(deposit, coverage);
      coarse.setXYZ(i, colour.x, colour.y, colour.z);
    }
    return { attribute: original, detailed: original.array.slice(), coarse: coarse.array };
  });
}

export function makeMossBall({ random, noise, grainAt, set, renderer }) {
  // The same immutable shoot draws form the beauty and sun passes. Their
  // vertex buffers stay live for the small wetted neighbourhood updates.
  const ball = Number(set.dew??1)>0 && renderer.backend.isWebGPUBackend ? new THREE.BundleGroup() : new THREE.Group();
  ball.position.y = -0.736;
  const sample = (n, f, k = 0) => noise.noise3d(n.x * f + k, n.y * f + 7, n.z * f - 2);
  const direction = () => {
    const y = random() * 2 - 1, a = random() * TAU, s = Math.sqrt(1 - y * y);
    return v3(s * Math.cos(a), y, s * Math.sin(a));
  };
  function cover(n) {
    const creaseX = n.x + 0.45 - 0.075 * Math.sin(n.y * 6.8);
    const crease = Math.exp(-creaseX * creaseX / 0.011 - (n.y - 0.05) ** 2 / 0.17 - (n.z - 0.87) ** 2 / 0.09);
    return clamp(0.51 + 0.69 * sample(n, 3.65) + 0.32 * sample(n, 9.4, 12) + 0.12 * sample(n, 19, 31) - crease * 0.62);
  }
  // Moist hollows support compact green turf. The tawny stalks extend from
  // separate, drier hummocks so the two colours read in patches at a distance.
  function dry(n) {
    return clamp(0.51 + 0.84 * sample(n, 2.7, 43) + 0.20 * sample(n, 7.1, 72));
  }
  function radius(n, moss = cover(n)) {
    return 0.914 + 0.030 * sample(n, 1.7, 23) + 0.023 * sample(n, 5.4, 4)
      + 0.016 * sample(n, 13, 6) + 0.008 * sample(n, 39, 9) + 0.081 * moss ** 1.65;
  }
  function skin(n, offset = 0, m = cover(n)) {
    const p = n.clone().multiplyScalar(radius(n,m) + offset);
    p.x *= 1.012;
    p.y *= 0.99;
    return p;
  }
  const earth = new THREE.SphereGeometry(1, 120, 76);
  const points = earth.getAttribute('position');
  const colors = new Float32Array(points.count * 3);
  for (let i = 0; i < points.count; i++) {
    const n = v3().fromBufferAttribute(points, i).normalize();
    const m = cover(n), p = skin(n,0,m);
    points.setXYZ(i, p.x, p.y, p.z);
    const grain = sample(n, 61) * 0.34 + sample(n, 24, 5) * 0.19;
    peat.clone().lerp(wetMoss, m).multiplyScalar(0.60 + grain + m * 0.46).toArray(colors, i * 3);
  }
  earth.computeVertexNormals();
  earth.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const ground = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 1 });
  const grit = grainAt(3.6).r.sub(0.5).mul(3.1);
  ground.colorNode = grit.mul(0.56).add(0.80).max(0.28);
  ground.normalNode = relief(grit.mul(0.0021));
  const solid = (mesh, name) => {
    mesh.name = name;
    mesh.castShadow = true;
    ball.add(mesh);
  };
  const soil = new THREE.Mesh(earth, ground);
  solid(soil, 'Peat');

  const green = new ShootMaterial({ vertexColors: true, side: THREE.DoubleSide });
  green.userData.thinShoot = true;
  green.normalNode = normalViewGeometry;
  const napVariation = grainAt(3.9).r.sub(0.5).mul(0.93).add(0.96);
  green.colorNode = vec3(1.02, 1.02, 0.81).mul(napVariation);

  // A mat of tiny curved leaves. Each hummock shares a colour and a grain
  // direction, with a few shoots growing across the exposed peat in between.
  const blades = new GeometryBatch(), fineBlades = new GeometryBatch(), streamers = new GeometryBatch();
  for (let i = 0; i < 16800; i++) {
    const n = direction(), m = cover(n);
    if (random() > 0.029 + 0.99 * clamp((m - 0.19) / 0.76) ** 2) continue;
    const p = skin(n, -0.003, m);
    const [u, v] = tangentFrame(n);
    const gold = dry(n);
    const base = leafBase.clone().lerp(tint('#79551c'), gold ** 1.8).multiplyScalar(0.38 + 0.32 * random());
    const end = tint('#738c1f').lerp(tint('#c2a44c'), gold ** 1.6).multiplyScalar(0.65 + random() * 0.65);
    const body = base.clone().lerp(end, 0.43);
    const spread = (0.034 + 0.045 * random() + m * 0.033) * (0.72 + 0.50 * gold);
    const flow = sample(n, 4, 34) * 3.5 + sample(n, 13) * 0.52;
    const turn = u.clone().multiplyScalar(Math.cos(flow)).addScaledVector(v, Math.sin(flow));
    for (let j = 0, count = 4 + Math.floor(random() * 6); j < count; j++) {
      const a = TAU * j / count + random() * 0.57;
      const outward = u.clone().multiplyScalar(Math.cos(a)).addScaledVector(v, Math.sin(a));
      const h = spread * (0.48 + random() * 0.7);
      const root = p.clone().addScaledVector(outward, random() * 0.014);
      const bend = root.clone().addScaledVector(n, h * 0.52).addScaledVector(outward, h * 0.25);
      const tip = root.clone().addScaledVector(n, h * (0.34 + 0.52 * random()))
        .addScaledVector(outward, h * 0.56).addScaledVector(turn, h * 0.44);
      const w = (0.0022 + random() * 0.0040) * (0.78 + m * 0.35);
      const facing = n.clone().addScaledVector(outward, 0.42).normalize();
      const primary = j % 2 === 0;
      const shoulder = mixPoint(bend, tip, 0.12).addScaledVector(n, h * 0.035);
      leaflet(primary ? blades : fineBlades, root, shoulder, tip, w * (primary ? 1.43 : 0.96),
        outward.cross(n).normalize(), facing, base, body, end);
      if (j === 0 && i % 9 === 0 && gold > 0.33) {
        // Dry, translucent hair points continue a real shoot. Only a few
        // project past each hummock; they receive the shoot's transmission.
        const reach = 0.034 + 0.078*gold;
        const mid = tip.clone().addScaledVector(n,reach*0.57).addScaledVector(turn,reach*0.23);
        const hair = tip.clone().addScaledVector(n,reach*0.77).addScaledVector(turn,reach*0.73);
        ribbon(streamers,[tip,mid,hair],[w*0.63,w*0.38,0.00022],outward,facing,[end,paleBase,paleTip]);
      }
    }
  }

  // Feather moss has creeping, divided fronds; the silver tufts are a
  // separate species of longer, almost translucent, hair-pointed shoots.
  const paleSpots = [
    [0.53, -0.12, 0.84], [-0.51, 0.45, 0.73], [-0.83, -0.23, 0.51],
    [0.32, 0.72, -0.61], [-0.68, -0.41, -0.6], [0.78, 0.42, -0.45],
  ].map(a => v3(...a).normalize());
  function colony(n, silver, size) {
    const [u, v] = tangentFrame(n), origin = skin(n, silver ? 0.048 : 0.018);
    const shade = 0.68 + random() * 0.38;
    const rootColor = (silver ? paleBase : fernBase).clone().multiplyScalar(shade * 0.50);
    const tipColor = (silver ? paleTip : fernTip).clone().multiplyScalar(shade * (silver ? 1.34 : 0.94));
    const midColor = rootColor.clone().lerp(tipColor, 0.49);
    const offset = random() * TAU;
    const arms = silver ? 12 + Math.floor(random() * 7) : 5 + Math.floor(random() * 5);
    for (let j = 0; j < arms; j++) {
      const a = offset + j * 2.39996 + random() * 0.35;
      const dir = u.clone().multiplyScalar(Math.cos(a)).addScaledVector(v, Math.sin(a));
      const across = dir.clone().cross(n).normalize();
      const length = size * (0.53 + random() * 0.70);
      const arch = 0.24 + 0.33 * random(), curl = (random() - 0.5) * 0.91;
      const stem = (t) => origin.clone().addScaledVector(dir, length * t)
        .addScaledVector(n, length * (Math.sin(t * Math.PI) * arch + t * (0.28 - 0.26 * t)))
        .addScaledVector(across, length * t * t * curl);
      const end = stem(1);
      const rib = silver ? 0.0038 : 0.0026;
      ribbon(streamers, [origin, stem(0.27), stem(0.63), end],
        [rib * 0.47, rib, rib * 0.69, 0.0002], across, n, [rootColor, midColor, tipColor, tipColor]);
      const pairs = Math.max(5, Math.round(length * (silver ? 67 : 69)));
      for (let k = 1; k < pairs; k++) {
        for (const sign of [-1, 1]) {
          const f = (k + 0.30 * random()) / pairs, root = stem(f);
          const bladeLength = length * (0.16 * Math.sin(Math.PI * f) ** 0.6 + 0.035) * (0.68 + random() * 0.64);
          const tip = stem(Math.min(1, f + bladeLength / length * (silver ? 1.23 : 0.91)))
            .addScaledVector(across, sign * bladeLength * (silver ? 0.68 : 0.78)).addScaledVector(n, bladeLength * (0.26 + 0.31 * Math.sin(k * 2.39)));
          const mid = mixPoint(root, tip, 0.45).addScaledVector(n, bladeLength * 0.29);
          const w = Math.min(silver ? 0.0027 : 0.0036, bladeLength * 0.21);
          const facing = n.clone().multiplyScalar(0.63).addScaledVector(across, sign * 0.90).normalize();
          const lift = facing.clone().addScaledVector(dir, 0.70 * Math.cos(f * Math.PI)).normalize();
          const primary = silver || (k + (sign > 0 ? 1 : 0)) % 2 === 0;
          leaflet(primary ? blades : fineBlades, root, mid, tip, w * (primary ? 1.32 : 0.99),
            facing.cross(tip.clone().sub(root)).normalize(), lift, midColor, midColor, tipColor);
        }
      }
    }
  }
  for (let i = 0; i < 1650; i++) {
    const n = direction(), m = cover(n);
    if (random() < clamp((m - 0.27) / 0.69) ** 2 * 0.74) colony(n, false, 0.052 + 0.104 * random());
  }
  for (const spot of paleSpots) {
    const [u, v] = tangentFrame(spot);
    for (let i = 0; i < 3; i++) {
      const n = spot.clone().addScaledVector(u, (random() - 0.5) * 0.19).addScaledVector(v, (random() - 0.5) * 0.15).normalize();
      colony(n, true, i === 0 ? 0.232 : 0.093 + random() * 0.074);
    }
  }

  // Slender pleurocarp shoots sprawl over the peat in groups. Their long
  // recurved leaves break up the shorter, upright cushion moss beneath.
  function foldedBlade(points, widths, side, facing, colors, target = streamers) {
    const slim = Math.max(...widths) < 0.005;
    if (slim) {
      if (points.length === 3) {
        leaflet(target,points[0],points[1],points[2],widths[1]*1.15,side,facing,colors[0],colors[1],colors[2]);
      } else {
        const mid = Math.floor(points.length/2);
        const rows = [0,1,mid,points.length-1];
        ribbon(target,rows.map(i=>points[i]),rows.map(i=>widths[i]*1.09),side,facing,rows.map(i=>colors[i]));
      }
      return;
    }
    let previous;
    for (let i = 0; i < points.length; i++) {
      const ridge = points[i].clone().addScaledVector(facing, widths[i] * 0.40);
      const row = [
        target.vertex(points[i].clone().addScaledVector(side, -widths[i]), facing.clone().addScaledVector(side, -0.66).normalize(), colors[i]),
        target.vertex(ridge, facing, colors[i]),
        target.vertex(points[i].clone().addScaledVector(side, widths[i]), facing.clone().addScaledVector(side, 0.66).normalize(), colors[i]),
      ];
      if (previous) {
        target.quad(previous[0], previous[1], row[0], row[1]);
        target.quad(previous[1], previous[2], row[1], row[2]);
      }
      previous = row;
    }
  }
  for (let i = 0; i < 720; i++) {
    const n = direction(), m = cover(n);
    if (random() > 0.41 + m * 0.48) continue;
    const p = skin(n, 0.033 + random() * 0.029), [u, v] = tangentFrame(n);
    const flow = sample(n, 3.8, 35) * 2.4 + sample(n, 11, 8) * 0.65;
    const crown = i % 5 === 0;
    const span = (crown ? 0.045 : 0.080) + random() ** 1.4 * (crown ? 0.084 : 0.18);
    const bronze = dry(n);
    const base = tint('#344517').lerp(tint('#735427'), bronze).multiplyScalar(0.69);
    const middle = tint('#6e862f').lerp(tint('#ae9143'), bronze);
    const tip = tint('#a2ad56').lerp(tint('#cbb56b'), bronze);
    const count = crown ? 13 : 4 + Math.floor(random() * 6);
    for (let j = 0; j < count; j++) {
      const a = crown ? j * 2.39996 + flow : flow + (random() - 0.5) * 1.85;
      const outward = u.clone().multiplyScalar(Math.cos(a)).addScaledVector(v, Math.sin(a));
      const across = n.clone().cross(outward).normalize();
      const len = span * (0.55 + random() * 0.63), curl = (random() - 0.5) * 0.48;
      const lift = len * (crown ? 0.56 : 0.43) * (0.5 + random() * 0.8);
      const start = p.clone().addScaledVector(across, (random() - 0.5) * (crown ? 0.006 : 0.039));
      const widths = [], path = [];
      const width = crown ? 0.004 + random() * 0.0048 : 0.002 + random() * 0.0028;
      const droop = crown ? 0.08 : 0.21 + random() * 0.24;
      for (const f of [0, 0.19, 0.4, 0.62, 0.82, 1]) {
        path.push(start.clone().addScaledVector(outward, len * f).addScaledVector(n, lift * Math.sin(f * 2.55))
          .addScaledVector(across, len * curl * f * f).addScaledVector(v3(0, -1, 0), len * droop * f ** 2.2));
        widths.push(width * (0.12 + Math.sin(f ** 0.70 * Math.PI) ** 0.83) * (1 - 0.18 * f));
      }
      const facing = n.clone().addScaledVector(outward, 0.43).normalize();
      foldedBlade(path, widths, across, facing, [base, base.clone().lerp(middle, 0.58), middle, middle.clone().lerp(tip, 0.4), tip, tip]);
    }
  }
  // A few older haircap colonies trail across the roots. The leaves arch in
  // the same direction at the centre, then separate into fine downward tips.
  for (const [x,y,z,size] of [[-0.57,0.29,0.78,1],[-0.74,0.54,0.39,0.83],
    [-0.27,0.67,0.69,0.65],[-0.86,-0.08,0.48,0.72],[0.57,0.54,-0.62,0.88]]) {
    const pole = v3(x,y,z).normalize(), [u,v] = tangentFrame(pole);
    for (const [du,dv,s] of [[0,0,1],[0.047,0.013,0.68],[-0.024,0.034,0.48]]) {
      const n = pole.clone().addScaledVector(u,du).addScaledVector(v,dv).normalize();
      const p = skin(n, 0.066), spread = size * s;
      for (let j = 0; j < 27; j++) {
        const a = j * 2.39996 + random() * 0.28, f = (j + 0.5) / 27;
        const outward = u.clone().multiplyScalar(Math.cos(a)).addScaledVector(v,Math.sin(a));
        const across = n.clone().cross(outward).normalize();
        const reach = (0.065 + 0.16 * f) * spread, rise = (0.067 + 0.09 * (1 - f)) * spread;
        const twist = (random() - 0.5) * reach * 0.55;
        const path = [0,0.17,0.34,0.52,0.70,0.86,1].map(t => p.clone()
          .addScaledVector(outward, reach * t).addScaledVector(n, rise * Math.sin(2.45 * t))
          .addScaledVector(across,twist * t ** 1.8).addScaledVector(v3(0,-1,0), reach * 0.69 * t * t));
        const w = (0.0032 + random() * 0.0036) * spread, hue = random();
        const shoulder = tint('#687b2b').lerp(tint('#a19a47'),hue);
        const light = tint('#bdc478').lerp(tint('#c9b869'),hue);
        foldedBlade(path, [0.26*w,w,0.94*w,0.77*w,0.49*w,0.22*w,0.00018], across,
          n.clone().addScaledVector(outward,0.47).normalize(),
          [tint('#494d1d'),shoulder,shoulder,shoulder.clone().lerp(light,0.55),light,light,light]);
      }
    }
  }
  solid(streamers.mesh(green),'Arching moss');

  // Compact cushions are pearled with very small shoots, unlike the open
  // feather moss. The dark rim of an individual cushion disappears into peat.
  const pillows = new GeometryBatch();
  const cushionDark = tint('#29360d'), cushionGold = tint('#9fa82d');
  for (let i = 0; i < 770; i++) {
    const n = direction(), m = cover(n);
    if (random() > clamp((m - 0.22) / 0.64) * 0.75) continue;
    const [u, v] = tangentFrame(n), size = 0.042 + random() * 0.097;
    const height = size * (0.41 + 0.46 * random()), elongation = 0.65 + 0.44 * random();
    const variation = random() * 9, ringCount = 6, segments = 18;
    const tone = tint('#4b6c10').lerp(tint('#917e27'), dry(n) ** 1.9);
    function surface(rad, a) {
      const edge = 0.94 + 0.17 * Math.sin(3 * a + variation) + 0.087 * Math.cos(5 * a + variation);
      const outward = u.clone().multiplyScalar(Math.cos(a)).addScaledVector(v, Math.sin(a) * elongation);
      const q = n.clone().addScaledVector(outward, rad * size * edge * 1.22).normalize();
      const dome = Math.max(0, 1 - rad * rad) ** 0.69;
      const p = skin(q, -0.005 + height * dome + sample(q, 127, 4) * 0.004);
      const normal = n.clone().addScaledVector(outward, rad * 1.2).normalize();
      return { p, normal, dome };
    }
    let lastRow;
    for (let j = 0; j <= ringCount; j++) {
      const r = j / ringCount, row = [];
      for (let k = 0; k < segments; k++) {
        const light = 0.65 + random() * 0.39;
        if (k % 2 || j === 1 || j === 3) continue;
        const { p, normal, dome } = surface(r, k * TAU / segments);
        const c = cushionDark.clone().lerp(tone, 0.23 + 0.59 * dome).multiplyScalar(light);
        row.push(pillows.vertex(p, normal, c));
      }
      if (!row.length) continue;
      if (lastRow) for (let k = 0; k < row.length; k++) {
        const next = (k + 1) % row.length;
        pillows.quad(lastRow[k], row[k], lastRow[next], row[next]);
      }
      lastRow = row;
    }
    for (let j = 0; j < 10 + size * size * 2300; j++) {
      const { p, normal } = surface(Math.sqrt(random()) * 0.95, TAU * random());
      const reach = 0.010 + random() * 0.023;
      const origin = p.clone().addScaledVector(normal, -0.003);
      const apex = tone.clone().lerp(cushionGold, 0.07 + random() * 0.57);
      for (let k = 0; k < 5; k++) {
        const a = j + k * 2.4, d = u.clone().multiplyScalar(Math.cos(a)).addScaledVector(v, Math.sin(a));
        const flank = normal.clone().cross(d).normalize(), w = 0.0017 + random() * 0.0023;
        const mid = origin.clone().addScaledVector(normal, reach * 0.40).addScaledVector(d, reach * 0.21);
        const end = origin.clone().addScaledVector(normal, reach * 0.71).addScaledVector(d, reach * 0.70);
        const primary = k % 2 === 0;
        leaflet(primary ? blades : fineBlades, origin, mid, end, w*(primary ? 1.49 : 1.0),
          flank, normal.clone().addScaledVector(d,0.64).normalize(), cushionDark,tone,apex);
      }
    }
  }
  const cushionMat = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.94, side: THREE.DoubleSide });
  const cushionGrain = grainAt(4.8);
  const nap = cushionGrain.g.mul(1.25).add(cushionGrain.r.sub(0.5).mul(1.75));
  cushionMat.colorNode = nap.mul(0.91).add(0.32).max(0.17);
  cushionMat.normalNode = relief(nap.mul(0.0019));
  const cushions = pillows.mesh(cushionMat);
  solid(cushions, 'Moss cushions');
  const turf = blades.mesh(green);
  turf.name = 'Cushion shoots';
  ball.add(turf);
  const fine = fineBlades.mesh(green);
  fine.name = 'Fine moss tips';
  ball.add(fine);

  const silver = new GeometryBatch();
  for (const pole of [v3(0.55,-0.15,0.83), v3(-0.64,0.41,0.66), v3(0.31,0.56,-0.77)]) {
    const n = pole.normalize(), [u,v] = tangentFrame(n);
    for (const [x,y,size] of [[0,0,1],[-0.075,0.061,0.64],[0.067,0.039,0.78],[0.028,-0.079,0.68]]) {
      const q = n.clone().addScaledVector(u,x).addScaledVector(v,y).normalize();
      const p = skin(q, 0.110 + 0.017 * random());
      const length = size * (0.145 + 0.052 * random());
      for (let j = 0; j < 9; j++) {
        const f = (j + 0.5) / 9, a = j * 2.39996 + random() * 0.32;
        const dir = u.clone().multiplyScalar(Math.cos(a)).addScaledVector(v, Math.sin(a));
        const side = q.clone().cross(dir).normalize();
        const reach = length * (0.38 + 0.80 * f), arch = length * (0.87 - 0.56 * f);
        const twist = (random() - 0.5) * length * 0.36;
        const stem = t => p.clone().addScaledVector(dir, reach * t ** 1.18)
          .addScaledVector(q, arch * Math.sin(t * 2.07)).addScaledVector(side, twist * t * t);
        const path = [0,0.21,0.44,0.66,0.82,1].map(stem);
        const width = (0.0021 + 0.0017 * random()) * size;
        const face = q.clone().multiplyScalar(0.59).addScaledVector(dir, -0.80).normalize();
        const body = tint('#909542').multiplyScalar(0.64 + 0.42 * random());
        const tip = tint('#d9d087').multiplyScalar(0.83 + 0.27 * random());
        foldedBlade(path, [width * 0.5,width,width * 0.85,width * 0.58,width * 0.30,0.00024], side, face,
          [tint('#8c843b'),body,body,tip,tip,tip], silver);
        const pairs = Math.round(5 + 3 * size);
        for (let k = 1; k < pairs; k++) for (const sign of [-1,1]) {
          const t = (k + random() * 0.52) / pairs;
          const base = stem(t), span = length * (0.11 + 0.22 * Math.sin(Math.PI * t)) * (0.76 + 0.36 * random());
          const yaw = dir.clone().multiplyScalar(0.87).addScaledVector(side, sign * 0.67).normalize();
          const flank = q.clone().cross(yaw).normalize();
          const mid = base.clone().addScaledVector(yaw, span * 0.52).addScaledVector(q, span * 0.48);
          const end = base.clone().addScaledVector(yaw, span).addScaledVector(q, span * 0.56).addScaledVector(dir, span * 0.21);
          const w = (0.0017 + random() * 0.0024) * (0.65 + 0.35 * size);
          const face = q.clone().addScaledVector(flank, sign * 0.63).normalize();
          foldedBlade([base,mid,end], [w * 0.52,w,0.00018], flank, face, [body,body.clone().lerp(tip,0.48),tip], silver);
        }
      }
    }
  }
  const haircaps = new THREE.MeshStandardNodeMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.57 });
  haircaps.normalNode = normalViewGeometry;
  ball.add(silver.mesh(haircaps));

  const roots = new GeometryBatch();
  const wood = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.70, side: THREE.DoubleSide });
  const bark = grainAt(6.2, 3.6).r.sub(0.5).mul(2.75);
  wood.colorNode = bark.mul(0.72).add(0.96);
  wood.normalNode = relief(bark.mul(0.0015));
  const dark = tint('#463322'), light = tint('#8b6944');
  // Irregular lengths of binding and fine rootlets, alternately buried and
  // exposed. A shallow radius filter lets the low points cross small hollows.
  for (let i = 0; i < 185; i++) {
    const major = i < 13, polar = random() * TAU, tilt = random() * TAU;
    const start = direction(), [u, v] = tangentFrame(start);
    const along = u.clone().multiplyScalar(Math.cos(polar)).addScaledVector(v, Math.sin(polar));
    const side = start.clone().cross(along);
    const angle = major ? 2.5 + 1.9 * random() : 0.12 + random() * 0.84;
    const fullCount = Math.ceil(angle * 36), count = Math.ceil(fullCount * (major ? 0.74 : 0.47));
    const sides = major ? 5 : 3, path = [];
    const thick = major ? 0.006 + random() * 0.009 : 0.0014 + 0.0027 * random();
    const rootHue = dark.clone().lerp(light, random() * 0.75);
    for (let k = 0; k <= count; k++) {
      const a = k * angle / count;
      const n = start.clone().multiplyScalar(Math.cos(a)).addScaledVector(along, Math.sin(a))
        .addScaledVector(side, 0.103 * Math.sin(a * 4.3 + tilt) + 0.023 * Math.sin(a * 12 + polar)).normalize();
      const p = skin(n, 0.013 + 0.019 * Math.sin(a * 6 + tilt) - 0.011 * cover(n));
      path.push(p);
    }
    tube(roots, path, f => thick * (0.24 + 0.76 * Math.sin(Math.PI * f) ** 0.38),
      (f, a) => rootHue.clone().multiplyScalar(0.76 + 0.23 * Math.sin(a * 3 + f * 39) + 0.11 * random()), sides);
    const skipped = (fullCount + 1) * (major ? 6 : 4) - (count + 1) * sides;
    for (let k = 0; k < skipped; k++) random();
  }
  // Wider woody roots cross two exposed hollows in the opening elevation.
  // They dive beneath the moss again and emerge in a different place.
  const bindings = [
    [[-0.16,0.68],[-0.30,0.48],[-0.44,0.29],[-0.49,0.08],[-0.48,-0.16],[-0.35,-0.36],[-0.23,-0.45]],
    [[-0.64,-0.33],[-0.58,-0.53],[-0.48,-0.72],[-0.25,-0.82],[-0.03,-0.86],[0.23,-0.83],[0.47,-0.73],[0.65,-0.57]],
    [[-0.81,-0.20],[-0.62,-0.27],[-0.46,-0.24],[-0.28,-0.17],[-0.09,-0.14],[0.12,-0.04],[0.30,0.09]],
    [[-0.21,0.91],[-0.18,0.76],[-0.10,0.60],[0.05,0.49],[0.14,0.34],[0.19,0.13]],
  ];
  for (let i = 0; i < 8; i++) {
    const az = i < 4 ? 0 : (i - 3) * 1.34, around = v3(0, 1, 0);
    const nodes = bindings[i % 4].map(([x,y]) => v3(x, y, Math.sqrt(1 - x*x - y*y)).applyAxisAngle(around, az));
    const guide = new THREE.CatmullRomCurve3(nodes);
    const path = guide.getPoints(65).map((p, j) => {
      const n = p.normalize(), f = j / 65;
      return skin(n, 0.026 + (i % 4 === 0 ? 0.081 : 0.052) * Math.sin(Math.PI * f) - 0.028 * Math.cos(f * 8.8 + i));
    });
    const color = tint(i % 2 ? '#79502c' : '#a5804f');
    const ridge = (f,a) => 1 + 0.10 * Math.cos(a * 3 + f * 10) + 0.052 * Math.sin(a * 5 - f * 16);
    const thickness = i % 4 === 0 ? 0.022 : 0.014;
    tube(roots, path, f => (0.004 + thickness * Math.sin(Math.PI * f) ** 0.66) * (0.9 + 0.12 * Math.sin(22 * f + i)),
      (f,a) => color.clone().multiplyScalar(0.73 + 0.28 * Math.cos(a * 3 + f * 10)), 9, ridge);
    if (i % 4 !== 0) continue;
    for (const [start, side, span] of [[0.24,-1,0.22],[0.42,1,0.33],[0.66,-1,0.21]]) {
      const twig = [];
      for (let k = 0; k <= 17; k++) {
        const f = k / 17, n = guide.getPoint(start + span * f).normalize();
        const across = n.clone().cross(guide.getTangent(start + span * f)).normalize();
        n.addScaledVector(across, side * (0.13 * f + 0.035 * Math.sin(f * 6.9))).normalize();
        twig.push(skin(n, 0.062 * (1 - f) + 0.009 + 0.014 * Math.sin(f * 4.7)));
      }
      tube(roots, twig, f => 0.0078 * (1 - 0.96 * f), () => color, 5, ridge);
    }
  }
  solid(roots.mesh(wood),'Roots');

  const fruit = new GeometryBatch();
  const seta = tint('#c5aa41'), capsule = tint('#c0b74c'), foot = tint('#87712b');
  for (let i = 0; i < 520; i++) {
    const n = direction();
    if (i > 475) { n.y = 2.6 + random() * 1.1; n.normalize(); }
    if (random() > 0.11 + 0.70 * Math.max(0, n.y) + cover(n) * 0.11) continue;
    const [u, v] = tangentFrame(n), a = random() * TAU;
    const lean = u.multiplyScalar(Math.cos(a)).addScaledVector(v, Math.sin(a));
    const length = 0.075 + random() ** 1.4 * 0.161;
    const p = skin(n, 0.016), out = n.clone().addScaledVector(v3(0, 1, 0), 0.33).normalize();
    const neck = p.clone().addScaledVector(out, length * 1.09).addScaledVector(lean, length * 0.15);
    const end = p.clone().addScaledVector(out, length * (0.78 + random() * 0.23)).addScaledVector(lean, length * 0.53);
    const w = 0.0014 + random() * 0.0009;
    const control = p.clone().addScaledVector(out, length * 0.42).addScaledVector(lean, -length * 0.10);
    const arch = new THREE.CubicBezierCurve3(p, control, neck, end).getPoints(5);
    tube(fruit, arch, () => w, f => foot.clone().lerp(seta, f), 3);
    const axis = end.clone().sub(neck).normalize();
    const h = 0.016 + random() * 0.015;
    const pod = [0, 0.24, 0.53, 0.78, 1].map(f => end.clone().addScaledVector(axis, h * f));
    tube(fruit, pod, f => h * (0.055 + 0.29 * Math.sin(f ** 1.31 * Math.PI)),
      f => capsule.clone().multiplyScalar(0.61 + 0.62 * f), 5);
  }
  const fruitMat = new THREE.MeshStandardNodeMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.55 });
  ball.add(fruit.mesh(fruitMat));
  // Orthographic projection gives all the moss the same pixel scale. Below
  // one pixel across, the fine tips resolve into the neighbouring, wider
  // shoots. Keep every colony and all long hairs around the silhouette.
  const averaged = undercoat(fineBlades, [soil, cushions]);
  function setPixelScale(pixelsPerUnit) {
    // Randomly oriented shoot widths project to π/4 of their length on
    // average. Compare the scaled shoulder width with one pixel.
    const showFine = pixelsPerUnit * ball.scale.x * 0.0055 * (Math.PI/4) >= 1;
    if (fine.visible === showFine) return;
    fine.visible = showFine;
    if(ball.isBundleGroup)ball.needsUpdate=true;
    for (const { attribute, detailed, coarse } of averaged) {
      attribute.array.set(showFine ? detailed : coarse);
      attribute.needsUpdate = true;
    }
  }
  return { ball, setPixelScale };
}
