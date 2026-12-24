// The aim test itself. No drawing and no DOM, so it can be run by tests.
import { clamp, mean, rng, findPeak, shape } from './fit.js';

const OFF5 = [-.85, -.42, 0, .42, .85], OFF3 = [-.55, 0, .55], FINE = [-.3, 0, .3];
const D = Math.PI / 180;
export function angleTo(cam, t) { // true angle between aim and target, degrees
  const s = Math.sin(cam.pitch * D) * Math.sin(t.pitch * D) + Math.cos(cam.pitch * D) * Math.cos(t.pitch * D) * Math.cos((cam.yaw - t.yaw) * D);
  return Math.acos(clamp(s, -1, 1)) / D;
}

export const PHASES = {
  h: { title: 'Horizontal', how: 'Snap to each red head and fire. Hip fire, headshots only.', mags: [18, 30, 42, 55, 68], warm: 35, r: 2.1 },
  v: { title: 'Vertical', how: 'Same drill, but heads appear above and below you.', mags: [9, 13, 17, 21], warm: 14, r: 2.1 },
  ads1: { title: 'ADS 1x', how: 'Small corrections onto each head, then stay on the moving one. No need to fire while tracking.', mags: [3, 5, 8], warm: 5, r: 1, track: { time: 5, speed: 13, r: 1.7 } },
  ads25: { title: 'ADS 2.5x', how: 'The same through a 2.5x scope.', mags: [1.6, 2.8, 4.2], warm: 2.8, r: .5, track: { time: 5, speed: 5.5, r: .8 } }
};

function mirrored(list, r) { // each value played twice, second half reversed: cancels warm-up effects
  const a = [...list]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return [...a, ...[...a].reverse()];
}

export class Sim {
  // mode: 'full' | 'quick' | 'check' | 'range'
  constructor({ mode, scale, current, best, stick, seed = Date.now(), on = () => {} }) {
    Object.assign(this, { mode, scale, stick, on, current, best });
    this.r = rng(seed);
    this.cam = { yaw: 0, pitch: 0 };
    this.target = null; this.time = 0; this.state = 'ready'; this.fireWas = true;
    this.found = {}; this.obs = {}; this.done = 0;
    this.speed = { h: scale.hip(current.h), v: scale.hip(current.v) };
    this.start = {
      h: scale.hip(current.h), v: scale.hip(current.v),
      ads1: scale.ads('ads1', current.h, current.ads1), ads25: scale.ads('ads25', current.h, current.ads25)
    };
    this.order = mode === 'full' ? ['h', 'v', 'ads1', 'ads25'] : mode === 'quick' ? ['h', 'v', 'ads1'] : ['h'];
    this.total = mode === 'full' ? 16 + 10 + 16 + 10 : mode === 'quick' ? 10 + 6 + 10 : mode === 'check' ? 8 : 0;
    this.pi = -1; this.shots = 0; this.hits = 0;
    if (mode === 'range') { this.phase = 'h'; this.state = 'play'; this.block = { targets: [], i: 0 }; this.spawnRange(); }
    else this.nextPhase();
  }
  get cfg() { return PHASES[this.phase]; }
  get progress() { return this.total ? this.done / this.total : 0; }

