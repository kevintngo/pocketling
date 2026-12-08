import { Worker } from 'node:worker_threads';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MeshoptEncoder } from 'meshoptimizer';
import { PARTS, DIMS, runtimeDims } from './shape.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const OUT = path.join(ROOT, 'public/assets/pocketling.glb');

const ERROR = 0.0012;
const NORMAL_WEIGHT = 0.06;

const t0 = performance.now();
await MeshoptEncoder.ready;

const jobs = PARTS.map((p) => p.name);
const order = ['shell_back', 'shell_front', 'bezel', 'battery_door'];
jobs.sort((a, b) => ((order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99)));
const results = new Map();
const limit = Math.max(2, Math.min(jobs.length, os.availableParallelism() - 2));
let next = 0;
await Promise.all(Array.from({ length: limit }, async () => {
  while (next < jobs.length) {
    const name = jobs[next++];
    const r = await new Promise((resolve, reject) => {
      const w = new Worker(path.join(HERE, 'part-worker.mjs'), { workerData: { name, error: ERROR, normalWeight: NORMAL_WEIGHT } });
      w.once('message', resolve);
      w.once('error', reject);
    });
    const s = r.stats;
    console.log(`${name.padEnd(13)} ${String(s.verts).padStart(6)} verts ${String(s.tris).padStart(6)} tris (from ${s.rawTris}) ${(s.samples / 1e6).toFixed(1)}M samples ${s.ms} ms` +
      `  locked ${s.locked}  folds ${s.foldRaw.bad}/${s.foldRaw.flip} -> ${s.foldOut.bad}/${s.foldOut.flip}`);
    results.set(name, r);
  }
}));

function roundSquare(cx, cy, half, r, seg) {
  const pts = [];
  const corners = [[1, 1, 0], [-1, 1, 0.5], [-1, -1, 1], [1, -1, 1.5]];
  for (const [sx, sy, a0] of corners) {
    const ox = cx + sx * (half - r), oy = cy + sy * (half - r);
    for (let i = 0; i < seg; i++) {
      const a = (a0 + (i / (seg - 1)) * 0.5) * Math.PI;
      pts.push([ox + Math.cos(a) * r, oy + Math.sin(a) * r]);
    }
  }
  return pts;
}
function flatPart(name, outer, inner, z) {
  const P = [], I = [];
  if (!inner) {
    let cx = 0, cy = 0;
    for (const [x, y] of outer) { cx += x; cy += y; }
    cx /= outer.length; cy /= outer.length;
    P.push(cx, cy, z);
    for (const [x, y] of outer) P.push(x, y, z);
    for (let i = 0; i < outer.length; i++) I.push(0, 1 + i, 1 + ((i + 1) % outer.length));
  } else {
    const n = outer.length;
    for (const [x, y] of outer) P.push(x, y, z);
    for (const [x, y] of inner) P.push(x, y, z);
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      I.push(i, j, n + j, i, n + j, n + i);
    }
  }
  const count = P.length / 3;
  const N = new Float32Array(count * 3);
  for (let v = 0; v < count; v++) N[v * 3 + 2] = 1;
  const bake = new Uint8Array(count * 4).fill(255);
  results.set(name, { name, positions: new Float32Array(P), normals: N, bake, indices: new Uint32Array(I) });
}
const D = DIMS;
const SEG = 14;
flatPart('lens', roundSquare(D.BX, D.BY, D.WW / 2 - 0.006, D.WR - 0.006, SEG), null, D.LENS_T);
flatPart('mask', roundSquare(D.BX, D.BY, D.WW / 2 - 0.004, D.WR - 0.004, SEG), roundSquare(D.BX, D.BY, D.MASK_OPEN / 2, D.MASK_OPEN_R, SEG), D.MASK_Z);
flatPart('lcd', roundSquare(D.BX, D.BY, D.WW / 2 - 0.004, D.WR - 0.004, SEG), null, D.LCD_Z);

const NAMES = ['shell_front', 'shell_back', 'battery_door', 'bezel', 'mask', 'lcd', 'lens', 'btn_a', 'btn_b', 'btn_c', 'screw_0', 'screw_1', 'screw_2', 'screw_3'];
const parts = NAMES.filter((n) => results.has(n)).map((n) => results.get(n));

function optimise(p) {
  const I = new Uint32Array(p.indices);
  const [remap, unique] = MeshoptEncoder.reorderMesh(I, true, false);
  const P = new Float32Array(unique * 3), N = new Float32Array(unique * 3), B = new Uint8Array(unique * 4);
  for (let v = 0; v < remap.length; v++) {
    const r = remap[v];
    if (r === 0xffffffff) continue;
    for (let c = 0; c < 3; c++) { P[r * 3 + c] = p.positions[v * 3 + c]; N[r * 3 + c] = p.normals[v * 3 + c]; }
    for (let c = 0; c < 4; c++) B[r * 4 + c] = p.bake[v * 4 + c];
  }
  return { ...p, positions: P, normals: N, bake: B, indices: I };
}

