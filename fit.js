// Pure maths: slider <-> turn speed, and finding the peak of noisy scores.
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const mean = a => a.reduce((s, v) => s + v, 0) / (a.length || 1);

export function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6D2B79F5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// ---- in-game slider <-> degrees per second ----
export const DEFAULT_RATE = 4;           // placeholder deg/s per slider point until the player times a spin
const TAN30 = Math.tan(Math.PI / 6);     // Siege consoles: 60 degree vertical FOV
export const ZOOMS = { ads1: { fov: 54, name: '1x' }, ads25: { fov: 2 * Math.atan(TAN30 / 2.5) * 180 / Math.PI, name: '2.5x' } };

export function makeScale(current, cal = {}) {
  const pts = [cal.hipA, cal.hipB].filter(p => p && p.slider > 0 && p.speed > 0);
  let a = 0, b = DEFAULT_RATE;
  if (pts.length) b = pts[0].speed / pts[0].slider;
  if (pts.length === 2 && Math.abs(pts[0].slider - pts[1].slider) >= 5) {
    const slope = (pts[1].speed - pts[0].speed) / (pts[1].slider - pts[0].slider);
    if (slope > 0) { b = slope; a = pts[0].speed - slope * pts[0].slider; }
  }
  const hip = s => Math.max(1, a + b * s);
  const toHip = v => (v - a) / b;
  const k = {};
  for (const z of ['ads1', 'ads25']) {
    const m = cal[z];
    // ADS speed = hip speed * ADS slider * k. Uncalibrated: slider 50 is neutral for the zoom.
    k[z] = m && m.speed > 0 && m.slider > 0
      ? m.speed / (hip(m.hipSlider || current.h) * m.slider)
      : Math.tan(ZOOMS[z].fov * Math.PI / 360) / TAN30 / 50;
  }
  return {
    calibrated: pts.length > 0, timed: { h: pts.length > 0, v: pts.length > 0, ads1: cal.ads1?.speed > 0, ads25: cal.ads25?.speed > 0 }, hip, toHip, k,
    ads: (z, h, s) => hip(h) * s * k[z],
    toAds: (z, h, v) => v / (hip(h) * k[z])
  };
}

// ---- peak finding ----
function solve(A, y) {
  const n = y.length, M = A.map((r, i) => [...r, y[i]]);
  for (let i = 0; i < n; i++) {
    let p = i; for (let r = i + 1; r < n; r++) if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p = r;
    [M[i], M[p]] = [M[p], M[i]];
    if (Math.abs(M[i][i]) < 1e-12) return null;
    for (let r = 0; r < n; r++) if (r !== i) { const f = M[r][i] / M[i][i]; for (let c = i; c <= n; c++) M[r][c] -= f * M[i][c]; }
  }
  return M.map((r, i) => r[n] / r[i]);
}
function regress(obs) { // y = a + b x + c x^2 + d t   (t absorbs warming up / tiring)
  const rows = obs.map(o => [1, o.x, o.x * o.x, o.t]);
  const A = [0, 1, 2, 3].map(i => [0, 1, 2, 3].map(j => rows.reduce((s, r) => s + r[i] * r[j], 0) + (i === j && i ? 1e-6 : 0)));
  return solve(A, [0, 1, 2, 3].map(i => rows.reduce((s, r, n) => s + r[i] * obs[n].y, 0)));
}
function peakOf(c, lo, hi) {
  if (!c) return (lo + hi) / 2;
  const f = x => c[1] * x + c[2] * x * x;
  if (c[2] < -1e-4) return clamp(-c[1] / (2 * c[2]), lo, hi);
  return f(lo) > f(hi) ? lo : hi;
}
// raw: [{speed, y, kind}] in the order played
export function findPeak(raw, seed = 7) {
  const kinds = {}; raw.forEach(o => (kinds[o.kind] ||= []).push(o.y));
  const base = Math.exp(mean(raw.map(o => Math.log(o.speed))));
  const n = Math.max(1, raw.length - 1);
  const obs = raw.map((o, i) => ({ x: Math.log2(o.speed / base), t: i / n - .5, y: o.y / (mean(kinds[o.kind]) || 1), kind: o.kind }));
  const lo = Math.min(...obs.map(o => o.x)), hi = Math.max(...obs.map(o => o.x));
  const c = regress(obs) || [1, 0, 0, 0];
  const x = peakOf(c, lo, hi);
  const pred = o => c[0] + c[1] * o.x + c[2] * o.x * o.x + c[3] * o.t;
  const infl = Math.sqrt(obs.length / Math.max(1, obs.length - 4));
  const res = obs.map(o => (o.y - pred(o)) * infl), r = rng(seed), peaks = [];
  for (let i = 0; i < 500; i++) peaks.push(peakOf(regress(obs.map(o => ({ ...o, y: pred(o) + res[Math.floor(r() * res.length)] }))), lo, hi));
  peaks.sort((p, q) => p - q);
  const l = peaks[50], h = peaks[449], width = h - l;
  const S = v => base * 2 ** v;
  const edge = x <= lo + .02 ? 'low' : x >= hi - .02 ? 'high' : null; // the true peak may lie outside what was tested
  return {
    speed: S(x), low: S(Math.min(l, x)), high: S(Math.max(h, x)), width,
    edge,
    confidence: width < .4 && c[2] < 0 && !edge ? 'strong' : width < .85 && c[2] < 0 ? 'fair' : 'weak',
    points: obs.map((o, i) => ({ speed: raw[i].speed, y: o.y - c[3] * o.t, kind: o.kind })),
    curve: Array.from({ length: 41 }, (_, i) => { const v = lo + (hi - lo) * i / 40; return { speed: S(v), y: c[0] + c[1] * v + c[2] * v * v }; })
  };
}

// ---- stick shaping ----
export function shape(x, y, dead, exp) {
  const m = Math.hypot(x, y);
  if (m <= dead) return [0, 0];
  const k = Math.min(1, (m - dead) / (.98 - dead)) ** exp / m;
  return [x * k, y * k];
}