  // --- plan ---
  nextPhase() {
    this.pi++;
    if (this.pi >= this.order.length) return this.finish();
    this.phase = this.order[this.pi]; this.obs[this.phase] = []; this.stage = 1; this.target = null;
    if (this.mode === 'check') {
      this.queue = [0, 1, 1, 0, 1, 0, 0, 1];
    } else {
      const off = this.mode === 'quick' && this.phase === 'v' ? OFF3 : OFF5;
      this.queue = mirrored(off.map(o => this.limit(this.start[this.phase] * 2 ** o)), this.r);
    }
    this.state = 'ready'; this.on('phase', this.phase);
  }
  limit(v) { // only test speeds the in-game slider can reach
    if (this.phase === 'h' || this.phase === 'v') return clamp(v, this.scale.hip(1), this.scale.hip(100));
    const h = this.slider('h');
    return clamp(v, this.scale.ads(this.phase, h, 1), this.scale.ads(this.phase, h, 200));
  }
  slider(axis) { const f = this.found[axis]; return f ? clamp(Math.round(this.scale.toHip(f.speed)), 1, 100) : this.current[axis]; }
  begin() { if (this.state === 'ready') this.nextBlock(); }
  restartBlock() { // after a pause: replay the interrupted block from the start
    if (this.mode === 'range' || this.state === 'ready' || this.state === 'over') return;
    if (this.target?.track) this.obs[this.phase].pop(); // its flick half was already scored
    this.queue.unshift(this.block.value); this.nextBlock();
  }
  nextBlock() {
    if (!this.queue.length) {
      const long = this.mode === 'full' && (this.phase === 'h' || this.phase === 'ads1');
      if (this.mode !== 'check') {
        const f = this.found[this.phase] = findPeak(this.obs[this.phase]);
        if (long && this.stage === 1) { this.stage = 2; this.queue = mirrored(FINE.map(o => this.limit(f.speed * 2 ** o)), this.r); return this.nextBlock(); }
      }
      return this.nextPhase();
    }
    const value = this.queue.shift(), p = this.phase;
    this.value = value;
    if (this.mode === 'check') { const s = value ? this.best : this.current; this.speed = { h: this.scale.hip(s.h), v: this.scale.hip(s.v) }; }
    else if (p === 'h') this.speed = { h: value, v: Math.min(value, this.start.v * value / this.start.h) };
    else if (p === 'v') this.speed = { h: this.scale.hip(this.slider('h')), v: value };
    else { const h = this.scale.hip(this.slider('h')), v = this.scale.hip(this.slider('v')); this.speed = { h: value, v: value * v / h }; }
    const mags = [...this.cfg.mags]; for (let i = mags.length - 1; i > 0; i--) { const j = Math.floor(this.r() * (i + 1)); [mags[i], mags[j]] = [mags[j], mags[i]]; }
    this.block = { value, mags: [this.cfg.warm, ...mags], i: 0, bits: 0, time: 0, over: 0, hits: 0, shots: 0 };
    this.target = null; this.state = 'gap'; this.wait = .8; this.on('block');
  }
  finish() {
    this.state = 'over'; this.target = null;
    this.on('over', this.mode === 'check' ? this.checkResult() : this.result());
  }
  result() {
    const f = this.found, s = this.scale, h = this.slider('h'), v = this.slider('v');
    const range = (a, b, fn, max) => [a, b].map(x => clamp(Math.round(fn(x)), 1, max));
    const out = { mode: this.mode, calibrated: s.calibrated, timed: s.timed, current: this.current, best: { ...this.current, h, v }, detail: {} };
    for (const p of this.order) {
      const ads = p.startsWith('ads'), fn = ads ? x => s.toAds(p, h, x) : s.toHip, max = ads ? 200 : 100, raw = fn(f[p].speed);
      if (ads) out.best[p] = clamp(Math.round(raw), 1, max);
      const [lo, hi] = range(f[p].low, f[p].high, fn, max);
      const over = this.obs[p].filter(o => o.over != null), mid = f[p].speed;
      out.detail[p] = {
        lo, hi, confidence: f[p].confidence, edge: f[p].edge, limit: raw > max ? 'max' : raw < 1 ? 'min' : null, speed: Math.round(mid),
        points: f[p].points.map(q => ({ s: fn(q.speed), y: q.y })), curve: f[p].curve.map(q => ({ s: fn(q.speed), y: q.y })),
        overFast: mean(over.filter(o => o.speed > mid * 1.2).map(o => o.over)), overNear: mean(over.filter(o => o.speed <= mid * 1.2 && o.speed >= mid / 1.2).map(o => o.over))
      };
    }
    // Not tested in quick mode: hold the same 2.5x turn speed after the hip-fire change.
    if (!f.ads25) out.best.ads25 = clamp(Math.round(s.toAds('ads25', h, this.start.ads25)), 1, 200);
    return out;
  }
  checkResult() {
    const o = this.obs.h, g = k => o.filter(x => x.speed === k).map(x => x.y);
    const a = g(0), b = g(1), d = mean(b) - mean(a);
    const v = x => x.reduce((s, y) => s + (y - mean(x)) ** 2, 0) / (x.length - 1);
    const se = Math.sqrt(v(a) / a.length + v(b) / b.length);
    return { mode: 'check', gain: d / mean(a), clear: Math.abs(d) > 2 * se };
  }

