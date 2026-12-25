// The aim test itself. No drawing and no DOM, so it can be run by tests.
import { clamp, mean, rng, findPeak, shape, rampAt, feelOf, KINDS } from './fit.js';

const OFF5 = [-.85, -.42, 0, .42, .85], OFF3 = [-.55, 0, .55], FINE = [-.3, 0, .3];
const D = Math.PI / 180;
export function angleTo(cam, t) { // true angle between aim and target, degrees
  const s = Math.sin(cam.pitch * D) * Math.sin(t.pitch * D) + Math.cos(cam.pitch * D) * Math.cos(t.pitch * D) * Math.cos((cam.yaw - t.yaw) * D);
  return Math.acos(clamp(s, -1, 1)) / D;
}

export const PHASES = {
  h: { title: 'Horizontal', how: 'Snap to each red head and fire. Hip fire, headshots only.', mags: [18, 30, 42, 55, 68], far: 40, warm: 35, r: 2.1 },
  v: { title: 'Vertical', how: 'The same with heads above and below you. Then the 1x sight comes up: hold fire and pull down to keep the spray on the head.', mags: [9, 13, 17, 21], far: 15, warm: 14, r: 2.1, spray: true },
  ads1: { title: 'ADS 1x', how: 'Small corrections onto each head, then stay on the moving one without firing. Last, hold fire and control the spray.', mags: [3, 5, 8], far: 6, spray: true, warm: 5, r: 1, track: { time: 5, speed: 13, r: 1.7 } },
  ads25: { title: 'ADS 2.5x', how: 'The same through a 2.5x scope, without the spray.', mags: [1.6, 2.8, 4.2], far: 3.5, warm: 2.8, r: .5, track: { time: 5, speed: 5.5, r: .8 } }
};

// Spray: a fast automatic rifle, read from three full magazines in one real recording. climb holds [shot, degrees up, degrees right] so far;
// shots in between are evenly spaced. Real sprays differ a little every time, so each shot does here too.
export const GUN = { gap: 1.53 / 26, time: 1.53, r: 1.3, climb: [[0, 0, 0], [5, 5, -.2], [10, 9, 1], [15, 14, 2], [20, 18, 3], [26, 22, 4]] };
export function kick(shot) { // how far one shot moves the view: [up, right] in degrees
  const c = GUN.climb, i = Math.max(1, c.findIndex(p => p[0] >= shot)), a = c[i], b = c[i - 1]; if (shot > c.at(-1)[0]) return [0, 0];
  return [(a[1] - b[1]) / (a[0] - b[0]), (a[2] - b[2]) / (a[0] - b[0])];
}

function mirrored(list, r) { // each value played twice, second half reversed: cancels warm-up effects
  const a = [...list]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return [...a, ...[...a].reverse()];
}

