// Reads turn speeds out of a gameplay clip. No DOM, so it can be run by tests.
// Input: small grey frames with their times. The camera only rotates, so one full turn brings back the same picture,
// and a rotation slides the picture sideways once it is unrolled onto a cylinder.
import { clamp, mean, INSTANT, rampTurned } from './fit.js';
const DEG = 180 / Math.PI;
const sorted = a => Float64Array.from(a).sort();
const quant = (a, q) => { const s = sorted(a); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : 0; };
export const median = a => { const s = sorted(a), n = s.length; return n ? (s[(n - 1) >> 1] + s[n >> 1]) / 2 : 0; };
export const focalFor = fov => .5 / Math.tan(fov / 2 / DEG);  // focal length in picture heights
export const fovFor = f => 2 * Math.atan(.5 / f) * DEG;       // and back to vertical FOV

// ---------- speeding up after the stick is pushed ----------
const lagOf = r => (1 - r.g0) * (r.d + r.len / 2);
// ts, angle: turn so far. The final straight stretch fixes speed and start, so only the shape is searched.
export function fitRamp(ts, angle, speed, cross) { // cross: time where the full-speed line meets zero
  const err = r => { const t0 = cross - lagOf(r); let s = 0; for (let i = 0; i < ts.length; i++) { const e = Math.abs(angle[i] - speed * rampTurned(r, ts[i] - t0)); s += e < 2 ? e * e : 4 * e - 4; } return s / ts.length; };
  let best = INSTANT, e = err(best) * .9 - .01; // anything more complex has to earn its place
  const go = r => { if (r.g0 < 0 || r.g0 > 1 || r.d < 0 || r.len < 0 || r.d + r.len > 1.6 || (r.g0 < .08 && r.d > 0)) return false; // no movement yet just means a later start
    const q = err(r); if (q < e) { e = q; best = r; return true; } return false; };
  for (let g0 = 0; g0 < 1; g0 += .1) for (let d = 0; d <= .8; d += .08) for (let len = 0; len <= 1.2; len += .08) go({ g0, d, len });
  if (best !== INSTANT) for (let s = .5; s > .02; s /= 2) for (let more = true, n = 0; more && n < 60; n++) {
    more = false; const b = best;
    for (const [a, c, l] of [[.1, 0, 0], [0, .08, 0], [0, 0, .08], [0, .08, -.16], [.1, 0, .08], [.1, .08, 0]]) for (const k of [s, -s]) more = go({ g0: b.g0 + a * k, d: b.d + c * k, len: b.len + l * k }) || more;
  }
  return { ramp: best, rms: Math.sqrt(err(best)) };
}

