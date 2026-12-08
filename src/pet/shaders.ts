import { LIGHT, MOUND_C, MOUND_R, PALETTE, PEBBLE, PEBBLE_C, RES, INK_DAY, INK_NIGHT } from './world';
import type { Vector3 } from 'three';

const f = (n: number) => (Number.isInteger(n) ? n.toFixed(1) : n.toFixed(5));
const v3 = (v: Vector3) => `vec3(${f(v.x)}, ${f(v.y)}, ${f(v.z)})`;
const rgb = (c: number[]) => `vec3(${f(c[0] / 255)}, ${f(c[1] / 255)}, ${f(c[2] / 255)})`;

const names = Object.keys(PALETTE);
const palDay = names.flatMap((k) => [rgb(PALETTE[k][0]), rgb(PALETTE[k][1])]);
const palNight = names.flatMap((k) => [rgb(PALETTE[k][2]), rgb(PALETTE[k][3])]);
const matDefs = names.map((k, i) => `const int M_${k.toUpperCase()} = ${i};`).join('\n');

export const VERT = `
out vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const COMMON = `
#define PI 3.14159265
#define TAU 6.2831853
const float RES = ${f(RES)};
const float ID_PAPER = 0.0, ID_MOUND = 1.0, ID_TUFT = 2.0, ID_PEBBLE = 3.0, ID_BERRY = 4.0, ID_LEAF = 5.0, ID_BALL = 6.0;
const float ID_SHELL = 7.0;
const float ID_BODY = 10.0, ID_BELLY = 11.0, ID_FOOTL = 12.0, ID_FOOTR = 13.0, ID_ARML = 14.0, ID_ARMR = 15.0;
const float ID_HORNL = 16.0, ID_HORNR = 17.0, ID_TAIL = 18.0, ID_EGG = 19.0;
${matDefs}
const vec3 PAL_D[${palDay.length}] = vec3[](${palDay.join(', ')});
const vec3 PAL_N[${palNight.length}] = vec3[](${palNight.join(', ')});
uniform float uNight;
vec3 pal(int m, float tone) {
  vec3 d = mix(PAL_D[m * 2 + 1], PAL_D[m * 2], tone);
  vec3 n = mix(PAL_N[m * 2 + 1], PAL_N[m * 2], tone);
  return mix(d, n, uNight);
}
float dot2(vec2 v) { return dot(v, v); }
bool nonFinite(float x) { return (floatBitsToUint(x) & 0x7f800000u) == 0x7f800000u; }
bool nonFinite(vec3 v) { return nonFinite(v.x) || nonFinite(v.y) || nonFinite(v.z); }
mat2 rot2(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
float sdSeg(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h);
}
`;

export const MARCH_FRAG = `
${COMMON}
in vec2 vUv;
layout(location = 0) out vec4 oCol;
layout(location = 1) out vec4 oAux;

uniform vec3 uCamPos, uCamR, uCamU, uCamF;
uniform float uTanHalf, uPix;
uniform mat4 uCreInv;
uniform vec4 uCreBound;
uniform vec4 uBody;
uniform vec3 uHornL, uHornR;
uniform vec3 uArmL, uArmR;
uniform vec3 uTailDir;
uniform vec4 uFootL, uFootR;
uniform vec4 uEye;
uniform vec4 uEye2;
uniform vec4 uMouth;
uniform vec4 uFace;
uniform vec4 uEgg;
uniform vec4 uShadow;
uniform vec4 uBerry;
uniform vec4 uBerryB;
uniform vec4 uBall;
uniform mat3 uBallRot;
uniform vec4 uTuft[4];
uniform vec4 uNear[5];
uniform mat4 uCapInv, uCupInv;
uniform vec4 uShell;
uniform vec4 uShellBound;

const vec3 LIGHT = ${v3(LIGHT)};
const vec3 MOUND_C = ${v3(MOUND_C)};
const vec3 MOUND_R = ${v3(MOUND_R)};
const vec3 PEB_C = ${v3(PEBBLE_C)};
const vec3 PEB_R = ${v3(PEBBLE.r)};
const vec3 BOX_MIN = vec3(-1.6, -0.01, -1.1);
const vec3 BOX_MAX = vec3(1.6, 2.6, 1.1);

const float BODY_CY = 0.34;
const vec3 BODY_R = vec3(0.34, 0.30, 0.32);
const vec3 BELLY_DIR = vec3(0.0, -0.62, 0.785);
const float BELLY_COS = 0.9;
const float BELLY_SIN = 0.436;
const float EGG_CY = 0.27;
const vec3 EGG_R = vec3(0.215, 0.28, 0.215);

