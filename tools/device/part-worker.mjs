import { parentPort, workerData } from 'node:worker_threads';
import { MeshoptSimplifier } from 'meshoptimizer';
import { PARTS, sceneSDF } from './shape.mjs';
import { surfaceNets, project, normals } from './mesher.mjs';

const { name, error, normalWeight } = workerData;
const CREVICE_WEIGHT = 0.05;
const LOCK_CURV = 15;
const part = PARTS.find((p) => p.name === name);
const t0 = performance.now();

await MeshoptSimplifier.ready;

const net = surfaceNets(part.f, part.bbox, part.h);
project(part.f, net.positions, part.h, 3);
let P = net.positions;
let N = normals(part.f, P, part.h);
let I = net.indices;

let agree = 0;
for (let t = 0; t < I.length; t += 3) {
  const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
  const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
  const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  agree += nx * N[a] + ny * N[a + 1] + nz * N[a + 2] > 0 ? 1 : -1;
}
if (agree < 0) for (let t = 0; t < I.length; t += 3) { const x = I[t + 1]; I[t + 1] = I[t + 2]; I[t + 2] = x; }
const rawTris = I.length / 3;
const foldRaw = folds(P, N, I);

const nv = P.length / 3;
const attrs = new Float32Array(nv * 5);
{
  const e = 0.012;
  for (let v = 0; v < nv; v++) {
    const px = P[v * 3], py = P[v * 3 + 1], pz = P[v * 3 + 2];
    const nx = N[v * 3], ny = N[v * 3 + 1], nz = N[v * 3 + 2];
    const lap = (part.f(px + e, py, pz) + part.f(px - e, py, pz) + part.f(px, py + e, pz) + part.f(px, py - e, pz) +
      part.f(px, py, pz + e) + part.f(px, py, pz - e) - 6 * part.f(px, py, pz)) / (e * e);
    let crev = 0;
    for (const t of [0.012, 0.035, 0.08]) crev += Math.max(0, t - sceneSDF(px + nx * t, py + ny * t, pz + nz * t)) / t / 3;
    attrs[v * 5] = nx; attrs[v * 5 + 1] = ny; attrs[v * 5 + 2] = nz;
    attrs[v * 5 + 3] = Math.max(-30, Math.min(30, lap)) / 30;
    attrs[v * 5 + 4] = Math.min(1, crev);
  }
}
const lock = new Uint8Array(nv);
let locked = 0;
if (part.lock !== false)
  for (let v = 0; v < nv; v++) if (Math.abs(attrs[v * 5 + 3]) > LOCK_CURV / 30 && attrs[v * 5 + 4] < 0.5) { lock[v] = 1; locked++; }
const [simp] = MeshoptSimplifier.simplifyWithAttributes(I, P, 3, attrs, 5, [normalWeight, normalWeight, normalWeight, 0.03, CREVICE_WEIGHT], lock, 0, error, ['ErrorAbsolute']);
I = simp;
const [remap, unique] = MeshoptSimplifier.compactMesh(I);
const P2 = new Float32Array(unique * 3);
for (let v = 0; v < remap.length; v++) {
  const r = remap[v];
  if (r === 0xffffffff) continue;
  P2[r * 3] = P[v * 3]; P2[r * 3 + 1] = P[v * 3 + 1]; P2[r * 3 + 2] = P[v * 3 + 2];
}
P = P2;
project(part.f, P, part.h, 2);
N = normals(part.f, P, part.h);
const foldOut = folds(P, N, I);

const bake = new Uint8Array(unique * 4);
const DIRS = hemisphere(28);
const CONE = 0.38;
let flat = 0;
for (const d of DIRS) flat += Math.min(1, d[2] / CONE);
flat /= DIRS.length;
const tx = [0, 0, 0], ty = [0, 0, 0];
const e = 0.012;
for (let v = 0; v < unique; v++) {
  const px = P[v * 3], py = P[v * 3 + 1], pz = P[v * 3 + 2];
  const nx = N[v * 3], ny = N[v * 3 + 1], nz = N[v * 3 + 2];
  frame(nx, ny, nz, tx, ty);
  let vis = 0;
  for (const d of DIRS) {
    const dx = tx[0] * d[0] + ty[0] * d[1] + nx * d[2];
    const dy = tx[1] * d[0] + ty[1] * d[1] + ny * d[2];
    const dz = tx[2] * d[0] + ty[2] * d[1] + nz * d[2];
    let t = 0.01, occ = 1;
    for (let s = 0; s < 18 && t < 1.4; s++) {
      const dd = sceneSDF(px + dx * t + nx * 0.002, py + dy * t + ny * 0.002, pz + dz * t + nz * 0.002);
      occ = Math.min(occ, dd / (t * CONE));
      if (occ <= 0) break;
      t += Math.max(dd * 0.85, 0.008);
    }
    vis += Math.max(0, Math.min(1, occ));
  }
  vis = Math.min(1, vis / DIRS.length / flat);
  let cav = 0;
  for (const [t, w] of [[0.006, 0.4], [0.014, 0.3], [0.03, 0.2], [0.06, 0.1]]) {
    const dd = sceneSDF(px + nx * t, py + ny * t, pz + nz * t);
    cav += (w * Math.max(0, t - dd)) / t;
  }
  const f0 = part.f(px, py, pz);
  const lap = (part.f(px + e, py, pz) + part.f(px - e, py, pz) + part.f(px, py + e, pz) + part.f(px, py - e, pz) +
    part.f(px, py, pz + e) + part.f(px, py, pz - e) - 6 * f0) / (e * e);
  bake[v * 4] = Math.round(255 * vis);
  bake[v * 4 + 1] = Math.round(255 * Math.max(0, Math.min(1, 0.5 + lap / 60)));
  bake[v * 4 + 2] = Math.round(255 * Math.max(0, Math.min(1, 1 - cav)));
  bake[v * 4 + 3] = 255;
}

parentPort.postMessage(
  { name, positions: P, normals: N, bake, indices: I, stats: { rawTris, locked, foldRaw, foldOut, tris: I.length / 3, verts: unique, samples: net.samples, ms: Math.round(performance.now() - t0) } },
  [P.buffer, N.buffer, bake.buffer, I.buffer],
);

function folds(P, N, I) {
  let bad = 0, flip = 0;
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz);
    if (l < 1e-14) continue;
    nx /= l; ny /= l; nz /= l;
    let m = 1;
    for (const v of [a, b, c]) m = Math.min(m, nx * N[v] + ny * N[v + 1] + nz * N[v + 2]);
    if (m < 0.5) {
      bad++;
      if (m < 0) flip++;
    }
  }
  return { bad, flip };
}

function hemisphere(n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const u = (i + 0.5) / n;
    const r = Math.sqrt(u), a = i * 2.399963;
    out.push([r * Math.cos(a), r * Math.sin(a), Math.sqrt(1 - u)]);
  }
  return out;
}
function frame(nx, ny, nz, t, b) {
  const s = nz >= 0 ? 1 : -1;
  const a = -1 / (s + nz), c = nx * ny * a;
  t[0] = 1 + s * nx * nx * a; t[1] = s * c; t[2] = -s * nx;
  b[0] = c; b[1] = s + ny * ny * a; b[2] = -ny;
}