// ---------- pictures ----------
const transpose = (F, w, h) => { const o = new Uint8Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) o[x * h + y] = F[y * w + x]; return o; };
// pixels that never change while the view moves are the gun, the sight or the HUD
function movingMask(F, n) {
  const m = new Float64Array(n), v = new Float64Array(n), step = Math.max(1, Math.floor(F.length / 150)); let c = 0;
  for (let k = 0; k < F.length; k += step) { c++; const f = F[k]; for (let i = 0; i < n; i++) { const d = f[i] - m[i]; m[i] += d / c; v[i] += d * (f[i] - m[i]); } }
  const sd = v.map(x => Math.sqrt(x / c)), cut = Math.max(2, .35 * quant(sd, .7));
  return Float32Array.from(sd, x => x > cut ? 1 : 0);
}
const half = (A, w, h) => { const W = w >> 1, H = h >> 1, o = new Float32Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = 2 * y * w + 2 * x; o[y * W + x] = (A[i] + A[i + 1] + A[i + w] + A[i + w + 1]) / 4; } return o; };
function boxSum(A, w, h, r, out) {
  const I = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) { let s = 0; for (let x = 0; x < w; x++) { s += A[y * w + x]; I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + s; } }
  for (let y = 0; y < h; y++) { const a = Math.max(0, y - r) * (w + 1), b = Math.min(h, y + r + 1) * (w + 1); for (let x = 0; x < w; x++) { const l = Math.max(0, x - r), q = Math.min(w, x + r + 1); out[y * w + x] = I[b + q] - I[a + q] - I[b + l] + I[a + l]; } }
  return out;
}
// Unroll onto an upright cylinder of radius f and remove slow brightness changes (eye adaptation, lamps).
// Knowing how far the view is tipped up or down keeps a turn a pure sideways slide.
function unroller(w, h, f, mask, k = 1) { // k: how much wider than tall the picture was stretched
  const fy = f / k;
  const n = w * h, cx = (w - 1) / 2, cy = (h - 1) / 2, R = Math.max(4, Math.round(h / 9)), tables = new Map(), tmp = new Float32Array(n);
  const table = key => {
    if (tables.has(key)) return tables.get(key);
    const idx = new Int32Array(n), wt = new Float32Array(n * 4), M = new Float32Array(n), cp = Math.cos(key / 2 / DEG), sp = Math.sin(key / 2 / DEG);
    for (let x = 0; x < w; x++) { const p = (x - cx) / f; if (Math.abs(p) > 1.35) continue; const X = Math.sin(p), Zw = Math.cos(p);
      for (let y = 0; y < h; y++) {
        const i = y * w + x, Yw = (y - cy) / fy, Z = Zw * cp - Yw * sp; if (Z < .05) continue;
        const u = f * X / Z + cx, v = fy * (Yw * cp + Zw * sp) / Z + cy, a = Math.floor(u), b = Math.floor(v);
        if (a < 0 || b < 0 || a >= w - 1 || b >= h - 1) continue;
        const j = b * w + a; if (!(mask[j] && mask[j + 1] && mask[j + w] && mask[j + w + 1])) continue;
        const s = u - a, t = v - b; idx[i] = j; M[i] = 1; wt[4 * i] = (1 - s) * (1 - t); wt[4 * i + 1] = s * (1 - t); wt[4 * i + 2] = (1 - s) * t; wt[4 * i + 3] = s * t;
      } }
    const T = { idx, wt, M, near: boxSum(M, w, h, R, new Float32Array(n)), M2: half(M, w, h).map(v => v === 1 ? 1 : 0), area: mean(M) }; tables.set(key, T); return T;
  };
  return { w, h, W: w >> 1, H: h >> 1, area: table(0).area, run(F, pitch = 0) { // pitch in degrees, up positive
    const { idx, wt, M, near, M2 } = table(Math.round(clamp(pitch, -50, 50) * 2)), A = new Float32Array(n);
    for (let i = 0; i < n; i++) if (M[i]) { const j = idx[i], k = 4 * i; A[i] = F[j] * wt[k] + F[j + 1] * wt[k + 1] + F[j + w] * wt[k + 2] + F[j + w + 1] * wt[k + 3]; }
    boxSum(A, w, h, R, tmp); for (let i = 0; i < n; i++) A[i] = M[i] ? A[i] - tmp[i] / near[i] : 0;
    return { A, M, B: half(A, w, h), M2 };
  } };
}
// mean squared difference when picture b is picture a slid by s (and q rows)
function cost(a, b, Ma, Mb, w, h, s, q, skip = 1) {
  let e = 0, c = 0; const x0 = Math.max(0, -s), x1 = Math.min(w, w - s), y0 = Math.max(0, -q), y1 = Math.min(h, h - q);
  for (let y = y0; y < y1; y += skip) { const r = y * w, k = (y + q) * w + s; for (let x = x0; x < x1; x += skip) if (Mb[r + x] && Ma[k + x]) { const d = b[r + x] - a[k + x]; e += d * d; c++; } }
  return c * skip * skip > w * h * .06 ? e / c : Infinity;
}
const small = (U, a, b, s, q, skip) => cost(a.B, b.B, a.M2, b.M2, U.W, U.H, s, q, skip);
const dip = (l, m, r) => { const d = l - 2 * m + r; return d > 0 && Number.isFinite(d) ? clamp((l - r) / (2 * d), -.6, .6) : 0; };
function slide(U, a, b, lo, hi, q0 = 0, dq = 1) { // best whole-picture slide from a to b, to a fraction of a pixel
  let s = 0, m = Infinity; const Q = Math.round(q0 / 2);
  for (let k = Math.floor(lo / 2); k <= Math.ceil(hi / 2); k++) { const c = small(U, a, b, k, Q); if (c < m) { m = c; s = k; } }
  let S = 2 * s, q = Math.round(q0); m = Infinity; const c0 = S, seen = new Map();
  const C = (x, y) => { const k = x * 1000 + y; if (!seen.has(k)) seen.set(k, cost(a.A, b.A, a.M, b.M, U.w, U.h, x, y)); return seen.get(k); };
  for (let y = Math.round(q0) - dq; y <= Math.round(q0) + dq; y++) for (let x = c0 - 2; x <= c0 + 2; x++) { const c = C(x, y); if (c < m) { m = c; S = x; q = y; } }
  return { s: S + dip(C(S - 1, q), m, C(S + 1, q)), q: q + dip(C(S, q - 1), m, C(S, q + 1)), e: m };
}
const energy = P => { let e = 0, c = 0; for (const p of P) for (let i = 0; i < p.A.length; i += 3) if (p.M[i]) { e += p.A[i] ** 2; c++; } return 2 * e / (c || 1) || 1; };

