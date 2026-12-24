import test from 'node:test'; import assert from 'node:assert/strict';
import { makeScale, findPeak, shape, rng } from '../fit.js';
import { Sim, angleTo } from '../sim.js';
const cur = { h: 50, v: 45, ads1: 50, ads25: 50 };

test('scale round trips, and timed spins set real speeds', () => {
  const s = makeScale(cur, { hipA: { slider: 50, speed: 180 }, hipB: { slider: 80, speed: 300 }, ads1: { slider: 60, hipSlider: 50, speed: 90 } });
  assert.ok(Math.abs(s.hip(50) - 180) < 1e-9 && Math.abs(s.hip(80) - 300) < 1e-9);
  assert.ok(Math.abs(s.toHip(s.hip(33)) - 33) < 1e-9);
  assert.ok(Math.abs(s.ads('ads1', 50, 60) - 90) < 1e-9);
  assert.ok(Math.abs(s.toAds('ads1', 70, s.ads('ads1', 70, 42)) - 42) < 1e-9);
});
test('deadzone', () => { assert.deepEqual(shape(.05, .05, .1, 1), [0, 0]); assert.ok(shape(1, 0, .1, 1.6)[0] > .999); });
test('findPeak recovers a known peak despite noise and warm-up', () => {
  const r = rng(3), raw = [];
  [...Array(4)].flatMap(() => [100, 140, 200, 280, 390]).forEach((s, i) => raw.push({ speed: s, kind: 'a', y: 3 - .8 * Math.log2(s / 230) ** 2 + i * .02 + (r() - .5) * .15 }));
  const p = findPeak(raw); assert.ok(p.speed > 205 && p.speed < 258, p.speed);
});
test('pure noise is reported as weak', () => {
  let weak = 0; for (let k = 0; k < 40; k++) { const r = rng(k); const raw = Array.from({ length: 10 }, (_, i) => ({ speed: 100 * 1.3 ** (i % 5), kind: 'a', y: 1 + r() * .3 })); if (findPeak(raw).confidence === 'weak') weak++; }
  console.log('noise flagged weak', weak, '/40'); assert.ok(weak >= 28);
});

// A simulated player: delayed view of the target, a comfortable turn speed, shaky thumb.
export function play(opts, comfort, seed) {
  let out; const r = rng(seed), sim = new Sim({ ...opts, seed, on: (e, d) => { if (e === 'over') out = d; } });
  const hist = []; let nx = 0, ny = 0, cool = 0, n = 0;
  while (!out && n++ < 3e5) {
    const dt = 1 / 60; let i = { x: 0, y: 0, fire: false };
    if (sim.state === 'ready') sim.begin();
    const t = sim.target;
    hist.push(t ? { dy: t.yaw - sim.cam.yaw, dp: t.pitch - sim.cam.pitch, t } : null);
    const o = hist[hist.length - 10];
    if (o && o.t === t) {
      // stick deflection is tuned to the comfortable speed; other speeds over/undershoot; fixed thumb noise scales with speed
      const c = sim.phase.startsWith('ads') ? comfort.ads : comfort.hip, g = c / 5.5;
      nx += (r() - .5) * .09 - nx * .12; ny += (r() - .5) * .09 - ny * .12;
      let x = o.dy / g + nx, y = -o.dp / g + ny; const m = Math.hypot(x, y); if (m > 1) { x /= m; y /= m; }
      cool -= dt; i = { x, y, fire: angleTo(sim.cam, t) < t.r && cool <= 0 }; if (i.fire) cool = .15;
    }
    sim.step(dt, i);
  }
  return { out, seconds: sim.time };
}
test('whole session runs and follows the player', () => {
  const scale = makeScale(cur, {}), stick = { dead: 0, exp: 1 };
  for (const mode of ['quick', 'full']) {
    const rows = [120, 200, 340].map(hip => {
      const runs = [1, 2, 3, 4, 5].map(s => play({ mode, scale, current: cur, stick }, { hip, ads: hip * .4 }, s));
      const hs = runs.map(q => q.out.best.h).sort((a, b) => a - b);
      console.log(mode, 'comfort', hip, 'h', hs, 'v', runs.map(q => q.out.best.v), 'ads1', runs.map(q => q.out.best.ads1), 'conf', runs.map(q => q.out.detail.h.confidence).join(), 'secs', Math.round(runs[0].seconds));
      return hs[2];
    });
    assert.ok(rows[0] <= rows[1] && rows[1] <= rows[2] && rows[0] < rows[2], rows.join());
  }
});
test('blind check finishes', () => {
  const { out } = play({ mode: 'check', scale: makeScale(cur, {}), current: cur, best: { h: 70, v: 60 }, stick: { dead: 0, exp: 1 } }, { hip: 200, ads: 80 }, 4);
  assert.equal(out.mode, 'check'); assert.ok(Number.isFinite(out.gain)); 
});
test('pausing mid-tracking does not double count', () => {
  const sim = new Sim({ mode: 'quick', scale: makeScale(cur, {}), current: cur, stick: { dead: 0, exp: 1 }, seed: 1 });
  sim.phase = 'ads1'; sim.obs.ads1 = []; sim.queue = [80, 90]; sim.nextBlock();
  let n = 0; while (!sim.target?.track && n++ < 5000) sim.step(1 / 60, { x: 0, y: 0, fire: false });
  assert.equal(sim.obs.ads1.length, 1); sim.restartBlock(); assert.equal(sim.obs.ads1.length, 0); assert.equal(sim.block.value, 80);
});