float sdEllipsoid(vec3 p, vec3 r) { float k0 = length(p / r); float k1 = length(p / (r * r)); return k0 * (k0 - 1.0) / max(k1, 1e-4); }
float sdTaper(vec3 p, vec3 a, vec3 b, float ra, float rb) {
  vec3 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h) - mix(ra, rb, h);
}
float groundY(vec2 xz) {
  vec2 k = xz / MOUND_R.xz;
  return max(0.0, MOUND_C.y + MOUND_R.y * sqrt(max(1.0 - dot(k, k), 0.0)));
}
vec2 boxHit(vec3 ro, vec3 rd) {
  vec3 inv = 1.0 / rd;
  vec3 t0 = (BOX_MIN - ro) * inv, t1 = (BOX_MAX - ro) * inv;
  vec3 lo = min(t0, t1), hi = max(t0, t1);
  return vec2(max(max(lo.x, lo.y), lo.z), min(min(hi.x, hi.y), hi.z));
}
float sphEntry(vec3 ro, vec3 rd, vec3 c, float r) {
  vec3 oc = ro - c;
  float b = dot(oc, rd), h = b * b - dot(oc, oc) + r * r;
  return h < 0.0 ? 1e4 : -b - sqrt(h);
}
float ellEntry(vec3 ro, vec3 rd, vec3 c, vec3 R) {
  vec3 o = (ro - c) / R, d = rd / R;
  float a = dot(d, d), b = dot(o, d), h = b * b - a * (dot(o, o) - 1.0);
  return h < 0.0 ? 1e4 : (-b - sqrt(h)) / a;
}
float moundHit(vec3 ro, vec3 rd) {
  vec3 o = (ro - MOUND_C) / MOUND_R, d = rd / MOUND_R;
  float a = dot(d, d), b = dot(o, d), c = dot(o, o) - 1.0;
  float h = b * b - a * c;
  if (h < 0.0) return 1e4;
  float t = (-b - sqrt(h)) / a;
  return (t > 0.0 && ro.y + rd.y * t >= 0.0) ? t : 1e4;
}

float gSq, gSqI, gDs;
float gGA, gGB;
vec3 toRef(vec3 q) { return vec3(q.x / gSqI, q.y / gSq, q.z / gSqI); }

float sdBody(vec3 r) {
  vec3 b = r - vec3(0.0, BODY_CY, 0.0);
  float w = 1.0 - 0.08 * clamp(b.y / BODY_R.y, -1.0, 1.0);
  b.xz /= w;
  return sdEllipsoid(b, BODY_R) * 0.9;
}

float sdEgg(vec3 r) {
  vec3 e = r - vec3(0.0, EGG_CY, 0.0);
  e.xz /= 1.0 - 0.13 * clamp(e.y / EGG_R.y, -1.0, 1.0);
  return sdEllipsoid(e, EGG_R) * 0.85;
}

float creMap(vec3 p, out float id) {
  vec3 q = (uCreInv * vec4(p, 1.0)).xyz;
  vec3 r = toRef(q);
  float S = uBody.y;
  if (uEgg.x > 0.5) { id = ID_EGG; gGA = sdEgg(r) * gDs * S; gGB = 1e3; return gGA; }
  float d = sdBody(r) * gDs;
  float dBody = d, dl = 1e3;
  id = ID_BODY;
  float sx = r.x >= 0.0 ? 1.0 : -1.0;
  vec3 m = vec3(abs(r.x), r.y, r.z);
  {
    const vec3 sh = vec3(0.28, 0.25, 0.04);
    float da = sdTaper(m, sh, sh + (sx > 0.0 ? uArmL : uArmR) * 0.085, 0.045, 0.038) * gDs;
    dl = min(dl, da);
    if (da < d) { d = da; id = sx > 0.0 ? ID_ARML : ID_ARMR; }
  }
  {
    const vec3 hb = vec3(0.12, 0.555, 0.02);
    float dh = sdTaper(m, hb, hb + (sx > 0.0 ? uHornL : uHornR) * 0.1, 0.058, 0.045) * gDs;
    dl = min(dl, dh);
    if (dh < d) { d = dh; id = sx > 0.0 ? ID_HORNL : ID_HORNR; }
  }
  {
    const vec3 ta = vec3(0.0, 0.17, -0.25);
    float dt = sdTaper(r, ta, ta + uTailDir * 0.11, 0.058, 0.032) * gDs;
    dl = min(dl, dt);
    if (dt < d) { d = dt; id = ID_TAIL; }
  }
  {
    float fx = q.x >= 0.0 ? 1.0 : -1.0;
    vec3 fq = vec3(abs(q.x), q.y, q.z);
    vec4 F = fx > 0.0 ? uFootL : uFootR;
    vec3 fp = fq - vec3(0.15, 0.07 + F.x, 0.1 + F.y);
    fp.xz = mat2(0.95534, 0.29552, -0.29552, 0.95534) * fp.xz;
    fp.yz = mat2(F.z, -F.w, F.w, F.z) * fp.yz;
    float df = sdEllipsoid(fp, vec3(0.088, 0.07, 0.108)) * 0.9;
    dl = min(dl, df);
    if (df < d) { d = df; id = fx > 0.0 ? ID_FOOTL : ID_FOOTR; }
  }
  gGA = dBody * S;
  gGB = dl * S;
  return d * S;
}
float creDist(vec3 p, out float id) {
  id = ID_BODY;
  float db = length(p - uCreBound.xyz) - uCreBound.w;
  if (db > 0.04) { gGA = gGB = db; return db; }
  return creMap(p, id);
}
vec3 creNormal(vec3 p) {
  const vec2 k = vec2(1.0, -1.0);
  const float h = 0.0012;
  float i;
  return normalize(k.xyy * creMap(p + k.xyy * h, i) + k.yyx * creMap(p + k.yyx * h, i) +
                   k.yxy * creMap(p + k.yxy * h, i) + k.xxx * creMap(p + k.xxx * h, i));
}

