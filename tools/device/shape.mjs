const { abs, sqrt, min, max, pow, hypot, cos, sin, PI } = Math;

export const DIMS = {
  A: 3.2, B: 3.6, N: 3.0,
  HE: 0.79, CROWN: 0.26, RE: 0.62,
  GAP: 0.012, LIPR: 0.045, LIP_IN: 0.07, LIP_H: 0.16,
  LIP_RND: 0.04,
  EAR_ANG: 44, EAR_FROM: 2.3, EAR_TO: 4.45, EAR_W: 0.62, EAR_H: 0.5, EAR_RE: 0.33, EAR_K: 0.45,
  HOLE_R: 0.26, HOLE_RND: 0.08,
  BX: 0, BY: 0.8, BW: 4.0, BR: 0.85, BZT: 1.08, BZB: 0.62, BTOPR: 0.1, PG: 0.015, POCKET_Z: 0.6,
  WW: 3.5, WR: 0.4, WRND: 0.045,
  LENS_T: 1.03, MASK_Z: 0.968, LCD_Z: 0.888, LCD_ACTIVE: 3.2, MASK_OPEN: 3.17, MASK_OPEN_R: 0.05,
  BTNS: [
    { id: 'a', x: -1.65, y: -1.92, r: 0.475 },
    { id: 'b', x: 0, y: -2.28, r: 0.575 },
    { id: 'c', x: 1.65, y: -1.92, r: 0.475 },
  ],
  BTN_GAP: 0.013, BTN_PROUD: 0.23, BTN_DOME: 0.1, BTN_CH: 0.035, WELL_FLOOR: 0.3, TRAVEL: 0.16,
  SCREWS: [[-1.85, 2.1, 0.4], [1.85, 2.1, 1.9], [-1.85, -2.1, 2.7], [1.85, -2.1, 0.9]],
  SCREW_R: 0.25, SCREW_DEPTH: 0.42, HEAD_R: 0.2, HEAD_H: 0.1,
  DOOR_X: 0, DOOR_Y: -0.42, DOOR_R: 1.08, DOOR_GAP: 0.013, DOOR_DEPTH: 0.25,
  SLOT_LEN: 1.0, SLOT_W: 0.15, SLOT_DEPTH: 0.13, SLOT_ANG: 0.35,
  SPK_X: 0, SPK_Y: 1.5, SPK_R: 0.056, SPK_PITCH: 0.27,
  PIN_X: 1.45, PIN_Y: -0.42, PIN_R: 0.042,
};

const D = DIMS;
const SQ1_2 = Math.SQRT1_2;
const EA = (D.EAR_ANG * PI) / 180;
const EUX = cos(EA), EUY = sin(EA);
const HOLE = { x: EUX * D.EAR_TO, y: EUY * D.EAR_TO, z: 0 };

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

function smin(a, b, k) {
  const h = max(k - abs(a - b), 0) / k;
  return min(a, b) - h * h * k * 0.25;
}
function unionRound(a, b, r) {
  const ux = max(r - a, 0), uy = max(r - b, 0);
  return max(r, min(a, b)) - sqrt(ux * ux + uy * uy);
}
function interRound(a, b, r) {
  const ux = max(r + a, 0), uy = max(r + b, 0);
  return min(-r, max(a, b)) + sqrt(ux * ux + uy * uy);
}
const subRound = (a, b, r) => interRound(a, -b, r);

function roundRect(x, y, hw, hh, r) {
  const qx = abs(x) - hw + r, qy = abs(y) - hh + r;
  return min(max(qx, qy), 0) + hypot(max(qx, 0), max(qy, 0)) - r;
}

let _s = 0;
function seDist(x, y) {
  const ax = abs(x) / D.A + 1e-7, ay = abs(y) / D.B + 1e-7;
  const px = pow(ax, D.N), py = pow(ay, D.N);
  const s = pow(px + py, 1 / D.N);
  _s = s;
  const k = 1 / pow(s, D.N - 1);
  const gx = ((px / ax) * k) / D.A, gy = ((py / ay) * k) / D.B;
  return (s - 1) / sqrt(gx * gx + gy * gy);
}
const crownH = (s) => D.HE + D.CROWN * (1 - s * s);
function surfaceZ(x, y) {
  seDist(x, y);
  return crownH(_s);
}

function bodyMain(x, y, z) {
  const d2 = seDist(x, y);
  const H = crownH(_s);
  const qx = d2 + D.RE, qz = abs(z) - H + D.RE;
  return min(max(qx, qz), 0) + hypot(max(qx, 0), max(qz, 0)) - D.RE;
}

function ear(x, y, z) {
  const lx = x * EUX + y * EUY, ly = -x * EUY + y * EUX;
  const t = clamp(lx, D.EAR_FROM, D.EAR_TO);
  const d2 = hypot(lx - t, ly) - D.EAR_W;
  const qx = d2 + D.EAR_RE, qz = abs(z) - D.EAR_H + D.EAR_RE;
  return min(max(qx, qz), 0) + hypot(max(qx, 0), max(qz, 0)) - D.EAR_RE;
}

