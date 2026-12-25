// Pure maths: slider <-> turn speed, and finding the peak of noisy scores.
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const mean = a => a.reduce((s, v) => s + v, 0) / (a.length || 1);

export function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6D2B79F5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// ---- in-game slider <-> degrees per second ----
// Until a player measures their own game: how fast Siege turned in one real recording, full stick.
// rate: degrees per second for each Horizontal point. v: vertical against horizontal at the same value. ads: share of hip speed for each ADS point.
export const REAL = { rate: 10.8, v: 250 / 24 / 10.8, ads1: 281 / (10.8 * 52) / 29, ads25: 102 / (10.8 * 51) / 26, ramp: { g0: 0, d: 0, len: .18 } };

// cal holds what was measured in the game: { slider, speed } for up to three hip-fire values, vertical and each sight
export function makeScale(current, cal = {}) {
  const ok = p => p && p.slider > 0 && p.speed > 0;
  let pts = ['hipA', 'hipB', 'hipC'].map(k => cal[k]).filter(ok); const first = pts[0];
  pts = [...pts].sort((p, q) => p.slider - q.slider).filter((p, i, a) => !i || p.slider - a[i - 1].slider >= 3);
  if (pts.some((p, i) => i && p.speed <= pts[i - 1].speed)) pts = [first]; // a higher slider can't turn slower: trust the first
  // one value: speed grows in proportion. Several: straight lines between them, carried on past the ends.
  const legs = pts.length > 1 ? pts.slice(1).map((q, i) => { const p = pts[i], b = (q.speed - p.speed) / (q.slider - p.slider); return { from: p.slider, b, a: p.speed - b * p.slider }; }) : [{ from: 0, a: 0, b: first ? first.speed / first.slider : REAL.rate }];
  const leg = s => legs.findLast(l => s >= l.from) || legs[0], hip = s => { const l = leg(s); return Math.max(1, l.a + l.b * s); };
  const toHip = v => { const l = legs.findLast(l => v >= l.a + l.b * l.from) || legs[0]; return (v - l.a) / l.b; };
  const kv = ok(cal.v) ? cal.v.speed / hip(cal.v.slider) : REAL.v, k = {}; // vertical against horizontal at the same slider value
  for (const z of ['ads1', 'ads25']) {
    const m = cal[z];
    // ADS speed = hip speed * ADS slider * k. Not measured: the share seen in the real recording.
    k[z] = ok(m)
      ? m.speed / (hip(m.hipSlider || current.h) * m.slider)
      : REAL[z];
  }
  const hipRamp = [cal.hipA, cal.hipB, cal.hipC].find(p => ok(p) && p.ramp)?.ramp;
  return {
    calibrated: pts.length > 0, timed: { h: pts.length > 0, v: ok(cal.v), ads1: ok(cal.ads1), ads25: ok(cal.ads25), ramp: !!hipRamp }, hip, toHip, k,
    vert: s => hip(s) * kv, toVert: v => toHip(v / kv),
    ads: (z, h, s) => hip(h) * s * k[z],
    toAds: (z, h, v) => v / (hip(h) * k[z]),
    ramp: p => (p.startsWith('ads') && ok(cal[p]) && cal[p].ramp) || hipRamp || REAL.ramp
  };
}

// ---- speeding up after the stick is pushed ----
// {g0, d, len}: starts at g0 of full speed, holds it for d seconds, then climbs to full speed over len seconds.
export const INSTANT = { g0: 1, d: 0, len: 0 };
export const rampAt = (r, t) => t < 0 ? 0 : t < r.d ? r.g0 : t < r.d + r.len ? r.g0 + (1 - r.g0) * (t - r.d) / r.len : 1;
export function rampTurned(r, t) { // seconds' worth of full-speed turning done by time t
  if (t <= 0) return 0;
  const a = Math.min(t, r.d), b = clamp(t - r.d, 0, r.len), c = Math.max(0, t - r.d - r.len);
  return a * r.g0 + b * r.g0 + (r.len ? (1 - r.g0) * b * b / (2 * r.len) : 0) + c;
}

