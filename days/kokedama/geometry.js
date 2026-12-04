import * as THREE from 'three/webgpu';
import { normalView, positionView } from 'three/tsl';

export const TAU = Math.PI * 2;
export const v3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const tint = (hex) => new THREE.Color(hex);
export const clamp = (n, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, n));
export const lerp = (a, b, t) => a + (b - a) * t;
export const mixPoint = (a, b, t) => a.clone().lerp(b, t);
export const planePoint = ([x, y, z = 0]) => v3((x - 627) / 313.5, (627 - y) / 313.5, z);

// Screen derivatives of the procedural height field provide relief without a
// tangent-space UV seam at the pole of the ball or along a woody stem.
export function relief(height) {
  const n = normalView, dx = positionView.dFdx(), dy = positionView.dFdy();
  const a = dy.cross(n), b = n.cross(dx), det = dx.dot(a);
  const gradient = a.mul(height.dFdx()).add(b.mul(height.dFdy())).mul(det.sign());
  return n.mul(det.abs()).sub(gradient).normalize();
}

export function tangentFrame(n) {
  const a = Math.abs(n.y) < 0.8 ? v3(0, 1, 0) : v3(1, 0, 0);
  a.cross(n).normalize();
  return [a, n.clone().cross(a)];
}

// Batch the many small shoots into indexed meshes. Each strip keeps its own
// growth normal so subpixel blades have a stable response to side lighting.
export class GeometryBatch {
  count = 0;
  indexCount = 0;
  positions = new Float32Array(3072);
  normals = new Int8Array(4096);
  colors = new Uint16Array(4096);
  indices = new Uint32Array(6144);

  grow(array) {
    const next = new array.constructor(array.length * 2);
    next.set(array);
    return next;
  }
  vertex(p, n, color, offset = null, distance = 0) {
    const i = this.count++, a = i * 3, b = i * 4;
    if (a === this.positions.length) {
      this.positions = this.grow(this.positions);
      this.normals = this.grow(this.normals);
      this.colors = this.grow(this.colors);
    }
    this.positions[a] = offset ? p.x + offset.x * distance : p.x;
    this.positions[a+1] = offset ? p.y + offset.y * distance : p.y;
    this.positions[a+2] = offset ? p.z + offset.z * distance : p.z;
    this.normals[b] = Math.round(n.x*127);
    this.normals[b+1] = Math.round(n.y*127);
    this.normals[b+2] = Math.round(n.z*127);
    this.colors[b] = Math.round(clamp(color.r)*65535);
    this.colors[b+1] = Math.round(clamp(color.g)*65535);
    this.colors[b+2] = Math.round(clamp(color.b)*65535);
    this.colors[b+3] = 65535;
    return i;
  }
  triangle(a,b,c) {
    if (this.indexCount === this.indices.length) this.indices = this.grow(this.indices);
    const i = this.indexCount;
    this.indices[i] = a;
    this.indices[i+1] = b;
    this.indices[i+2] = c;
    this.indexCount += 3;
  }
  quad(a, b, c, d) {
    this.triangle(a,b,c);
    this.triangle(b,d,c);
  }
  mesh(material) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(this.positions.slice(0,this.count*3), 3));
    // Four lanes give WebGPU its native aligned stride. The fourth lane is
    // padding for normals and opaque alpha for the linear colour.
    geometry.setAttribute('normal', new THREE.BufferAttribute(this.normals.slice(0,this.count*4), 4, true));
    geometry.setAttribute('color', new THREE.BufferAttribute(this.colors.slice(0,this.count*4), 4, true));
    const used = this.indices.subarray(0,this.indexCount);
    const indices = this.count < 65536 ? new Uint16Array(used) : used.slice();
    geometry.setIndex(new THREE.BufferAttribute(indices,1));
    return new THREE.Mesh(geometry, material);
  }
}

// Parallel transport keeps the ridges on a bent woody stem continuous.
export function tube(batch, points, radius, colorAt, sides = 7, ridges = null) {
  let side;
  let previous;
  for (let i = 0; i < points.length; i++) {
    const f = i / (points.length - 1);
    const axis = points[Math.min(i + 1, points.length - 1)].clone().sub(points[Math.max(i - 1, 0)]).normalize();
    side = side ? side.addScaledVector(axis, -side.dot(axis)).normalize() : tangentFrame(axis)[0];
    const up = axis.clone().cross(side);
    const row = [];
    for (let j = 0; j < sides; j++) {
      const a = TAU * j / sides;
      const facing = side.clone().multiplyScalar(Math.cos(a)).addScaledVector(up, Math.sin(a));
      const r = radius(f) * (ridges ? ridges(f, a) : 1);
      row.push(batch.vertex(points[i].clone().addScaledVector(facing, r), facing, colorAt(f, a)));
    }
    if (previous) for (let j = 0; j < sides; j++) {
      const k = (j + 1) % sides;
      batch.quad(previous[j], previous[k], row[j], row[k]);
    }
    previous = row;
  }
}

export function ribbon(batch, points, widths, side, normal, colors) {
  let previous;
  for (let i = 0; i < points.length; i++) {
    if (i === points.length - 1) {
      const tip = batch.vertex(points[i], normal, colors[i]);
      batch.triangle(previous,previous+1,tip);
      break;
    }
    const left = batch.vertex(points[i], normal, colors[i], side, -widths[i]);
    const right = batch.vertex(points[i], normal, colors[i], side, widths[i]);
    if (previous !== undefined) batch.quad(previous, previous + 1, left, right);
    previous = left;
  }
}

// A fine leaflet has two resolvable margins at its shoulder. Both ends taper
// to a single sample; the fold and the pigment gradient survive at phone size.
export function leaflet(batch, root, mid, tip, width, side, normal, base, body, end) {
  const r = batch.vertex(root,normal,base);
  const left = batch.vertex(mid,normal,body,side,-width);
  const right = batch.vertex(mid,normal,body,side,width);
  const apex = batch.vertex(tip,normal,end);
  batch.triangle(r,right,left);
  batch.triangle(left,right,apex);
}