// slide of every frame against the one before, summed up
function follow(F, U, reach, pitch = null) {
  const P = F.map((x, i) => U.run(x, pitch ? pitch[i] : 0)), n = P.length, s = new Float64Array(n), q = new Float64Array(n), e = new Float64Array(n), E = energy(P.slice(0, 80));
  for (let i = 1; i < n; i++) { const r = slide(U, P[i - 1], P[i], -reach, reach); s[i] = r.s; q[i] = r.q; e[i] = r.e / E; }
  for (let i = 1; i < n; i++) { // a repeating pattern can fool one frame: check it against its neighbours
    const near = median(s.slice(Math.max(1, i - 4), i + 5)); if (Math.abs(s[i] - near) <= 3 + .25 * Math.abs(near) || Math.abs(s[i]) < .3) continue;
    const r = slide(U, P[i - 1], P[i], near - 4, near + 4); if (r.e / E < e[i] * 1.6 + .05) { s[i] = r.s; q[i] = r.q; e[i] = r.e / E; }
  }
  // measure each frame against an anchor some way back, so tiny per-frame errors don't pile up
  const S = new Float64Array(n), Q = new Float64Array(n), far = U.w * .11; let k = 0;
  for (let i = 1; i < n; i++) {
    const x = S[i - 1] - S[k] + s[i], y = Q[i - 1] - Q[k] + q[i]; let r = null;
    if (i > k + 1) { r = slide(U, P[k], P[i], x - 2, x + 2, y, 1); if (r.e / E > e[i] * 2 + .25 || Math.abs(r.s - x) > 1.6) r = null; }
    S[i] = S[k] + (r ? r.s : x); Q[i] = Q[k] + (r ? r.q : y); if (Math.abs(S[i] - S[k]) > far || !r && i > k + 1) k = i;
  }
  return { P, s, S, Q, e, E };
}
const nearest = (t, x) => { let a = 0, b = t.length - 1; while (b - a > 1) { const m = (a + b) >> 1; t[m] <= x ? a = m : b = m; } return x - t[a] < t[b] - x ? a : b; };