function writeGlb(file) {
  const json = {
    asset: { version: '2.0', generator: 'pocketling tools/device/build.mjs' },
    extensionsUsed: ['KHR_mesh_quantization', 'EXT_meshopt_compression'],
    extensionsRequired: ['KHR_mesh_quantization', 'EXT_meshopt_compression'],
    scene: 0,
    scenes: [{ name: 'pocketling', nodes: [], extras: { dims: runtimeDims() } }],
    nodes: [], meshes: [], accessors: [], bufferViews: [], buffers: [],
  };
  const bin = [];
  let binLen = 0, fallbackLen = 0;
  const pushBin = (u8) => {
    const off = binLen;
    bin.push(u8);
    binLen += u8.byteLength;
    const pad = (4 - (binLen % 4)) % 4;
    if (pad) { bin.push(new Uint8Array(pad)); binLen += pad; }
    return off;
  };
  const view = (u8, count, stride, mode, target) => {
    const bv = { buffer: 0, byteLength: u8.byteLength };
    if (target) bv.target = target;
    if (mode === 'ATTRIBUTES') bv.byteStride = stride;
    const enc = MeshoptEncoder.encodeGltfBuffer(u8, count, stride, mode);
    bv.buffer = 1;
    bv.byteOffset = fallbackLen;
    fallbackLen += u8.byteLength + ((4 - (u8.byteLength % 4)) % 4);
    const off = pushBin(enc);
    bv.extensions = { EXT_meshopt_compression: { buffer: 0, byteOffset: off, byteLength: enc.byteLength, byteStride: stride, count, mode } };
    json.bufferViews.push(bv);
    return json.bufferViews.length - 1;
  };
  const accessor = (a) => { json.accessors.push(a); return json.accessors.length - 1; };

  for (const p of parts) {
    const n = p.positions.length / 3;
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let v = 0; v < n; v++) for (let c = 0; c < 3; c++) { lo[c] = Math.min(lo[c], p.positions[v * 3 + c]); hi[c] = Math.max(hi[c], p.positions[v * 3 + c]); }
    const centre = lo.map((l, c) => (l + hi[c]) / 2);
    const ext = Math.max(...hi.map((h, c) => (h - lo[c]) / 2), 1e-4);
    const q = 32767 / ext;
    const pos = new Int16Array(n * 4), nor = new Int16Array(n * 4);
    const qmin = [32767, 32767, 32767], qmax = [-32767, -32767, -32767];
    for (let v = 0; v < n; v++) {
      for (let c = 0; c < 3; c++) {
        const iv = Math.max(-32767, Math.min(32767, Math.round((p.positions[v * 3 + c] - centre[c]) * q)));
        pos[v * 4 + c] = iv;
        qmin[c] = Math.min(qmin[c], iv); qmax[c] = Math.max(qmax[c], iv);
        nor[v * 4 + c] = Math.round(Math.max(-1, Math.min(1, p.normals[v * 3 + c])) * 32767);
      }
    }
    const big = n > 65535;
    const idx = big ? new Uint32Array(p.indices) : new Uint16Array(p.indices);
    const prim = {
      attributes: {
        POSITION: accessor({ bufferView: view(new Uint8Array(pos.buffer), n, 8, 'ATTRIBUTES', 34962), componentType: 5122, count: n, type: 'VEC3', min: qmin, max: qmax }),
        NORMAL: accessor({ bufferView: view(new Uint8Array(nor.buffer), n, 8, 'ATTRIBUTES', 34962), componentType: 5122, normalized: true, count: n, type: 'VEC3' }),
        _BAKE: accessor({ bufferView: view(p.bake, n, 4, 'ATTRIBUTES', 34962), componentType: 5121, normalized: true, count: n, type: 'VEC4' }),
      },
      indices: accessor({ bufferView: view(new Uint8Array(idx.buffer), idx.length, big ? 4 : 2, 'TRIANGLES', 34963), componentType: big ? 5125 : 5123, count: idx.length, type: 'SCALAR' }),
      mode: 4,
    };
    json.meshes.push({ name: p.name, primitives: [prim] });
    json.nodes.push({ name: p.name, mesh: json.meshes.length - 1, translation: centre, scale: [1 / q, 1 / q, 1 / q] });
    json.scenes[0].nodes.push(json.nodes.length - 1);
  }
  json.buffers.push({ byteLength: binLen });
  json.buffers.push({ byteLength: fallbackLen, extensions: { EXT_meshopt_compression: { fallback: true } } });

  let jsonBytes = Buffer.from(JSON.stringify(json));
  const jpad = (4 - (jsonBytes.length % 4)) % 4;
  jsonBytes = Buffer.concat([jsonBytes, Buffer.alloc(jpad, 0x20)]);
  const total = 12 + 8 + jsonBytes.length + 8 + binLen;
  const head = Buffer.alloc(20);
  head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(total, 8);
  head.writeUInt32LE(jsonBytes.length, 12); head.writeUInt32LE(0x4e4f534a, 16);
  const binHead = Buffer.alloc(8);
  binHead.writeUInt32LE(binLen, 0); binHead.writeUInt32LE(0x004e4942, 4);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.concat([head, jsonBytes, binHead, ...bin.map((b) => Buffer.from(b.buffer, b.byteOffset, b.byteLength))]));
  return total;
}

const optimised = parts.map(optimise);
parts.length = 0;
parts.push(...optimised);
const size = writeGlb(OUT);
const verts = parts.reduce((a, p) => a + p.positions.length / 3, 0);
const tris = parts.reduce((a, p) => a + p.indices.length / 3, 0);
console.log(`wrote ${path.relative(ROOT, OUT)}: ${(size / 1024).toFixed(0)} KB, ${verts} verts, ${tris} tris, ${((performance.now() - t0) / 1000).toFixed(1)} s`);