float berryMap(vec3 p, out float id) {
  id = ID_BERRY;
  gGA = gGB = 1e3;
  if (uBerry.w <= 0.0) return 1e3;
  vec3 b = (p - uBerry.xyz) / uBerry.w;
  float bound = length(b - vec3(0.0, 0.08, 0.0)) - 0.13;
  if (bound > 0.05) { gGA = gGB = bound * uBerry.w; return gGA; }
  float sq = uBerryB.y, si = 1.0 / sqrt(sq);
  b = vec3(b.x / si, b.y / sq, b.z / si);
  float d = length(b - vec3(0.0, 0.07, 0.0)) - 0.07;
  vec2 bd = vec2(sin(uBerryB.z), cos(uBerryB.z));
  vec2 bs = vec2(bd.y, -bd.x);
  if (uBerryB.x > 0.5) d = max(d, 0.045 - length(b - vec3(bd.x * 0.07 + bs.x * 0.02, 0.105, bd.y * 0.07 + bs.y * 0.02)));
  if (uBerryB.x > 1.5) d = max(d, 0.05 - length(b - vec3(bd.x * 0.07 - bs.x * 0.035, 0.045, bd.y * 0.07 - bs.y * 0.035)));
  vec3 l = b - vec3(0.0, 0.14, 0.0);
  l.xy = rot2(-0.45) * l.xy;
  float dl = sdEllipsoid(l - vec3(0.03, 0.0, 0.0), vec3(0.038, 0.012, 0.022));
  float k = uBerry.w * min(sq, si) * 0.9;
  gGA = d * k;
  gGB = dl * k;
  if (dl < d) { d = dl; id = ID_LEAF; }
  return d * k;
}
float berryDist(vec3 p) { float i; return berryMap(p, i); }
vec3 berryNormal(vec3 p) {
  const vec2 k = vec2(1.0, -1.0);
  const float h = 0.0012;
  return normalize(k.xyy * berryDist(p + k.xyy * h) + k.yyx * berryDist(p + k.yyx * h) +
                   k.yxy * berryDist(p + k.yxy * h) + k.xxx * berryDist(p + k.xxx * h));
}
float ballDist(vec3 p) { return uBall.w > 0.0 ? length(p - uBall.xyz) - uBall.w : 1e3; }
float pebbleDist(vec3 p) { return sdEllipsoid(p - PEB_C, PEB_R); }

float crackZig(vec3 e) {
  float ph = atan(e.x, e.z + 1e-6);
  float tri = abs(fract(ph * 7.0 / PI) - 0.5) * 2.0;
  return 0.025 + 0.045 * (tri - 0.5);
}
float shellPiece(vec3 q, float top) {
  vec3 e = q - vec3(0.0, EGG_CY, 0.0);
  float d = abs(sdEgg(q)) - 0.011;
  float cut = (e.y - crackZig(e)) / 1.3;
  return max(d, top > 0.5 ? -cut : cut);
}
float shellDist(vec3 p) {
  if (uShell.x < 0.5) return 1e3;
  vec3 qa = (uCapInv * vec4(p, 1.0)).xyz, qb = (uCupInv * vec4(p, 1.0)).xyz;
  return min(shellPiece(qa, 1.0), shellPiece(qb, 0.0)) * uShell.y;
}
vec3 shellNormal(vec3 p) {
  const vec2 k = vec2(1.0, -1.0);
  const float h = 0.0008;
  return normalize(k.xyy * shellDist(p + k.xyy * h) + k.yyx * shellDist(p + k.yyx * h) +
                   k.yxy * shellDist(p + k.yxy * h) + k.xxx * shellDist(p + k.xxx * h));
}

float pen(float d, float w, float aa) { return smoothstep(w + aa, w - aa, d); }
float fill(float d, float aa) { return smoothstep(aa, -aa, d); }
float sdArc(vec2 p, float w, float h) {
  float x = clamp(p.x, -w, w);
  float y = h * (1.0 - (x / w) * (x / w));
  float s = -2.0 * h * x / (w * w);
  float dx = abs(p.x) - w;
  return dx > 0.0 ? length(vec2(dx, p.y)) : abs(p.y - y) / sqrt(1.0 + s * s);
}
float sdOval(vec2 p, vec2 s) { return (length(p / s) - 1.0) * min(s.x, s.y); }