  // --- targets ---
  spawn(mag) {
    const c = this.cam, side = this.r() < .5 ? -1 : 1; let dy, dp;
    if (this.phase === 'v') { dp = mag * (c.pitch + mag * side > 24 || c.pitch + mag * side < -20 ? -side : side); dy = (this.r() - .5) * 6; }
    else if (this.phase === 'h') { dy = mag * side; dp = (this.r() * 10 - 5) - c.pitch; }
    else { const a = (this.r() - .5) * 1.4; dy = Math.cos(a) * mag * side; dp = Math.sin(a) * mag * (c.pitch > 8 ? -1 : c.pitch < -8 ? 1 : this.r() < .5 ? -1 : 1); }
    this.put(c.yaw + dy, c.pitch + dp);
  }
  spawnRange() {
    const ads = this.ads; this.phase = ads ? 'ads1' : 'h';
    const m = this.cfg.mags; this.spawn(m[Math.floor(this.r() * m.length)]);
  }
  put(yaw, pitch) {
    const t = this.target = { yaw, pitch: clamp(pitch, -30, 34), r: this.cfg.r, born: this.time };
    t.dist = angleTo(this.cam, t); t.from = { ...this.cam }; t.over = false;
  }
  startTrack() {
    const k = this.cfg.track, t = { yaw: this.cam.yaw, pitch: this.cam.pitch, r: this.cfg.r, track: true, born: this.time };
    this.target = t; this.tr = { left: k.time + .8, dir: this.r() < .5 ? -1 : 1, vel: 0, turn: .8, sum: 0, n: 0, home: t.yaw };
  }

  // --- one frame. input: {x, y, fire} raw stick -1..1, y down positive ---
  step(dt, input) {
    dt = Math.min(dt, .05); this.time += dt;
    const fire = input.fire && !this.fireWas; this.fireWas = input.fire;
    const [x, y] = shape(input.x, input.y, this.stick.dead, this.stick.exp);
    if (this.state === 'ready' || this.state === 'over') return;
    this.cam.yaw += x * this.speed.h * dt; this.cam.pitch = clamp(this.cam.pitch - y * this.speed.v * dt, -80, 80);
    if (this.state === 'gap') { this.wait -= dt; if (this.wait <= 0) { this.state = 'play'; this.spawn(this.block.mags[0]); } return; }
    const t = this.target, b = this.block, err = angleTo(this.cam, t);
    if (t.track) return this.stepTrack(dt, err);
    // passed the head on the way there?
    if (!t.over) {
      const ty = t.yaw - t.from.yaw, tp = t.pitch - t.from.pitch, L = Math.hypot(ty, tp) || 1;
      if (((this.cam.yaw - t.from.yaw) * ty + (this.cam.pitch - t.from.pitch) * tp) / L > L + t.r * 1.5) t.over = true;
    }
    const age = this.time - t.born, warm = this.mode !== 'range' && b.i === 0;
    if (fire) { this.shots++; if (!warm) b.shots++; this.on(err <= t.r ? 'hit' : 'miss'); if (err <= t.r) this.hits++; }
    const hit = fire && err <= t.r;
    if (this.mode === 'range') { if (hit) this.spawnRange(); return; }
    if (!hit && age < 4) return;
    if (!warm) { b.time += age; if (hit) { b.hits++; b.bits += Math.log2(1 + t.dist / (2 * t.r)); } if (t.over) b.over++; }
    if (++b.i < b.mags.length) return this.spawn(b.mags[b.i]);
    this.obs[this.phase].push({ speed: b.value, y: b.bits / b.time, kind: 'flick', over: b.over / (b.mags.length - 1) });
    if (this.cfg.track) return this.startTrack();
    this.done++; this.nextBlock();
  }
  stepTrack(dt, err) {
    const k = this.cfg.track, q = this.tr, t = this.target;
    q.turn -= dt; q.left -= dt;
    if (q.turn <= 0) { q.dir *= -1; q.turn = .45 + this.r() * .7; }
    if (Math.abs(t.yaw - q.home) > k.speed * 1.6) q.dir = Math.sign(q.home - t.yaw);
    q.vel += (q.dir * k.speed - q.vel) * Math.min(1, dt * 9); t.yaw += q.vel * dt;
    if (q.left < k.time) { q.sum += Math.exp(-((err / k.r) ** 2) / 2) * dt; q.n += dt; }
    this.onHead = err <= t.r;
    if (q.left <= 0) { this.obs[this.phase].push({ speed: this.block.value, y: q.sum / q.n, kind: 'track' }); this.done++; this.nextBlock(); }
  }
  // free range: change sensitivity live
  setRange(cur, ads) {
    const was = this.ads; this.ads = ads;
    const h = this.scale.hip(cur.h), v = this.scale.hip(cur.v), k = ads ? this.scale.ads('ads1', cur.h, cur.ads1) / h : 1;
    this.speed = { h: h * k, v: v * k }; if (was !== ads && this.target) this.phase = ads ? 'ads1' : 'h';
  }
}