// The edges of the picture slide faster than its middle, by an amount that depends only on the zoom. So a few frames of
// any turn show the zoom on their own, before a full turn has been found. Returns the best zoom and how clear the answer is.
export function lens(F, w, h, mask, step, size = h, part = 1) { // part: how much of the movement to look at
  const n = Math.max(24, Math.floor(F.length * part)), gap = clamp(Math.round(w * .15 / Math.max(.2, Math.abs(step))), 1, 15), picks = [.25, .35, .45, .55, .65, .75, .85].map(x => Math.floor(x * n)).filter(i => i + gap < Math.min(n, F.length)), err = [], sizes = [];
  if (picks.length < 3) return { f: size, clear: 0 };
  for (let g = .42; g < 3.4; g *= 1.13) {
    const U = unroller(w, h, g * size, mask), far = gap * step, a = Math.min(.55 * far, 1.5 * far) - 3, b = Math.max(.55 * far, 1.5 * far) + 3; if (U.area < .05) { err.push(9); sizes.push(g); continue; }
    err.push(median(picks.map(i => { const p = U.run(F[i]), q = U.run(F[i + gap]); return slide(U, p, q, a, b).e / energy([p, q]); }))); sizes.push(g);
  }
  const k = err.indexOf(Math.min(...err)), l = err[k - 1] ?? err[k], q = err[k + 1] ?? err[k]; // contrast: how much worse is half or double this zoom?
  const side = [err[k - 5], err[k + 5]].filter(x => x < 9), clear = side.length ? Math.min(...side) / Math.max(.01, err[k]) - 1 : 0;
  return { f: sizes[k] * 1.13 ** dip(l, err[k], q) * size, clear, err };
}

// ---------- one full turn ----------
function findTurn(K, U, t, i0, i1, zoom, sure) { // zoom: focal length seen by the lens, sure: how far to trust it
  const { P, S, E } = K, dt = median(t.slice(1).map((x, i) => x - t[i])) || 1 / 60, end = t[i1], span = end - t[i0], rate = Math.abs(S[i1] - S[i0]) / span, sign = Math.sign(S[i1] - S[i0]);
  if (!(rate > 0)) return null;
  const reach = Math.ceil(rate * dt / 4) + 1, D = [], lags = [], qs = [];
  for (let L = 2 * Math.PI * .3 * zoom / rate; L < span - 2 * dt; L += dt) {
    let e = 0, c = 0; const v = [], room = span - L, k = Math.min(16, Math.floor(room / dt));
    for (let j = 0; j < k; j++) {
      const a = nearest(t, t[i0] + room * (j + .5) / k), b = nearest(t, t[a] + L); if (b > i1 || Math.abs(t[b] - t[a] - L) > dt) continue;
      let m = Infinity, g = 0;
      for (let y = -2; y <= 2; y++) for (let x = -reach; x <= reach; x++) { const z = small(U, P[a], P[b], x, y, 2); if (z < m) { m = z; g = y; } }
      if (m < Infinity) { e += m / E; c++; v.push(2 * g); }
    }
    if (c > 3) { D.push(e / c); lags.push(L); qs.push(median(v)); }
  }
  if (D.length < 3) return null;
  const typical = median(D), low = Math.min(...D); if (low > .6 * typical) return null;
  // Two turns look as alike as one, and half a turn can look alike in a tidy room. Each candidate implies a zoom: take the
  // best match whose zoom agrees with the lens, and without a clear lens lean to the shortest.
  let k = -1, top = Infinity;
  for (let i = 0; i < D.length; i++) {
    const d = (D[i] - low) / (typical - low); if (d > .5 || D[i] > (D[i - 1] ?? 9) || D[i] > (D[i + 1] ?? 9)) continue;
    const v = d + (sure ? .5 * Math.abs(Math.log2(rate * lags[i] / (2 * Math.PI * zoom))) : .15 * Math.log2(lags[i] / lags[0])); if (v < top) { top = v; k = i; }
  }
  if (k < 0) return null;
  // sharpen: compare many frame pairs one, two, three turns apart and use the leftover slide between them
  let T = lags[k]; const drop = qs[k], got = [], turns = Math.max(1, Math.floor(span / T));
  for (let m = 1; m <= turns; m++) {
    const list = [], room = span - m * T; if (room < 2 * dt) break; const c = Math.min(40, Math.floor(room / dt));
    for (let j = 0; j < c; j++) {
      const a = nearest(t, t[i0] + room * (j + .5) / c), b = nearest(t, t[a] + m * T); if (b > i1) continue;
      const w = 3 + 2 * rate * dt, r = slide(U, P[a], P[b], -w, w, drop, 3); if (r.e / E > typical * .6) continue;
      list.push((t[b] - t[a] - sign * r.s / rate) / m);
    }
    if (list.length < 2) break; T = median(list); got.push({ m, T, spread: median(list.map(x => Math.abs(x - T))) * 1.5 / T, n: list.length });
  }
  if (!got.length) return null; const g = got.at(-1);
  return { T: g.T, spread: g.spread, turns: span / g.T, match: 1 - D[k] / typical, slide: rate * g.T };
}