vec2 paintEye(vec2 e, float side, float aa) {
  float open = uEye.x, mode = uEye.y, lid = uEye2.x;
  vec2 sz = vec2(0.047, 0.066) * uEye2.y;
  float pw = 0.0058;
  if (mode < 0.5) {
    if (open > 0.3) {
      vec2 s2 = vec2(sz.x, sz.y * open);
      float d = sdOval(e, s2);
      float cut = s2.y * (1.0 - 1.7 * lid);
      float tilt = -0.6 * side * lid, bow = 0.6 * lid / sz.x;
      float le = e.y - cut - tilt * e.x + bow * e.x * e.x;
      float sl = tilt - 2.0 * bow * e.x;
      float lg = sqrt(1.0 + sl * sl);
      d = max(d, le / lg);
      float ink = fill(d, aa);
      float heavy = smoothstep(0.4, 0.6, lid);
      if (lid > 0.02) {
        float xo = e.x * side;
        float span = max(xo - sz.x * 1.25, -xo - sz.x * 0.95);
        ink = max(ink, pen(max(abs(le - 0.002) / lg, span), pw * mix(0.85, 1.15, heavy), aa));
        if (heavy > 0.0) ink = max(ink, heavy * pen(sdArc(e - vec2(0.12 * side * sz.x, -s2.y * 1.18), sz.x * 0.62, -sz.y * 0.14), pw * 0.6, aa));
      }
      vec2 gc = vec2(-0.32 * sz.x, min(0.4 * s2.y, cut - 0.45 * sz.x));
      float gl = fill(length(e - gc) - 0.36 * sz.x * (1.0 - 0.45 * heavy), aa) * step(0.55, open) * fill(d + 0.006, aa);
      return vec2(ink, gl);
    }
    return vec2(pen(sdArc(e - vec2(0.0, 0.004), sz.x * 0.95, -0.012), pw, aa), 0.0);
  }
  if (mode < 1.5) return vec2(pen(sdArc(e - vec2(0.0, -0.35 * sz.y), sz.x * 1.02, sz.y * 0.75), pw, aa), 0.0);
  if (mode < 2.5) return vec2(pen(sdArc(e - vec2(0.0, 0.05 * sz.y), sz.x * 1.0, -sz.y * 0.42), pw, aa), 0.0);
  if (mode < 3.5) {
    float r = length(e);
    float a = atan(e.y, e.x * side + 1e-6) + uEye2.z;
    float pitch = sz.y * 0.5;
    float s = r / pitch - a / TAU;
    float d = abs(s - floor(s + 0.5)) * pitch;
    return vec2(pen(d, pw * 0.85, aa) * fill(r - sz.y * 0.95, aa), 0.0);
  }
  vec2 q = vec2(e.x * side, e.y);
  float d = min(sdSeg(q, vec2(0.75 * sz.x, 0.55 * sz.y), vec2(-0.6 * sz.x, 0.0)),
                sdSeg(q, vec2(-0.6 * sz.x, 0.0), vec2(0.75 * sz.x, -0.55 * sz.y)));
  return vec2(pen(d, pw, aa), 0.0);
}

vec2 paintMouth(vec2 m, float aa) {
  float open = uMouth.x, curve = uMouth.y, hw = 0.036 * uMouth.z;
  if (open < 0.08) {
    float h = -curve * 0.011;
    return vec2(pen(sdArc(m - vec2(0.0, -h * 0.5), hw, h), 0.0046, aa), 0.0);
  }
  vec2 s = vec2(hw * (0.7 + 0.25 * open), 0.01 + 0.034 * open);
  vec2 c = m - vec2(0.0, -s.y * 0.55);
  float d = sdOval(c, s);
  float ink = fill(d, aa);
  float tg = fill(sdOval(c - vec2(0.0, -s.y * 0.72), vec2(s.x * 0.72, s.y * 0.5)), aa) * fill(d + 0.0045, aa);
  return vec2(ink, tg * uMouth.w);
}

float cel(vec3 n, vec3 rd, float fp, float th) {
  float nv = max(abs(dot(n, rd)), 0.25);
  float w = fp * 1.6 / nv;
  return smoothstep(th - w, th + w, dot(n, LIGHT));
}

float blob(vec3 P, vec2 c, vec2 r, float aa) {
  return fill((length((P.xz - c) / r) - 1.0) * min(r.x, r.y), aa);
}
float shadows(vec3 P, float aa) {
  float s = blob(P, uShadow.xy, uShadow.zw, aa);
  if (uBerry.w > 0.0) {
    float k = clamp(1.0 - (uBerry.y - groundY(uBerry.xz)) * 1.4, 0.25, 1.0);
    s = max(s, blob(P, uBerry.xz + vec2(0.02, -0.01), vec2(0.072, 0.06) * k * uBerry.w, aa));
  }
  if (uBall.w > 0.0) {
    float k = clamp(1.0 - (uBall.y - uBall.w - groundY(uBall.xz)) * 1.2, 0.25, 1.0);
    s = max(s, blob(P, uBall.xz + vec2(0.025, -0.015), vec2(uBall.w * 0.95, uBall.w * 0.8) * k, aa));
  }
  return s;
}

void paintEgg(vec3 r, float tone, float aa, float crack, out vec3 col) {
  col = pal(M_EGG, tone);
  vec3 e = r - vec3(0.0, EGG_CY, 0.0);
  vec3 u = normalize(e / EGG_R);
  const vec3 SPK[8] = vec3[](vec3(0.42, 0.55, 0.72), vec3(-0.35, 0.2, 0.92), vec3(0.15, -0.3, 0.94), vec3(0.85, -0.1, 0.5),
                             vec3(-0.8, 0.45, 0.4), vec3(-0.25, 0.85, 0.45), vec3(0.6, 0.15, -0.78), vec3(-0.6, -0.35, -0.7));
  const float SPR[8] = float[](0.17, 0.12, 0.14, 0.11, 0.15, 0.1, 0.16, 0.13);
  float sp = 0.0;
  for (int i = 0; i < 8; i++) sp = max(sp, fill((length(u - normalize(SPK[i])) - SPR[i]) * 0.22, aa));
  col = mix(col, pal(M_BODY, tone), sp * (1.0 - uNight));
  if (crack > 0.0) {
    float ph = atan(e.x, e.z + 1e-6);
    float tri = abs(fract(ph * 7.0 / PI) - 0.5) * 2.0;
    float zig = 0.025 + 0.045 * (tri - 0.5);
    float d = abs(e.y - zig) / 1.3;
    d = max(d, (abs(ph) - crack * PI) * 0.21);
    col = mix(col, pal(M_INK, 1.0), pen(d, 0.006, aa));
  }
}