function bodyFull(x, y, z) {
  let d = bodyMain(x, y, z);
  const s = _s;
  if (x * EUX + y * EUY > 1.1) {
    d = smin(d, ear(x, y, z), D.EAR_K);
    const dh = hypot(x - HOLE.x, y - HOLE.y) - D.HOLE_R;
    if (dh < 0.4) d = subRound(d, dh, D.HOLE_RND);
  }
  _s = s;
  return d;
}

for (const b of D.BTNS) b.zs = surfaceZ(b.x, b.y);

function well(b, x, y, z) {
  const rho = hypot(x - b.x, y - b.y);
  const rw = b.r + D.BTN_GAP;
  const z0 = b.zs - D.BTN_CH;
  const d = unionRound(rho - rw, (rho - rw - (z - z0)) * SQ1_2, 0.04);
  return interRound(d, D.WELL_FLOOR - z, 0.04);
}

function shellFront(x, y, z) {
  let d = interRound(bodyFull(x, y, z), D.GAP - z, D.LIPR);
  const pocket = interRound(roundRect(x - D.BX, y - D.BY, D.BW / 2 + D.PG, D.BW / 2 + D.PG, D.BR + D.PG), D.POCKET_Z - z, 0.04);
  d = subRound(d, pocket, D.LIP_RND);
  for (const b of D.BTNS) {
    if (abs(x - b.x) < b.r + 0.45 && abs(y - b.y) < b.r + 0.45) d = subRound(d, well(b, x, y, z), D.LIP_RND);
  }
  return d;
}

function bezel(x, y, z) {
  const px = x - D.BX, py = y - D.BY;
  let d = interRound(roundRect(px, py, D.BW / 2, D.BW / 2, D.BR), z - D.BZT, D.BTOPR);
  d = interRound(d, D.BZB - z, 0.03);
  d = subRound(d, roundRect(px, py, D.WW / 2, D.WW / 2, D.WR), D.WRND);
  return d;
}

function button(b, x, y, z) {
  const rho = hypot(x - b.x, y - b.y);
  const u = rho / b.r;
  const zt = b.zs + D.BTN_PROUD - D.BTN_DOME * u * u;
  let d = interRound(rho - b.r, z - zt, b.r * 0.42);
  return interRound(d, D.WELL_FLOOR + 0.02 - z, 0.03);
}

const SCREW_Z = D.SCREWS.map(([x, y]) => -surfaceZ(x, y));
const DOOR_ZS = -surfaceZ(D.DOOR_X, D.DOOR_Y);
const PIN_ZS = -surfaceZ(D.PIN_X, D.PIN_Y);
const SPEAKERS = [];
{
  const rows = [3, 4, 3];
  rows.forEach((n, r) => {
    for (let i = 0; i < n; i++) {
      const x = D.SPK_X + (i - (n - 1) / 2) * D.SPK_PITCH;
      const y = D.SPK_Y + (1 - r) * D.SPK_PITCH * 0.866;
      SPEAKERS.push([x, y, -surfaceZ(x, y)]);
    }
  });
}

function boreHole(x, y, z, cx, cy, zs, r, depth, chamfer) {
  const rho = hypot(x - cx, y - cy);
  const z0 = zs + chamfer;
  const d = chamfer > 0 ? unionRound(rho - r, (rho - r - (z0 - z)) * SQ1_2, 0.03) : rho - r;
  return interRound(d, z - (zs + depth), 0.03);
}

function shellBack(x, y, z) {
  const bf = bodyFull(x, y, z);
  const zs = -crownH(_s);
  let d = interRound(bf, z + D.GAP, D.LIPR);
  d = min(d, max(bf + D.LIP_IN, abs(z) - D.LIP_H));
  if (z > 0.3) return d;
  const rd = hypot(x - D.DOOR_X, y - D.DOOR_Y);
  if (rd < D.DOOR_R + 0.2) d = subRound(d, interRound(rd - (D.DOOR_R + D.DOOR_GAP), z - (zs + D.DOOR_DEPTH), 0.03), 0.03);
  for (let i = 0; i < 4; i++) {
    const [sx, sy] = D.SCREWS[i];
    if (abs(x - sx) < 0.45 && abs(y - sy) < 0.45) d = subRound(d, boreHole(x, y, z, sx, sy, SCREW_Z[i], D.SCREW_R, D.SCREW_DEPTH, 0.05), 0.03);
  }
  if (abs(x - D.SPK_X) < 0.75 && abs(y - D.SPK_Y) < 0.55) {
    for (const [hx, hy, hz] of SPEAKERS) {
      if (abs(x - hx) < 0.12 && abs(y - hy) < 0.12) d = subRound(d, boreHole(x, y, z, hx, hy, hz, D.SPK_R, 0.3, 0), 0.026);
    }
  }
  if (abs(x - D.PIN_X) < 0.12 && abs(y - D.PIN_Y) < 0.12) d = subRound(d, boreHole(x, y, z, D.PIN_X, D.PIN_Y, PIN_ZS, D.PIN_R, 0.3, 0), 0.024);
  return d;
}