// ---------- whole clip ----------
// stretch: 0 works it out from the clip, 1 is a normal picture, 4 / 3 a 4:3 game stretched over a 16:9 screen
export async function analyse({ frames, t, w, h }, { fov = 60, view = null, stretch = 0, tick = async () => {} } = {}) {
  const n = frames.length, px = w * h, e = new Float64Array(n), out = [];
  if (n < 12) return out;
  for (let i = 1; i < n; i++) { let s = 0; const a = frames[i - 1], b = frames[i]; for (let k = 0; k < px; k += 2) s += Math.abs(a[k] - b[k]); e[i] = s / (px / 2); }
  const es = e.map((x, i) => Math.max(x, e[i + 1] || 0, e[i - 1] || 0)), top = quant(es, .85), floor = quant(es, .05);
  const cut = top < 1.7 * floor ? floor * .5 : Math.max(.6, floor + .12 * (top - floor)), runs = [];
  for (let i = 0; i < n; i++) if (es[i] > cut) { const r = runs.at(-1); if (r && t[i] - t[r[1]] < .13) r[1] = i; else runs.push([i, i]); }
  let base1 = 0;
  const f0 = (view || focalFor(fov)) * h, reach = Math.round(w * .24);
  // split each run wherever the direction changes
  const parts = [];
  const CH = 360, chunks = runs.filter(([a, b]) => t[b] - t[a] >= .2).flatMap(([a, b]) => Array.from({ length: Math.ceil((b - a + 1) / CH) }, (_, i) => [a + i * CH, Math.min(b, a + (i + 1) * CH - 1)]));
  for (const [a, b] of chunks) {
    await tick(.5 * a / n); if (b - a < 6) continue;
    const F = frames.slice(Math.max(0, a - 1), b + 1), off = Math.max(0, a - 1), mask = movingMask(F, px);
    const H = follow(F, unroller(w, h, f0, mask), reach), V = follow(F.map(x => transpose(x, w, h)), unroller(h, w, f0, transpose(mask, w, h)), Math.round(h * .3));
    let cur = null; const m = F.length, sm = (A, i) => median(A.slice(Math.max(1, i - 3), i + 4));
    for (let i = 1; i < m; i++) {
      const x = sm(H.s, i), y = sm(V.s, i), side = sm(H.e, i) <= sm(V.e, i), v = side ? x : y, key = Math.abs(v) < .15 ? null : (side ? 'h' : 'v') + (v > 0 ? 1 : -1);
      if (cur && key === cur.key) { cur.b = off + i; cur.v.push(side ? H.s[i] : V.s[i]); } else if (key) { if (cur && t[off + i] - t[cur.b] > 0) parts.push(cur); cur = { key, a: off + i, b: off + i, v: [v] }; }
    }
    if (cur) parts.push(cur);
  }
  // join pieces of the same movement split by a glitch or a blank wall: the picture kept changing in between
  const moves = []; for (const p of parts) { const l = moves.at(-1); const gap = l ? t[p.a] - t[l.b] : 9; if (l && l.key === p.key && (gap < .15 || gap < 1.5 && median(e.slice(l.b + 1, p.a)) > floor + .3 * (cut - floor))) { l.b = p.b; l.v.push(...p.v); } else moves.push(p); }
  let hipView = view, hipRamp = null; const vert = [];
  for (const m of moves) {
    if (t[m.b] - t[m.a] < .25) continue; const v = m.key[0] === 'v', F = frames.slice(m.a, Math.min(m.b + 1, m.a + 400)), mask = movingMask(F, px);
    const see = p => v ? lens(F.map(x => transpose(x, w, h)), h, w, transpose(mask, w, h), median(m.v), h, p) : lens(F, w, h, mask, median(m.v), h, p);
    m.lens = see(1); if (!v && m.lens.clear < 1.5) { const early = see(.4); if (early.clear > m.lens.clear) m.lens = early; } // later on the view may have crept up or down
    await tick(.5);
  }
  // A 4:3 game stretched over a wide screen has degrees that are wider than they are tall.
  const clearest = (k, min) => moves.filter(m => m.key[0] === k && m.lens?.clear > min).map(m => m.lens.f), wide = clearest('h', .8), tall = clearest('v', .4), hipF = wide.length ? Math.min(...wide) : 0;
  const near = tall.filter(f => f > hipF / 1.6 && f < hipF * 1.15), seen = hipF && near.length ? hipF / median(near) : 0, guess4 = seen > 1.2;
  const k0 = stretch || (guess4 ? 4 / 3 : 1); out.stretch = k0; out.guessed = !stretch; out.seen = seen;
  for (const [k, m] of moves.entries()) {
    await tick(.5 + .5 * k / moves.length); const len = t[m.b] - t[m.a]; if (len < .25) continue;
    // include a little stillness before the push, up to the previous movement
    let a = m.a; const before = k ? moves[k - 1].b + 2 : 0; while (a > before && t[m.a] - t[a] < .35) a--;
    const still = t[m.a] - t[a] > .1 && mean(es.slice(a, Math.max(a + 1, m.a - 3))) < cut;
    const base = { axis: m.key[0], dir: m.key.endsWith('-1') ? -1 : 1, start: t[m.a], end: t[m.b], a, m, still };
    if (base.axis === 'v') { vert.push(base); out.push(base); } else out.push(Object.assign(base, await sideways(base, k / moves.length)));
  }
  async function sideways({ a, m, still }, share) {
    const sure = m.lens.clear > .8, zoom = sure ? m.lens.f : f0;
    let stop = m.b; while (t[stop] - t[a] > 25) stop--; // plenty of turns, and it keeps memory small
    const F = frames.slice(a, stop + 1), T = t.slice(a, stop + 1), i1 = F.length - 1, mask = movingMask(F.slice(m.a - a), px); let f = zoom, K, U, turn = null, i0;
    let tip = null; const guess = (fs, ps) => { // which zoom and tilt make frames a few steps apart line up best?
      let best = null; const n = F.length, picks = [.3, .45, .6, .75].map(x => Math.floor(x * n)), M = median(Array.from(K.s).slice(n >> 2)) || 1;
      for (const g of fs) { const V = unroller(w, h, g, mask, k0), gap = clamp(Math.round(w * .14 / Math.abs(M)), 1, 12); for (const p of ps) {
        let e = 0, c = 0; for (const i of picks) if (i + gap < n) { const a = V.run(F[i], tip ? tip[i] + p : p), b = V.run(F[i + gap], tip ? tip[i + gap] + p : p), r = slide(V, a, b, gap * M * .6 - 3, gap * M * .6 + gap * M * .8 + 3); if (gap * M < 0) Object.assign(r, slide(V, a, b, gap * M * 1.4 - 3, gap * M * .6 + 3)); e += r.e / energy([a, b]); c++; }
        const v = e / c * (Math.abs(g / f - 1) < .01 ? .88 : 1); if (c && (!best || v < best.e)) best = { e: v, f: g, p }; } }
      return best; };
    let best = null;
    for (let pass = 0; pass < 9; pass++) {
      await tick(.5 + .5 * share); U = unroller(w, h, f, mask, k0); if (U.area < .08) return { fail: 'covered' };
      K = follow(F, U, reach, tip);
      const s = i => (K.S[Math.min(i1, i + 3)] - K.S[Math.max(0, i - 3)]) / (T[Math.min(i1, i + 3)] - T[Math.max(0, i - 3)]), full = median(F.slice(F.length >> 1).map((_, i) => s(i + (F.length >> 1))));
      i0 = m.a - a; while (i0 < i1 - 5 && Math.abs(s(i0)) < .96 * Math.abs(full)) i0++; i0 = Math.min(i1 - 5, i0 + 3);
      let z = i1; while (z > i0 + 5 && Math.abs(s(z)) < .96 * Math.abs(full)) z--; z = Math.max(i0 + 5, z - 3);
      let y = i0; while (y < z && Math.abs(tip ? tip[y] : K.Q[y] * k0 / f * DEG) < 38) y++; // past here the view has crept too far up or down
      const found = findTurn(K, U, T, i0, y, zoom, sure), match = found ? found.match : 0, was = best;
      if (!found && Math.abs(K.S[y] - K.S[i0]) < Math.PI * (sure ? 1.6 : 1) * zoom) break; // not even a full turn
      let g = found ? found.slide / (2 * Math.PI) : f; if (sure && Math.abs(Math.log2(g / zoom)) > .45) g = zoom; const move = Math.abs(g / f - 1);
      if (!was || match > was.match || found && tip === was.tip) best = { turn: found, match, K, i0, y, f: g, tip };
      if (found && move < .004 && (match > .9 || tip === was?.tip || was && Math.abs(match - was.match) < .02)) break;
      if (found && (match > .9 || was && match < was.match - .05)) { ({ f, tip } = best); if (match <= .9 && was.settled) break; best.settled = match <= .9; continue; } // a good match, or tilting made it worse: only sharpen the zoom
      f = g; tip = Array.from(K.Q, (q, i) => (tip ? tip[i] : 0) - (q - K.Q[i0]) * k0 / f * DEG);
      if (pass < 2 || !found) { const b = guess(found || pass || sure ? [f] : [.62, .75, .87, 1, 1.12, 1.5, 2, 2.5, 3].map(x => x * f0), pass ? [-3, -1.5, 0, 1.5, 3] : [-18, -12, -6, 0, 6, 12, 18]); if (b) { f = b.f; tip = tip.map(x => x + b.p); } }
    }
    if (best) { ({ turn, K, i0, f, tip } = best); base1 = best.y; }
    if (turn && turn.match < .65) return { fail: 'short' }; // too weak to trust
    if (!turn) return { fail: 'short' };
    const speed = 360 / turn.T, dt = median(T.slice(1).map((x, i) => x - T[i])), sign = Math.sign(K.S[i1]) || 1;
    const res = { speed, period: turn.T, turns: turn.turns, match: turn.match, view: f / h, fov: fovFor(f / h / k0), markA: T[i0], markB: T[i0] + turn.T, err: clamp(turn.spread + .02 * (1 - turn.match) + .15 * dt / turn.T / Math.max(1, Math.floor(turn.turns)), .005, .2) };
    // drift: the stick was not quite level, so the view crept up or down
    const after = nearest(T, T[i0] + turn.T); res.drift = tip ? Math.abs(tip[after] - tip[i0]) : Math.abs(K.Q[after] - K.Q[i0]) * k0 / f * DEG;
    if (still) {
      const zero = K.S[Math.max(0, m.a - a - 4)], ang = Array.from(K.S, x => sign * (x - zero) / f * DEG), A = [], B = [];
      for (let i = i0; i <= base1 && T[i] < T[i0] + Math.max(turn.T, 1); i++) { A.push(T[i]); B.push(ang[i]); }
      const cross = mean(A) - mean(B) / speed, c = T.findIndex(x => x > cross + 1.7), z = c < 0 ? base1 : Math.min(c, base1);
      const r = fitRamp(T.slice(0, z), ang.slice(0, z), speed, cross); if (r.rms < Math.max(1.5, speed * dt * .5)) Object.assign(res, { ramp: r.ramp.d + r.ramp.len <= .08 || lagOf(r.ramp) < .03 ? INSTANT : r.ramp, rampRms: r.rms });
    }
    return res;
  }
  // vertical: the full turns above give the size of one degree on screen
  const hips = out.filter(x => x.axis === 'h' && x.speed), widest = Math.min(...hips.map(x => x.view)), hip = hips.filter(x => x.view < widest * 1.05).sort((p, q) => p.err - q.err)[0];
  if (hip) { hipView = hip.view; hipRamp = hip.ramp; }
  for (const v of vert) {
    const f = (hipView ? hipView / k0 : focalFor(fov)) * h, F = frames.slice(v.a, v.m.b + 1).map(x => transpose(x, w, h)), T = t.slice(v.a, v.m.b + 1), U = unroller(h, w, f, movingMask(F.slice(v.m.a - v.a), px));
    if (U.area < .08) { v.fail = 'covered'; continue; }
    const K = follow(F, U, Math.round(h * .3)), i0 = v.m.a - v.a, S = Array.from(K.S, x => Math.abs(x - K.S[Math.max(0, i0 - 4)]) / f * DEG), r = hipRamp || INSTANT; let z = S.length - 1;
    const rate = i => (S[Math.min(z, i + 2)] - S[Math.max(0, i - 2)]) / (T[Math.min(z, i + 2)] - T[Math.max(0, i - 2)]), peak = quant(S.map((_, i) => rate(i)), .85), last = z; let y = z; while (y > i0 + 4 && rate(y) < .85 * peak) y--; z = Math.max(i0 + 4, Math.min(last, y - 2));
    let best = null, u = i0; while (u < z && rate(u) < .93 * peak) u++; u = Math.min(z, u + 2);
    if (S[z] - S[u] > 35 && z - u > 5) { // a long stretch at full speed needs no assumptions
      const x = T.slice(u, z + 1), y = S.slice(u, z + 1), mx = mean(x), my = mean(y); let p = 0, q = 0; x.forEach((v, i) => { p += (v - mx) * (y[i] - my); q += (v - mx) ** 2; });
      const k = p / q; best = { k, q: mean(x.map((v, i) => (y[i] - my - k * (v - mx)) ** 2)) };
    } else for (let t0 = T[i0] - .4; t0 <= T[Math.min(z, i0 + 6)]; t0 += .004) { // otherwise fit speed and start together, using the speed-up seen in the sideways turn
      let a = 0, b = 0; for (let i = 0; i <= z; i++) { const g = rampTurned(r, T[i] - t0); a += g * S[i]; b += g * g; }
      const k = b ? a / b : 0, q = mean(S.slice(0, z + 1).map((v, i) => (v - k * rampTurned(r, T[i] - t0)) ** 2)); if (k > 0 && (!best || q < best.q)) best = { k, q };
    }
    if (!best || S[z] < 25 || best.q > 9 || median(K.e.slice(i0, z)) > .4) { v.fail = 'short'; continue; }
    const mid = Math.max(i0 + 1, Math.round((i0 + z) / 2)); let p = mid; while (p < z && S[p] - S[mid] < fovFor(f / h) * .3) p++;
    Object.assign(v, { speed: best.k, travel: S[z], rms: Math.sqrt(best.q), markA: T[mid], markB: T[p], moved: (S[p] - S[mid]), view: f / h, scaled: !!hipView, err: clamp((hipView ? .015 : .06) + Math.sqrt(best.q) / S[z] * 2, .03, .25) });
  }
  await tick(1);
  for (const x of out) { x.lens = x.m?.lens; delete x.m; delete x.a; if (x.ramp) x.settle = x.ramp.d + x.ramp.len; }
  return out;
}