void shadeCreature(vec3 P, vec3 rd, float fp, float pid, out vec3 col, out float id) {
  vec3 n = creNormal(P);
  float nv = max(abs(dot(n, rd)), 0.3);
  float aa = fp * 0.5 / nv / uBody.y;
  float tone = cel(n, rd, fp, 0.02);
  vec3 r = toRef((uCreInv * vec4(P, 1.0)).xyz);
  id = pid;
  if (pid == ID_EGG) { paintEgg(r, tone, aa, uEgg.y, col); return; }
  int m = M_BODY;
  if (pid == ID_FOOTL || pid == ID_FOOTR) m = M_FEET;
  else if (pid == ID_HORNL || pid == ID_HORNR) m = M_HORN;
  col = pal(m, tone);
  if (pid != ID_BODY) return;
  vec3 b = r - vec3(0.0, BODY_CY, 0.0);
  vec3 u = normalize(b / BODY_R);
  float bel = fill(-(dot(u, normalize(BELLY_DIR)) - BELLY_COS) * BODY_R.y / BELLY_SIN, aa);
  if (bel > 0.5) id = ID_BELLY;
  col = mix(col, pal(M_BELLY, tone), bel);
  if (r.z <= 0.0) return;
  vec2 fc = r.xy - vec2(0.0, BODY_CY);
  float side = fc.x >= 0.0 ? 1.0 : -1.0;
  vec2 g = vec2(uEye.z * 0.03, uEye.w * 0.022);
  vec2 cs = vec2(0.046, 0.026) * (1.0 + 0.25 * uFace.x);
  float ch = fill(sdOval(vec2(abs(fc.x) - 0.205, fc.y + 0.028) - g * vec2(side * 0.3, 0.3), cs), aa);
  col = mix(col, pal(M_CHEEK, tone), ch);
  vec2 ey = paintEye(vec2(fc.x - side * 0.118, fc.y - 0.07) - g, side, aa);
  col = mix(col, pal(M_INK, 1.0), ey.x);
  col = mix(col, pal(M_GLINT, 1.0), ey.y);
  vec2 mo = paintMouth(fc - vec2(g.x * 0.55, -0.028 + g.y * 0.4), aa);
  col = mix(col, pal(M_INK, 1.0), mo.x);
  col = mix(col, pal(M_TONGUE, 1.0), mo.y);
}

void shadeShell(vec3 P, vec3 rd, float fp, out vec3 col) {
  vec3 n = shellNormal(P);
  float nv = max(abs(dot(n, rd)), 0.3);
  float aa = fp * 0.5 / nv / max(uShell.y, 0.05);
  vec3 qa = (uCapInv * vec4(P, 1.0)).xyz, qb = (uCupInv * vec4(P, 1.0)).xyz;
  vec3 q = shellPiece(qa, 1.0) < shellPiece(qb, 0.0) ? qa : qb;
  float tone = cel(n, rd, fp, 0.05);
  if (sdEgg(q) < 0.0) col = pal(M_EGG, 0.0);
  else paintEgg(q, tone, aa, 0.0, col);
}

float tuftDist(vec2 p, float s) {
  p /= s;
  float d = sdSeg(p, vec2(-3.5, 0.0), vec2(-11.0, 13.0)) - mix(1.5, 0.7, clamp(p.y / 13.0, 0.0, 1.0));
  d = min(d, sdSeg(p, vec2(0.0, 0.0), vec2(1.5, 19.0)) - mix(1.6, 0.7, clamp(p.y / 19.0, 0.0, 1.0)));
  d = min(d, sdSeg(p, vec2(3.5, 0.0), vec2(11.5, 11.0)) - mix(1.5, 0.7, clamp(p.y / 11.0, 0.0, 1.0)));
  return d * s;
}

