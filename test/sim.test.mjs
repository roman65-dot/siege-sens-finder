import test from 'node:test'; import assert from 'node:assert/strict';
import { makeScale, findPeak, shape, rng, combine, refit, mean, INSTANT } from '../fit.js';
import { Sim, angleTo, kick } from '../sim.js';
const cur = { h: 50, v: 45, ads1: 50, ads25: 50 };
const SLOW = { hipA: { slider: 50, speed: 200, ramp: INSTANT }, v: { slider: 50, speed: 200 }, ads1: { slider: 50, hipSlider: 50, speed: 176.5 }, ads25: { slider: 50, hipSlider: 50, speed: 80 } }; // a made-up game
test('nothing measured yet: speeds come from the real recording, and your own always win', () => {
  const s = makeScale(cur, {}), near = (a, b) => assert.ok(Math.abs(a / b - 1) < .01, `${a} ${b}`);
  assert.equal(s.calibrated, false); near(s.hip(50), 540); near(s.vert(24), 250); near(s.ads('ads1', 52, 29), 281); near(s.ads('ads25', 51, 26), 102); assert.ok(s.ramp('h').len > .1);
  const mine = makeScale(cur, SLOW); near(mine.hip(50), 200); near(mine.vert(50), 200); near(mine.ads('ads25', 50, 50), 80); assert.equal(mine.ramp('ads1'), INSTANT);
});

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
      cool -= dt; i = { x, y, fire: angleTo(sim.cam, t) < t.r && cool <= 0 }; if (i.fire) cool = .15; if (t.spray) i.fire = true;
    }
    sim.step(dt, i);
  }
  return { test: out, out: out.obs ? refit(combine([out]), opts.scale) : out, seconds: sim.time };
}
test('whole session runs and follows the player', () => {
  const scale = makeScale(cur, SLOW), stick = { dead: 0, exp: 1 };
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
  const { out } = play({ mode: 'check', scale: makeScale(cur, SLOW), current: cur, best: { h: 70, v: 60 }, stick: { dead: 0, exp: 1 } }, { hip: 200, ads: 80 }, 4);
  assert.equal(out.mode, 'check'); assert.ok(Number.isFinite(out.gain)); 
});
test('pausing mid-tracking does not double count', () => {
  const sim = new Sim({ mode: 'quick', scale: makeScale(cur, SLOW), current: cur, stick: { dead: 0, exp: 1 }, seed: 1 });
  sim.phase = 'ads1'; sim.obs.ads1 = []; sim.queue = [80, 90]; sim.nextBlock();
  let n = 0; while (!sim.target?.track && n++ < 5000) sim.step(1 / 60, { x: 0, y: 0, fire: false });
  assert.equal(sim.obs.ads1.length, 2); sim.restartBlock(); assert.equal(sim.obs.ads1.length, 0); assert.equal(sim.block.value, 80);
});

const scale0 = makeScale(cur, SLOW), opts = { mode: 'quick', scale: scale0, current: cur, stick: { dead: 0, exp: 1 } };
test('several tests add up to a tighter answer', () => {
  const tests = [11, 12, 13, 14, 15].map((s, i) => ({ ...play(opts, { hip: 200, ads: 80 }, s).test, id: i * 864e5 + 1 })), wide = R => Math.log2(R.raw.v.high / R.raw.v.low);
  const one = mean(tests.map(t => wide(combine([t])))), all = combine(tests); console.log('vertical range, octaves: one test', one.toFixed(2), 'five', wide(all).toFixed(2), 'best h', refit(all, scale0).best.h);
  assert.equal(all.used, 5); assert.equal(all.days, 5); assert.ok(wide(all) < one * .85);
  const odd = combine([{ ...tests[0], feel: 'other' }, ...tests.slice(1)]); assert.equal(odd.used, 4); assert.equal(odd.left, 1);
});
test('playstyle shifts the answer toward the aim it needs', () => {
  const obs = []; for (const [i, s] of [100, 140, 200, 280, 390, 390, 280, 200, 140, 100].entries()) for (const [k, best] of [[0, 300], [1, 150]]) obs.push([s, 2 - .5 * Math.log2(s / best) ** 2 + (i % 2) * .02, k]);
  const at = style => combine([{ id: 1, feel: 'a', current: cur, obs: { h: obs } }], style).raw.h.speed, [e, b, a] = ['entry', 'balanced', 'anchor'].map(at); console.log('entry, balanced, anchor', [e, b, a].map(Math.round));
  assert.ok(e > b * 1.05 && b > a * 1.05);
});
test('the spray follows the recorded magazine', () => {
  const at = n => Array.from({ length: n }, (_, i) => kick(i + 1)).reduce(([u, s], [p, q]) => [u + p, s + q], [0, 0]).map(v => +v.toFixed(6));
  assert.deepEqual(at(5), [5, -.2]); assert.deepEqual(at(15), [14, 2]); assert.deepEqual(at(26), [22, 4]); assert.deepEqual(kick(27), [0, 0]);
});
test('spray climbs when left alone and scores when held', () => {
  const spray = pull => { const sim = new Sim({ ...opts, seed: 3 }); sim.phase = 'ads1'; sim.obs.ads1 = []; sim.queue = [80]; sim.nextBlock(); let n = 0; while (!sim.target?.spray && n++ < 9000) sim.step(1 / 60, { x: 0, y: 0, fire: false });
    Object.assign(sim.target, { yaw: sim.cam.yaw, pitch: sim.cam.pitch }); const p = sim.cam.pitch; let up = 0; while (sim.target?.spray) { const e = sim.cam.pitch - sim.target.pitch; sim.step(1 / 60, { x: 0, y: pull ? Math.max(-1, Math.min(1, e * .9)) : 0, fire: true }); if (sim.target?.spray) up = sim.cam.pitch - p; } return [up, sim.obs.ads1.find(o => o.kind === 'spray').y]; };
  const [climb, bad] = spray(false), [, good] = spray(true); console.log('spray climbs', climb.toFixed(1), 'scores', bad.toFixed(2), good.toFixed(2)); assert.ok(climb > 17 && climb < 25); assert.ok(good > bad * 1.8);
});