export class Sim {
  // mode: 'full' | 'quick' | 'check' | 'range'
  constructor({ mode, scale, current, best, stick, centre = {}, seed = Date.now(), on = () => {} }) {
    Object.assign(this, { mode, scale, stick, on, current, best });
    this.r = rng(seed);
    this.cam = { yaw: 0, pitch: 0 };
    this.target = null; this.time = 0; this.state = 'ready'; this.fireWas = true;
    this.found = {}; this.obs = {}; this.done = 0;
    this.speed = { h: scale.hip(current.h), v: scale.vert(current.v) }; this.held = 0; this.dir = [0, 0];
    this.start = {
      h: scale.hip(current.h), v: scale.vert(current.v),
      ads1: scale.ads('ads1', current.h, current.ads1), ads25: scale.ads('ads25', current.h, current.ads25), ...centre // earlier tests say where to look
    };
    this.order = mode === 'full' ? ['h', 'v', 'ads1', 'ads25'] : mode === 'quick' ? ['h', 'v', 'ads1'] : ['h'];
    this.total = mode === 'full' ? 16 + 10 + 16 + 10 : mode === 'quick' ? 10 + 6 + 10 : mode === 'check' ? 8 : 0;
    this.pi = -1; this.shots = 0; this.hits = 0;
    if (mode === 'range') { this.phase = 'h'; this.state = 'play'; this.block = { targets: [], i: 0 }; this.spawnRange(); }
    else this.nextPhase();
  }
  get cfg() { return PHASES[this.phase]; }
  get view() { return this.target?.spray ? 'ads1' : this.phase; } // which sight is up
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
    if (this.phase === 'h') return clamp(v, this.scale.hip(1), this.scale.hip(100));
    if (this.phase === 'v') return clamp(v, this.scale.vert(1), this.scale.vert(100));
    const h = this.slider('h');
    return clamp(v, this.scale.ads(this.phase, h, 1), this.scale.ads(this.phase, h, 200));
  }
  slider(axis) { const f = this.found[axis]; return f ? clamp(Math.round(axis === 'v' ? this.scale.toVert(f.speed) : this.scale.toHip(f.speed)), 1, 100) : this.current[axis]; }
  begin() { if (this.state === 'ready') this.nextBlock(); }
  restartBlock() { // after a pause: replay the interrupted block from the start
    if (this.mode === 'range' || this.state === 'ready' || this.state === 'over') return;
    this.obs[this.phase].length = this.block.from; // drop what this round had already scored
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
    if (this.mode === 'check') { const s = value ? this.best : this.current; this.speed = { h: this.scale.hip(s.h), v: this.scale.vert(s.v) }; }
    else if (p === 'h') this.speed = { h: value, v: Math.min(value, this.start.v * value / this.start.h) };
    else if (p === 'v') this.speed = { h: this.scale.hip(this.slider('h')), v: value };
    else { const h = this.scale.hip(this.slider('h')), v = this.scale.vert(this.slider('v')); this.speed = { h: value, v: value * v / h }; }
    const mags = [...this.cfg.mags]; for (let i = mags.length - 1; i > 0; i--) { const j = Math.floor(this.r() * (i + 1)); [mags[i], mags[j]] = [mags[j], mags[i]]; }
    this.block = { value, mags: [this.cfg.warm, ...mags], i: 0, over: 0, from: this.obs[p]?.length || 0, sum: {} };
    this.target = null; this.state = 'gap'; this.wait = .8; this.on('block');
  }
  finish() {
    this.state = 'over'; this.target = null;
    this.on('over', this.mode === 'check' ? this.checkResult() : this.result());
  }
  result() {
    const obs = {}; for (const p of this.order) obs[p] = this.obs[p].map(o => [+o.speed.toFixed(1), +o.y.toFixed(3), KINDS.indexOf(o.kind), ...(o.over != null ? [+o.over.toFixed(2)] : [])]);
    const ramp = this.scale.ramp('h'); return { id: Date.now(), mode: this.mode, current: this.current, feel: feelOf(this.stick, ramp), ramp, obs };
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
    this.put(c.yaw + dy, c.pitch + dp); this.target.want = mag;
  }
  spawnRange() {
    const ads = this.ads; this.phase = ads ? 'ads1' : 'h';
    const m = this.cfg.mags; this.spawn(m[Math.floor(this.r() * m.length)]);
  }
  put(yaw, pitch) {
    const t = this.target = { yaw, pitch: clamp(pitch, -30, 34), r: this.cfg.r, born: this.time };
    t.dist = t.want = angleTo(this.cam, t); t.from = { ...this.cam }; t.over = false;
  }
  startTrack() {
    const k = this.cfg.track, t = { yaw: this.cam.yaw, pitch: this.cam.pitch, r: this.cfg.r, track: true, born: this.time };
    this.target = t; this.tr = { left: k.time + .8, dir: this.r() < .5 ? -1 : 1, vel: 0, turn: .8, sum: 0, n: 0, home: t.yaw };
  }

  // Siege's own speed-up: how much of full speed the view has reached since this push of the stick began
  gain(x, y, dt) {
    if (!x && !y || x * this.dir[0] + y * this.dir[1] < 0) this.held = 0;
    this.dir = [x, y]; if (!x && !y) return 0;
    this.held += dt; return rampAt(this.scale.ramp(this.view), this.held - dt / 2);
  }

  // --- one frame. input: {x, y, fire} raw stick -1..1, y down positive ---
  step(dt, input) {
    dt = Math.min(dt, .05); this.time += dt;
    const fire = input.fire && !this.fireWas; this.fireWas = input.fire;
    const [x, y] = shape(input.x, input.y, this.stick.dead, this.stick.exp);
    if (this.state === 'ready' || this.state === 'over') return;
    const g = this.gain(x, y, dt);
    this.cam.yaw += x * g * this.speed.h * dt; this.cam.pitch = clamp(this.cam.pitch - y * g * this.speed.v * dt, -80, 80);
    if (this.state === 'gap') { this.wait -= dt; if (this.wait <= 0) { this.state = 'play'; this.spawn(this.block.mags[0]); } return; }
    const t = this.target, b = this.block, err = angleTo(this.cam, t);
    if (t.track) return this.stepTrack(dt, err);
    if (t.spray) return this.stepSpray(dt, err, input.fire);
    // passed the head on the way there?
    if (!t.over) {
      const ty = t.yaw - t.from.yaw, tp = t.pitch - t.from.pitch, L = Math.hypot(ty, tp) || 1;
      if (((this.cam.yaw - t.from.yaw) * ty + (this.cam.pitch - t.from.pitch) * tp) / L > L + t.r * 1.5) t.over = true;
    }
    const age = this.time - t.born, warm = this.mode !== 'range' && b.i === 0;
    if (fire) { this.shots++; this.on(err <= t.r ? 'hit' : 'miss'); if (err <= t.r) this.hits++; }
    const hit = fire && err <= t.r;
    if (this.mode === 'range') { if (hit) this.spawnRange(); return; }
    if (!hit && age < 4) return;
    if (!warm) { const g = b.sum[t.want > this.cfg.far ? 'wide' : 'near'] ||= { bits: 0, time: 0 }; g.time += age; if (hit) g.bits += Math.log2(1 + t.dist / (2 * t.r)); if (t.over) b.over++; }
    if (++b.i < b.mags.length) return this.spawn(b.mags[b.i]);
    for (const kind of ['wide', 'near']) this.score(b.sum[kind].bits / b.sum[kind].time, kind, kind === 'wide' ? b.over / (b.mags.length - 1) : null);
    if (this.cfg.track) return this.startTrack();
    if (this.cfg.spray) return this.startSpray();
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
    if (q.left <= 0) { this.score(q.sum / q.n, 'track'); if (this.cfg.spray) return this.startSpray(); this.done++; this.nextBlock(); }
  }
  score(y, kind, over = null) { this.obs[this.phase].push({ speed: this.block.value, y, kind, over }); }
  startSpray() {
    const c = this.cam; this.target = { yaw: c.yaw + (this.r() - .5) * 3, pitch: clamp(c.pitch + (this.r() - .5) * 3, -25, 25), r: GUN.r, spray: true, born: this.time };
    this.sp = { wait: 4, left: GUN.time, clock: 0, shot: 0, up: 0, side: 0, sum: 0 };
    if (this.phase === 'v') { const h = this.slider('h'), z = this.scale.ads('ads1', h, this.current.ads1) / this.scale.hip(h); this.speed = { h: this.scale.hip(h) * z, v: this.value * z }; } // the vertical value being tested, through a 1x sight
    this.on('spray');
  }
  stepSpray(dt, err, firing) {
    const q = this.sp, c = this.cam, t = this.target; this.onHead = err <= t.r;
    if (!q.on) { q.wait -= dt; if (firing && err <= t.r * 2) q.on = true; else { if (q.wait <= 0) { this.done++; this.nextBlock(); } return; } } // never fired: nothing to score
    q.left -= dt; if (firing) q.clock += dt;
    while (q.clock > 0) {
      q.clock -= GUN.gap; q.shot++; this.on('shot');
      const [up, side] = kick(q.shot); q.up += up * (.85 + this.r() * .3); q.side += side + (this.r() - .5) * .2;
    }
    const k = Math.min(1, dt / .05); c.pitch = clamp(c.pitch + q.up * k, -80, 80); c.yaw += q.side * k; q.up -= q.up * k; q.side -= q.side * k;
    if (firing) q.sum += Math.exp(-((err / t.r) ** 2) / 2) * dt;
    if (q.left <= 0) { this.score(q.sum / GUN.time, 'spray'); this.done++; this.nextBlock(); }
  }
  // free range: change sensitivity live
  setRange(cur, ads) {
    const was = this.ads; this.ads = ads;
    const h = this.scale.hip(cur.h), v = this.scale.vert(cur.v), k = ads ? this.scale.ads('ads1', cur.h, cur.ads1) / h : 1;
    this.speed = { h: h * k, v: v * k }; if (was !== ads && this.target) this.phase = ads ? 'ads1' : 'h';
  }
}