void main() {
  gSq = uBody.x; gSqI = 1.0 / sqrt(gSq); gDs = min(gSq, gSqI);
  vec2 ndc = vUv * 2.0 - 1.0;
  vec3 ro = uCamPos;
  vec3 rd = normalize(uCamF + uTanHalf * (ndc.x * uCamR + ndc.y * uCamU));

  float tPaper = rd.y < 0.0 ? -ro.y / rd.y : 1e4;
  float tMound = moundHit(ro, rd);
  bool hitsMound = tMound < tPaper;
  float tEnd = min(tPaper, tMound);
  vec2 bx = boxHit(ro, rd);
  float t = max(bx.x, 0.0);
  float tStop = min(tEnd, bx.y);

  vec2 px = gl_FragCoord.xy;
  bool nC = length(px - uNear[0].xy) < uNear[0].z, nB = length(px - uNear[1].xy) < uNear[1].z;
  bool nBa = length(px - uNear[2].xy) < uNear[2].z, nP = length(px - uNear[3].xy) < uNear[3].z;
  bool nS = length(px - uNear[4].xy) < uNear[4].z;
  float t0 = 1e4;
  if (nC) t0 = min(t0, sphEntry(ro, rd, uCreBound.xyz, uCreBound.w + 0.03));
  if (nB) t0 = min(t0, sphEntry(ro, rd, uBerry.xyz + vec3(0.0, 0.08 * uBerry.w, 0.0), 0.16 * uBerry.w));
  if (nBa) t0 = min(t0, sphEntry(ro, rd, uBall.xyz, uBall.w + 0.03));
  if (nP) t0 = min(t0, sphEntry(ro, rd, PEB_C, 0.1));
  if (nS) t0 = min(t0, sphEntry(ro, rd, uShellBound.xyz, uShellBound.w));
  if (!hitsMound) t0 = min(t0, ellEntry(ro, rd, MOUND_C, MOUND_R * 1.06 + 0.03));
  t = max(t, t0);

  float mC = 1e3, mB = 1e3, mBa = 1e3, mP = 1e3, mS = 1e3, mM = 1e3, tC = 1e4;
  float mCA = 1e3, mCB = 1e3, mBA = 1e3, mBB = 1e3;
  float hitId = -1.0;
  float lastD = 1e3, lastId = -1.0;
  if (t < tStop) {
    for (int i = 0; i < 72; i++) {
      vec3 p = ro + rd * t;
      float ifp = 1.0 / (t * uPix);
      float cid = ID_BODY, bid = ID_BERRY;
      gGA = gGB = 1e3;
      float dC = nC ? creDist(p, cid) : 1e3;
      mCA = min(mCA, gGA * ifp); mCB = min(mCB, gGB * ifp);
      gGA = gGB = 1e3;
      float dB = nB ? berryMap(p, bid) : 1e3;
      mBA = min(mBA, gGA * ifp); mBB = min(mBB, gGB * ifp);
      float dBa = nBa ? ballDist(p) : 1e3;
      float dP = nP ? pebbleDist(p) : 1e3;
      float dS = nS ? shellDist(p) : 1e3;
      float dO = min(min(min(dC, dB), min(dBa, dP)), dS);
      if (dC * ifp < mC) { mC = dC * ifp; tC = t; }
      mB = min(mB, dB * ifp); mBa = min(mBa, dBa * ifp); mP = min(mP, dP * ifp); mS = min(mS, dS * ifp);
      float d = dO;
      if (!hitsMound) { float dM = sdEllipsoid(p - MOUND_C, MOUND_R); mM = min(mM, dM * ifp); d = min(d, max(dM, 0.0)); }
      lastD = dO * ifp;
      lastId = dO == dC ? cid : dO == dB ? bid : dO == dBa ? ID_BALL : dO == dP ? ID_PEBBLE : ID_SHELL;
      if (dO * ifp < 0.3) { hitId = lastId; break; }
      t += max(d, 0.35 / ifp);
      if (t >= tStop) break;
    }
  }
  if (hitId < 0.0 && lastD < 1.5 && t < tStop) hitId = lastId;
  if (hitId < 0.0) {
    t = tEnd;
    hitId = hitsMound ? ID_MOUND : ID_PAPER;
    vec3 p = ro + rd * t;
    float ifp = 1.0 / (t * uPix), cid, bid;
    if (nC) { float dC = creDist(p, cid) * ifp; if (dC < mC) { mC = dC; tC = t; } }
    if (nB) mB = min(mB, berryMap(p, bid) * ifp);
    if (nBa) mBa = min(mBa, ballDist(p) * ifp);
    if (nP) mP = min(mP, pebbleDist(p) * ifp);
    if (nS) mS = min(mS, shellDist(p) * ifp);
    if (!hitsMound) mM = min(mM, max(sdEllipsoid(p - MOUND_C, MOUND_R), 0.0) * ifp);
  }

  vec3 P = ro + rd * t;
  float fp = t * uPix;
  vec3 col;
  float id = hitId;
  if (hitId == ID_PAPER || hitId == ID_MOUND) {
    vec3 n = hitId == ID_MOUND ? normalize((P - MOUND_C) / (MOUND_R * MOUND_R)) : vec3(0.0, 1.0, 0.0);
    float aa = fp * 0.5 / max(abs(dot(n, rd)), 0.3);
    float sh = shadows(P, aa);
    if (hitId == ID_MOUND) col = pal(M_MOUND, cel(n, rd, fp, -0.2) * (1.0 - sh));
    else col = mix(pal(M_PAPER, 1.0), pal(M_MOUND, 0.0) * 0.25 + pal(M_PAPER, 1.0) * 0.75, sh);
  } else if (hitId == ID_PEBBLE) {
    vec3 n = normalize((P - PEB_C) / (PEB_R * PEB_R));
    float aa = fp * 0.5 / max(abs(dot(n, rd)), 0.3);
    col = pal(M_PEBBLE, cel(n, rd, fp, 0.25) * (1.0 - shadows(P, aa)));
  } else if (hitId == ID_BERRY || hitId == ID_LEAF) {
    vec3 n = berryNormal(P);
    col = pal(hitId == ID_LEAF ? M_LEAF : M_BERRY, cel(n, rd, fp, 0.15));
  } else if (hitId == ID_BALL) {
    vec3 n = normalize(P - uBall.xyz);
    float aa = fp * 0.5 / max(abs(dot(n, rd)), 0.3) / uBall.w;
    vec3 l = transpose(uBallRot) * n;
    float band = abs(l.y);
    float teal = max(fill(band - 0.3, aa), fill(0.78 - band, aa));
    float tone = cel(n, rd, fp, 0.1);
    col = mix(pal(M_BALLCREAM, tone), pal(M_BALLTEAL, tone), teal);
  } else if (hitId == ID_SHELL) {
    shadeShell(P, rd, fp, col);
  } else {
    shadeCreature(P, rd, fp, hitId, col, id);
  }

  float tuftOver = 0.0, tuftNearC = 0.0;
  for (int i = 0; i < 4; i++) {
    vec4 T = uTuft[i];
    if (T.z > t + 0.02) continue;
    float cov = fill(tuftDist(gl_FragCoord.xy - T.xy, T.w), 0.5);
    if (cov > 0.0) {
      col = mix(col, pal(M_TUFT, 1.0), cov);
      if (cov > 0.5) { id = ID_TUFT; tuftOver = 1.0; if (T.z < tC) tuftNearC = 1.0; }
    }
  }

  const float W_REF = 3.5, W_MOUND = 2.4;
  float hitFig = id >= 10.0 ? 1.0 : (id == ID_BERRY || id == ID_LEAF) ? 2.0 : id == ID_BALL ? 3.0 : id == ID_PEBBLE ? 4.0 : id == ID_SHELL ? 5.0 : 0.0;
  float mm = 1e3;
  if (hitFig != 5.0) mm = min(mm, mS);
  float inner = 1e3;
  if (id == ID_BODY || id == ID_BELLY) inner = mCB;
  else if (id >= 12.0 && id <= 18.0) inner = mCA;
  else if (id == ID_BERRY) inner = mBB;
  else if (id == ID_LEAF) inner = mBA;
  if (hitFig != 1.0 && tuftNearC < 0.5) mm = min(mm, mC);
  if (hitFig != 2.0) mm = min(mm, mB);
  if (hitFig != 3.0) mm = min(mm, mBa);
  if (hitFig != 4.0) mm = min(mm, mP);
  if (hitId == ID_PAPER && tuftOver < 0.5) mm = min(mm, mM + (W_REF - W_MOUND));

  if (nonFinite(col)) col = pal(M_PAPER, 1.0);
  oCol = vec4(clamp(col, 0.0, 1.0), 1.0);
  if (nonFinite(vec3(id, mm, inner))) { id = ID_PAPER; mm = 16.0; inner = 8.0; }
  oAux = vec4(id / 255.0, clamp(mm / 16.0, 0.0, 1.0), clamp(inner / 8.0, 0.0, 1.0), 1.0);
}
`;

export const COMPOSITE_FRAG = `
${COMMON}
in vec2 vUv;
layout(location = 0) out vec4 oCol;
uniform sampler2D tCol, tAux;
uniform vec4 uHearts[3];
uniform vec4 uBubble;
uniform vec4 uDizzy;
uniform vec4 uBurst;