function batteryDoor(x, y, z) {
  const bf = bodyMain(x, y, z);
  const zs = -crownH(_s);
  const rd = hypot(x - D.DOOR_X, y - D.DOOR_Y);
  let d = interRound(bf, rd - D.DOOR_R, 0.03);
  d = interRound(d, z - (zs + D.DOOR_DEPTH - 0.01), 0.03);
  const c = cos(D.SLOT_ANG), s = sin(D.SLOT_ANG);
  const lx = (x - D.DOOR_X) * c + (y - D.DOOR_Y) * s, ly = -(x - D.DOOR_X) * s + (y - D.DOOR_Y) * c;
  const hl = D.SLOT_LEN / 2 - D.SLOT_W / 2;
  const slot2 = hypot(lx - clamp(lx, -hl, hl), ly) - D.SLOT_W / 2;
  const slot = interRound(slot2, z - (DOOR_ZS + D.SLOT_DEPTH), 0.025);
  return subRound(d, slot, 0.03);
}

function screw(i, x, y, z) {
  const [sx, sy, ang] = D.SCREWS[i];
  const zf = SCREW_Z[i] + D.SCREW_DEPTH;
  const lx = x - sx, ly = y - sy;
  const rho = hypot(lx, ly);
  const t = zf - z;
  const u = rho / D.HEAD_R;
  let d = interRound(rho - D.HEAD_R, t - (D.HEAD_H - 0.03 * u * u), 0.035);
  d = max(d, -t - 0.06);
  const c = cos(ang), s = sin(ang);
  const rx = abs(lx * c + ly * s), ry = abs(-lx * s + ly * c);
  const arm = 0.125 - max(0, D.HEAD_H - t) * 0.6;
  const cross = min(max(rx - 0.026, ry - arm), max(ry - 0.026, rx - arm));
  const recess = max(cross, D.HEAD_H - 0.07 + rho * 0.3 - t);
  return subRound(d, recess, 0.01);
}

function lcdModule(x, y, z) {
  return max(roundRect(x - D.BX, y - D.BY, D.WW / 2, D.WW / 2, D.WR), max(z - D.LCD_Z, D.BZB - z));
}

const EAR_X1 = Math.max(D.A, EUX * D.EAR_TO + D.EAR_W) + 0.15;
const EAR_Y1 = Math.max(D.B, EUY * D.EAR_TO + D.EAR_W) + 0.15;
export const PARTS = [
  { name: 'shell_front', f: shellFront, h: 0.012, bbox: [-3.45, -3.85, -0.05, EAR_X1, EAR_Y1, 1.12] },
  { name: 'shell_back', f: shellBack, h: 0.0125, bbox: [-3.45, -3.85, -1.12, EAR_X1, EAR_Y1, 0.22] },
  { name: 'battery_door', f: batteryDoor, h: 0.0125, bbox: [D.DOOR_X - 1.2, D.DOOR_Y - 1.2, -1.12, D.DOOR_X + 1.2, D.DOOR_Y + 1.2, -0.7] },
  { name: 'bezel', f: bezel, h: 0.0125, bbox: [D.BX - 2.15, D.BY - 2.15, D.BZB - 0.04, D.BX + 2.15, D.BY + 2.15, D.BZT + 0.04] },
  ...D.BTNS.map((b) => ({
    name: 'btn_' + b.id, f: (x, y, z) => button(b, x, y, z), h: 0.009,
    bbox: [b.x - b.r - 0.03, b.y - b.r - 0.03, D.WELL_FLOOR - 0.02, b.x + b.r + 0.03, b.y + b.r + 0.03, b.zs + D.BTN_PROUD + 0.03],
  })),
  ...D.SCREWS.map(([sx, sy], i) => ({
    name: 'screw_' + i, f: (x, y, z) => screw(i, x, y, z), h: 0.0045, lock: false,
    bbox: [sx - 0.23, sy - 0.23, SCREW_Z[i] + D.SCREW_DEPTH - D.HEAD_H - 0.03, sx + 0.23, sy + 0.23, SCREW_Z[i] + D.SCREW_DEPTH + 0.08],
  })),
];

const OCCLUDERS = [...PARTS.map((p) => ({ f: p.f, bbox: p.bbox })), { f: lcdModule, bbox: [D.BX - 1.8, D.BY - 1.8, D.BZB, D.BX + 1.8, D.BY + 1.8, D.LCD_Z] }];
function boxDist(b, x, y, z) {
  const dx = max(b[0] - x, 0, x - b[3]), dy = max(b[1] - y, 0, y - b[4]), dz = max(b[2] - z, 0, z - b[5]);
  return sqrt(dx * dx + dy * dy + dz * dz);
}
export function sceneSDF(x, y, z) {
  let best = 1e9;
  for (let i = 0; i < OCCLUDERS.length; i++) {
    const o = OCCLUDERS[i];
    if (boxDist(o.bbox, x, y, z) >= best) continue;
    const d = o.f(x, y, z);
    if (d < best) best = d;
  }
  return best;
}

export function runtimeDims() {
  return {
    ...DIMS,
    BTNS: D.BTNS.map((b) => ({ ...b })),
    HOLE,
    SCREW_Z, DOOR_ZS, SPEAKERS,
  };
}