// ---- results ----
// A result keeps turn speeds, not slider values, so a later measurement sharpens it without playing again.
export function refit(R, scale) {
  if (!R?.raw) return R;
  const raw = R.raw, r = v => Math.round(v), h = raw.h ? clamp(r(scale.toHip(raw.h.speed)), 1, 100) : R.current.h, best = { ...R.current, h }, detail = {};
  for (const p of Object.keys(raw)) {
    const q = raw[p].carry ? { speed: scale.ads(p, R.current.h, R.current[p]) } : raw[p], fn = p === 'h' ? scale.toHip : p === 'v' ? scale.toVert : x => scale.toAds(p, h, x), max = p.startsWith('ads') ? 200 : 100, to = v => clamp(r(fn(v)), 1, max), x = fn(q.speed);
    best[p] = to(q.speed); if (!q.points) continue; // a speed that is only carried over
    detail[p] = { ...q, lo: to(q.low), hi: to(q.high), limit: x > max + .5 ? 'max' : x < .5 ? 'min' : null, points: q.points.map(o => ({ s: fn(o.v), y: o.y })), curve: q.curve.map(o => ({ s: fn(o.v), y: o.y })) };
  }
  return { ...R, best, detail, calibrated: scale.calibrated, timed: scale.timed };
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
function regress(obs, days) { // y = a + b x + c x^2 + d t, one a per test   (t absorbs warming up / tiring)
  const n = 3 + days, A = Array.from({ length: n }, () => new Float64Array(n)), Y = new Float64Array(n), r = new Float64Array(n);
  for (const o of obs) {
    r.fill(0); r[0] = o.x; r[1] = o.x * o.x; r[2] = o.t; r[3 + o.day] = 1;
    for (let i = 0; i < n; i++) if (r[i]) { Y[i] += o.w * r[i] * o.y; for (let j = 0; j < n; j++) A[i][j] += o.w * r[i] * r[j]; }
  }
  for (let i = 0; i < n; i++) A[i][i] += 1e-6;
  const c = solve(A, Y); if (!c) return null; const a = mean(c.slice(3)); // keep one level for drawing
  return Object.assign([a, c[0], c[1], c[2]], { day: c.slice(3) });
}
function peakOf(c, lo, hi) {
  if (!c) return (lo + hi) / 2;
  const f = x => c[1] * x + c[2] * x * x;
  if (c[2] < -1e-4) return clamp(-c[1] / (2 * c[2]), lo, hi);
  return f(lo) > f(hi) ? lo : hi;
}
// Fast wide flicks, small corrections, following a moving head, holding a spray
export const KINDS = ['wide', 'near', 'track', 'spray'];
export const STYLES = {
  balanced: { name: 'Balanced', w: [1, 1, 1, 1], why: 'Every kind of aim counts the same.' },
  entry: { name: 'Entry', w: [2, 1, .5, 1], why: 'Weighted for entry: fast, wide flicks count most.' },
  anchor: { name: 'Anchor', w: [.5, 1.5, 1.75, 1.5], why: 'Weighted for anchor: small corrections, steady tracking and spray control count most.' }
};
// raw: [{speed, y, kind, day}] in the order played. day numbers the test it came from.
export function findPeak(raw, { seed = 7, style = 'balanced' } = {}) {
  const w = STYLES[style]?.w || STYLES.balanced.w, group = {}, size = {}; raw.forEach(o => { (group[(o.day || 0) + o.kind] ||= []).push(o.y); size[o.day || 0] = (size[o.day || 0] || 0) + 1; });
  const ids = Object.keys(size), days = ids.length, base = Math.exp(mean(raw.map(o => Math.log(o.speed)))), at = {};
  const obs = raw.map(o => { const d = String(o.day || 0), i = at[d] = (at[d] ?? -1) + 1; return { x: Math.log2(o.speed / base), t: i / Math.max(1, size[d] - 1) - .5, y: o.y / (mean(group[d + o.kind]) || 1), kind: o.kind, day: ids.indexOf(d), w: w[KINDS.indexOf(o.kind)] ?? 1 }; });
  const lo = Math.min(...obs.map(o => o.x)), hi = Math.max(...obs.map(o => o.x)), flat = Object.assign([1, 0, 0, 0], { day: ids.map(() => 1) });
  const c = regress(obs, days) || flat, x = peakOf(c, lo, hi);
  const pred = o => c.day[o.day] + c[1] * o.x + c[2] * o.x * o.x + c[3] * o.t;
  const infl = Math.sqrt(obs.length / Math.max(1, obs.length - 3 - days)), r = rng(seed), peaks = [], pick = a => a[Math.floor(r() * a.length)];
  const fit = obs.map(pred), res = obs.map((o, i) => (o.y - fit[i]) * infl), pools = KINDS.concat(undefined).reduce((m, k) => (m[k] = res.filter((_, i) => obs[i].kind === k), m), {}), own = obs.map(o => pools[o.kind]?.length > 5 ? pools[o.kind] : res);
  const byDay = ids.map((_, d) => obs.map((o, i) => i).filter(i => obs[i].day === d));
  for (let k = 0; k < 400; k++) { // replay the data with its own noise; with several tests, also with a different mix of days
    const mix = days > 2 ? byDay.flatMap((_, n) => pick(byDay).map(i => ({ ...obs[i], day: n, y: fit[i] + pick(own[i]) }))) : obs.map((o, i) => ({ ...o, y: fit[i] + pick(own[i]) }));
    peaks.push(peakOf(regress(mix, days), lo, hi));
  }
  peaks.sort((p, q) => p - q);
  const l = peaks[40], h = peaks[359], width = h - l;
  const S = v => base * 2 ** v;
  const edge = x <= lo + .02 ? 'low' : x >= hi - .02 ? 'high' : null; // the true peak may lie outside what was tested
  return {
    speed: S(x), low: S(Math.min(l, x)), high: S(Math.max(h, x)), width,
    edge,
    confidence: width < .4 && c[2] < 0 && !edge ? 'strong' : width < .85 && c[2] < 0 ? 'fair' : 'weak',
    points: obs.map((o, i) => ({ speed: raw[i].speed, y: o.y - c[3] * o.t - c.day[o.day] + c[0], kind: o.kind })),
    curve: Array.from({ length: 41 }, (_, i) => { const v = lo + (hi - lo) * i / 40; return { speed: S(v), y: c[0] + c[1] * v + c[2] * v * v }; })
  };
}

// ---- several tests, one answer ----
// A test: { id, mode, current, feel, ramp, obs: { h: [[speed, score, kind, overshoot]], ... } }. Speeds are degrees per second,
// so tests from before and after a measurement still add up. Tests played with a different stick feel don't.
export const feelOf = (stick, ramp) => [Math.round(stick.dead * 100), stick.exp, ramp.g0.toFixed(1), (Math.round(ramp.d * 10) / 10).toFixed(1), (Math.round(ramp.len * 10) / 10).toFixed(1)].join('/');
export function combine(tests, style = 'balanced') {
  const last = tests.at(-1); if (!last) return null;
  const used = tests.filter(t => t.feel === last.feel), raw = {};
  for (const p of ['h', 'v', 'ads1', 'ads25']) {
    const all = used.flatMap((t, day) => (t.obs[p] || []).map(([speed, y, k, over]) => ({ speed, y, kind: KINDS[k], over, day }))); if (!all.length) continue;
    const f = findPeak(all, { style }), over = all.filter(o => o.over != null), mid = f.speed, pt = q => ({ v: q.speed, y: q.y });
    raw[p] = {
      speed: mid, low: f.low, high: f.high, confidence: f.confidence, edge: f.edge, points: f.points.map(pt), curve: f.curve.map(pt),
      overFast: mean(over.filter(o => o.speed > mid * 1.2).map(o => o.over)), overNear: mean(over.filter(o => o.speed <= mid * 1.2 && o.speed >= mid / 1.2).map(o => o.over))
    };
  }
  if (!raw.ads25) raw.ads25 = { carry: true }; // quick test: hold the same 2.5x turn speed after the hip-fire change
  return { current: last.current, raw, ramp: last.ramp, style, used: used.length, left: tests.length - used.length, days: new Set(used.map(t => new Date(t.id).toDateString())).size };
}

// ---- stick shaping ----
export function shape(x, y, dead, exp) {
  const m = Math.hypot(x, y);
  if (m <= dead) return [0, 0];
  const k = Math.min(1, (m - dead) / (.98 - dead)) ** exp / m;
  return [x * k, y * k];
}