const vec3 INK_D = ${rgb(INK_DAY)};
const vec3 INK_N = ${rgb(INK_NIGHT)};
const float W_REF = 3.5;
const float W_IN = 1.5;

float figOf(float id) { return id >= 10.0 ? 1.0 : (id == ID_BERRY || id == ID_LEAF) ? 2.0 : id == ID_BALL ? 3.0 : id == ID_PEBBLE ? 4.0 : id == ID_SHELL ? 5.0 : 0.0; }
float partGroup(float id) {
  if (id == ID_BODY || id == ID_BELLY || id == ID_BERRY) return 0.0;
  if ((id >= 12.0 && id <= 18.0) || id == ID_LEAF) return 1.0;
  return -1.0;
}
float sdHeart(vec2 p) {
  p.x = abs(p.x);
  if (p.y + p.x > 1.0) return sqrt(dot2(p - vec2(0.25, 0.75))) - sqrt(2.0) / 4.0;
  return sqrt(min(dot2(p - vec2(0.0, 1.0)), dot2(p - 0.5 * max(p.x + p.y, 0.0)))) * sign(p.x - p.y);
}
vec3 srgbToLinear(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
}
float sdTri(vec2 p, vec2 p0, vec2 p1, vec2 p2) {
  vec2 e0 = p1 - p0, e1 = p2 - p1, e2 = p0 - p2;
  vec2 v0 = p - p0, v1 = p - p1, v2 = p - p2;
  vec2 pq0 = v0 - e0 * clamp(dot(v0, e0) / dot(e0, e0), 0.0, 1.0);
  vec2 pq1 = v1 - e1 * clamp(dot(v1, e1) / dot(e1, e1), 0.0, 1.0);
  vec2 pq2 = v2 - e2 * clamp(dot(v2, e2) / dot(e2, e2), 0.0, 1.0);
  float s = sign(e0.x * e2.y - e0.y * e2.x);
  vec2 d = min(min(vec2(dot(pq0, pq0), s * (v0.x * e0.y - v0.y * e0.x)),
                   vec2(dot(pq1, pq1), s * (v1.x * e1.y - v1.y * e1.x))),
                   vec2(dot(pq2, pq2), s * (v2.x * e2.y - v2.y * e2.x)));
  return -sqrt(d.x) * sign(d.y);
}
void inked(inout vec3 col, float d, vec3 fillC, vec3 ink, float rim) {
  col = mix(col, ink, smoothstep(0.5, -0.5, d));
  col = mix(col, fillC, smoothstep(0.5, -0.5, d + rim));
}

