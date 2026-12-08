const BLK = 6;
const SAFETY = 1.8;

export function surfaceNets(f, bbox, h) {
  const [x0, y0, z0] = [bbox[0] - 2 * h, bbox[1] - 2 * h, bbox[2] - 2 * h];
  const nx = Math.ceil((bbox[3] + 2 * h - x0) / h) + 1;
  const ny = Math.ceil((bbox[4] + 2 * h - y0) / h) + 1;
  const nz = Math.ceil((bbox[5] + 2 * h - z0) / h) + 1;
  const bnx = Math.ceil((nx - 1) / BLK), bny = Math.ceil((ny - 1) / BLK), bnz = Math.ceil((nz - 1) / BLK);
  const reach = (BLK * h * Math.sqrt(3)) / 2 * SAFETY + h;
  const S = BLK + 1;

  const blocks = [];
  for (let bk = 0; bk < bnz; bk++)
    for (let bj = 0; bj < bny; bj++)
      for (let bi = 0; bi < bnx; bi++) {
        const cx = x0 + (bi + 0.5) * BLK * h, cy = y0 + (bj + 0.5) * BLK * h, cz = z0 + (bk + 0.5) * BLK * h;
        if (Math.abs(f(cx, cy, cz)) > reach) continue;
        const vals = new Float32Array(S * S * S);
        let neg = false, pos = false;
        for (let k = 0; k < S; k++)
          for (let j = 0; j < S; j++)
            for (let i = 0; i < S; i++) {
              const gi = bi * BLK + i, gj = bj * BLK + j, gk = bk * BLK + k;
              const v = f(x0 + gi * h, y0 + gj * h, z0 + gk * h);
              vals[i + S * (j + S * k)] = v;
              if (v < 0) neg = true; else pos = true;
            }
        if (neg && pos) blocks.push({ bi, bj, bk, vals });
      }

  const vid = new Map();
  const P = [];
  const corner = new Float32Array(8);
  const EDGES = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  const key = (i, j, k) => i + nx * (j + ny * k);
  for (const b of blocks) {
    for (let k = 0; k < BLK; k++)
      for (let j = 0; j < BLK; j++)
        for (let i = 0; i < BLK; i++) {
          let mask = 0;
          for (let c = 0; c < 8; c++) {
            const v = b.vals[(i + (c & 1)) + S * ((j + ((c >> 1) & 1)) + S * (k + (c >> 2)))];
            corner[c] = v;
            if (v < 0) mask |= 1 << c;
          }
          if (mask === 0 || mask === 255) continue;
          let sx = 0, sy = 0, sz = 0, n = 0;
          for (const [a, c] of EDGES) {
            const va = corner[a], vc = corner[c];
            if ((va < 0) === (vc < 0)) continue;
            const t = va / (va - vc);
            sx += (a & 1) + ((c & 1) - (a & 1)) * t;
            sy += ((a >> 1) & 1) + (((c >> 1) & 1) - ((a >> 1) & 1)) * t;
            sz += (a >> 2) + ((c >> 2) - (a >> 2)) * t;
            n++;
          }
          const gi = b.bi * BLK + i, gj = b.bj * BLK + j, gk = b.bk * BLK + k;
          vid.set(key(gi, gj, gk), P.length / 3);
          P.push(x0 + (gi + sx / n) * h, y0 + (gj + sy / n) * h, z0 + (gk + sz / n) * h);
        }
  }

  const I = [];
  const quad = (a, b, c, d, flip) => {
    if (a === undefined || b === undefined || c === undefined || d === undefined) return;
    if (flip) [b, d] = [d, b];
    const dac = dist2(P, a, c), dbd = dist2(P, b, d);
    if (dac < dbd) I.push(a, b, c, a, c, d);
    else I.push(a, b, d, b, c, d);
  };
  for (const b of blocks) {
    for (let k = 0; k < BLK; k++)
      for (let j = 0; j < BLK; j++)
        for (let i = 0; i < BLK; i++) {
          const v0 = b.vals[i + S * (j + S * k)];
          const gi = b.bi * BLK + i, gj = b.bj * BLK + j, gk = b.bk * BLK + k;
          if (gj > 0 && gk > 0) {
            const v1 = b.vals[i + 1 + S * (j + S * k)];
            if ((v0 < 0) !== (v1 < 0))
              quad(vid.get(key(gi, gj - 1, gk - 1)), vid.get(key(gi, gj, gk - 1)), vid.get(key(gi, gj, gk)), vid.get(key(gi, gj - 1, gk)), v0 >= 0);
          }
          if (gi > 0 && gk > 0) {
            const v1 = b.vals[i + S * (j + 1 + S * k)];
            if ((v0 < 0) !== (v1 < 0))
              quad(vid.get(key(gi - 1, gj, gk - 1)), vid.get(key(gi - 1, gj, gk)), vid.get(key(gi, gj, gk)), vid.get(key(gi, gj, gk - 1)), v0 >= 0);
          }
          if (gi > 0 && gj > 0) {
            const v1 = b.vals[i + S * (j + S * (k + 1))];
            if ((v0 < 0) !== (v1 < 0))
              quad(vid.get(key(gi - 1, gj - 1, gk)), vid.get(key(gi, gj - 1, gk)), vid.get(key(gi, gj, gk)), vid.get(key(gi - 1, gj, gk)), v0 >= 0);
          }
        }
  }
  return { positions: new Float32Array(P), indices: new Uint32Array(I), samples: blocks.length * S * S * S };
}

function dist2(P, a, b) {
  const dx = P[a * 3] - P[b * 3], dy = P[a * 3 + 1] - P[b * 3 + 1], dz = P[a * 3 + 2] - P[b * 3 + 2];
  return dx * dx + dy * dy + dz * dz;
}

function gradient(f, x, y, z, e, out) {
  const a = f(x + e, y - e, z - e), b = f(x - e, y - e, z + e), c = f(x - e, y + e, z - e), d = f(x + e, y + e, z + e);
  out[0] = a - b - c + d;
  out[1] = -a - b + c + d;
  out[2] = -a + b - c + d;
  const l = Math.hypot(out[0], out[1], out[2]) || 1;
  out[0] /= l; out[1] /= l; out[2] /= l;
  return l / (4 * e);
}

export function project(f, positions, h, steps = 3) {
  const g = [0, 0, 0];
  const e = h * 0.02;
  for (let v = 0; v < positions.length; v += 3) {
    let x = positions[v], y = positions[v + 1], z = positions[v + 2];
    const ox = x, oy = y, oz = z;
    for (let s = 0; s < steps; s++) {
      const d = f(x, y, z);
      if (Math.abs(d) < 1e-6) break;
      const glen = gradient(f, x, y, z, e, g);
      const t = d / Math.max(glen, 0.2);
      x -= g[0] * t; y -= g[1] * t; z -= g[2] * t;
    }
    const mx = x - ox, my = y - oy, mz = z - oz;
    const m = Math.hypot(mx, my, mz);
    if (m > h * 1.2) { const k = (h * 1.2) / m; x = ox + mx * k; y = oy + my * k; z = oz + mz * k; }
    positions[v] = x; positions[v + 1] = y; positions[v + 2] = z;
  }
}

export function normals(f, positions, h) {
  const N = new Float32Array(positions.length);
  const g = [0, 0, 0];
  const e = Math.max(h * 0.05, 2e-4);
  for (let v = 0; v < positions.length; v += 3) {
    gradient(f, positions[v], positions[v + 1], positions[v + 2], e, g);
    N[v] = g[0]; N[v + 1] = g[1]; N[v + 2] = g[2];
  }
  return N;
}