void main() {
  ivec2 ip = ivec2(gl_FragCoord.xy);
  vec2 px = gl_FragCoord.xy;
  vec3 col = texelFetch(tCol, ip, 0).rgb;
  vec3 a = texelFetch(tAux, ip, 0).rgb;
  float id = floor(a.x * 255.0 + 0.5);
  float fig = figOf(id);
  float grp = partGroup(id);
  float ink = clamp(W_REF + 0.5 - a.y * 16.0, 0.0, 1.0);
  if (grp >= 0.0) ink = max(ink, clamp(W_IN + 0.5 - a.z * 8.0, 0.0, 1.0));
  ivec2 nb[4] = ivec2[4](ivec2(1, 0), ivec2(-1, 0), ivec2(0, 1), ivec2(0, -1));
  for (int i = 0; i < 4; i++) {
    ivec2 q = clamp(ip + nb[i], ivec2(0), ivec2(int(RES) - 1));
    vec3 an = texelFetch(tAux, q, 0).rgb;
    float idn = floor(an.x * 255.0 + 0.5);
    float fn = figOf(idn);
    float mn = an.y * 16.0;
    if (fig > 0.5 && fn != fig && mn < 1.5) ink = max(ink, clamp(mn, 0.0, 1.0));
    if (id == ID_MOUND && idn == ID_PAPER && mn < 2.6) ink = max(ink, clamp(mn - 1.1, 0.0, 1.0));
    float gn = partGroup(idn);
    if (grp >= 0.0 && fn == fig && gn >= 0.0 && gn != grp) {
      float mi = an.z * 8.0;
      if (mi < 1.5) ink = max(ink, clamp(mi, 0.0, 1.0));
    }
  }
  vec3 inkC = mix(INK_D, INK_N, uNight);
  col = mix(col, inkC, ink);

  if (uBubble.z > 0.5 && uBubble.z < 400.0) {
    vec2 c = uBubble.xy;
    float r = uBubble.z;
    vec3 bubRim = mix(inkC, pal(M_BUBBLE, 0.0), uNight);
    if (uBubble.w > 0.5) {
      vec2 d = px - c;
      float ang = atan(d.y, d.x);
      float seg = abs(fract(ang / TAU * 8.0) - 0.5);
      float ring = abs(length(d) - r * 1.15) - 1.0;
      col = mix(col, bubRim, smoothstep(0.5, -0.5, max(ring, seg * 8.0 - 1.6)) );
    } else {
      float d = length(px - c) - r;
      vec3 fillC = mix(col, pal(M_BUBBLE, 1.0), 0.45 - 0.1 * uNight);
      inked(col, d, fillC, bubRim, 1.6);
      vec2 g = px - c - vec2(-0.42, 0.42) * r;
      col = mix(col, pal(M_GLINT, 1.0), smoothstep(0.5, -0.5, length(g / vec2(1.0, 0.7)) - max(r * 0.2, 1.2)));
    }
  }
  for (int i = 0; i < 3; i++) {
    vec4 H = uHearts[i];
    if (H.w < 0.5 || !(H.z > 0.5)) continue;
    vec2 p = (px - H.xy) / H.z + vec2(0.0, 0.55);
    float d = sdHeart(p) * H.z;
    inked(col, d, pal(M_HEART, 1.0), inkC, 1.7);
    vec2 g = (px - H.xy) / H.z - vec2(-0.24, 0.2);
    col = mix(col, pal(M_GLINT, 1.0), smoothstep(0.5, -0.5, (length(g) - 0.11) * H.z) * step(d, -1.0));
  }
  if (uDizzy.w > 0.0) {
    for (int i = 0; i < 3; i++) {
      float ph = uDizzy.w + float(i) * TAU / 3.0;
      vec2 c = uDizzy.xy + vec2(cos(ph), sin(ph) * 0.32) * uDizzy.z;
      bool back = sin(ph) > 0.0;
      if (back && fig == 1.0) continue;
      float d = length(px - c) - 8.0;
      inked(col, d, pal(M_GLINT, 1.0), inkC, 2.0);
    }
  }
  if (uBurst.w >= 0.0 && uBurst.z > 0.0) {
    const vec2 V[5] = vec2[](vec2(-1.1, 0.7), vec2(-0.5, 1.25), vec2(0.4, 1.3), vec2(1.0, 0.75), vec2(1.25, 0.2));
    float a = uBurst.w + 2.0, k = uBurst.z;
    float fade = clamp(1.0 - (uBurst.w - 6.0) / 4.0, 0.0, 1.0);
    for (int i = 0; i < 5; i++) {
      vec2 c = uBurst.xy + (V[i] * 7.5 * a - vec2(0.0, 1.25 * a * a)) * k;
      float sz = (6.4 - 0.7 * float(i % 3)) * k * fade;
      if (sz < 0.5) continue;
      vec2 q = rot2(a * (0.8 + 0.35 * float(i)) * (i % 2 == 0 ? 1.0 : -1.0) + float(i) * 1.3) * (px - c) / sz;
      float d = sdTri(q, vec2(-1.0, -0.62), vec2(0.95, -0.85), vec2(0.15 + 0.3 * float(i % 2), 0.95));
      if (i % 3 == 1) d = min(d, sdTri(q, vec2(0.95, -0.85), vec2(0.15 + 0.3 * float(i % 2), 0.95), vec2(1.05, 0.35)));
      d *= sz;
      if (fig == 1.0) continue;
      inked(col, d, pal(M_EGG, 1.0), inkC, 1.6);
      if (i % 2 == 0) col = mix(col, pal(M_BODY, 1.0), smoothstep(0.5, -0.5, length(q - vec2(0.05, -0.15)) * sz - 0.3 * sz) * step(d, -1.6));
    }
  }
  if (nonFinite(col)) col = pal(M_PAPER, 1.0);
  oCol = vec4(srgbToLinear(clamp(col, 0.0, 1.0)), 1.0);
}
`;
