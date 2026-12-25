import test from 'node:test'; import assert from 'node:assert/strict';
import { analyse, fovFor, focalFor } from '../measure.js';
import { makeScale, refit, rampTurned, INSTANT } from '../fit.js';
import { Sim } from '../sim.js';
import { clip, room } from './synth.mjs';
const W = (time, o = {}) => ({ do: 'wait', time, ...o }), H = (time, speed, o = {}) => ({ do: 'h', time, speed, ...o }), V = (time, speed, o = {}) => ({ do: 'v', time, speed, ...o });
const R = { g0: .55, d: .25, len: .3 }, close = (a, b, f, what) => assert.ok(Math.abs(a / b - 1) < f, `${what}: ${a} should be near ${b}`);

test('turn, vertical and speed-up come back out of a made-up clip', async () => {
  const [h, v, ...rest] = await analyse(clip([W(1), H(3.4, 200, { ramp: R }), W(1), W(.6, { from: -82 }), V(1.7, 130, { ramp: R }), W(.8)]));
  assert.equal(rest.length, 0); close(h.speed, 200, .003, 'turn'); close(v.speed, 130, .03, 'vertical'); close(h.fov, 60, .02, 'fov');
  for (let t = .1; t < 1; t += .1) assert.ok(Math.abs(rampTurned(h.ramp, t) - rampTurned(R, t)) * 200 < 2, `speed-up at ${t}`);
});
test('aiming through a 2.5x scope at 30 frames a second', async () => {
  const fov = fovFor(focalFor(60) * 2.5), [m] = await analyse(clip([W(1, { fov, ads: true }), H(10, 52), W(1)], { fps: 30, pano: room(22) }));
  close(m.speed, 52, .003, 'turn'); close(m.view / focalFor(60), 2.5, .03, 'zoom'); assert.deepEqual(m.ramp, INSTANT);
});
test('a slanted stick that makes the view creep up, and dropped frames', async () => {
  const [m] = await analyse(clip([W(1), H(3.2, 240, { ramp: R, drift: .05 }), W(1)], { drop: .04, pano: room(7) })); close(m.speed, 240, .004, 'turn'); assert.ok(m.drift > 8);
});
test('one long clip with turns, menus, wandering, spray and flicks mixed in', async () => {
  const f25 = fovFor(focalFor(60) * 2.5), quick = [H(.25, 200), W(.4), H(.3, -200), W(.4), H(.2, 200), W(.5)];
  const c = clip([W(.7), H(4.2, 200, { ramp: R }), W(.7), { do: 'look', time: 3 }, V(1.6, -60), W(.6), V(1.9, 130, { ramp: R }), W(.6), { do: 'menu', time: 2.5 }, W(.7, { from: 0 }), H(3.4, 290, { ramp: R }), W(.7), ...quick, W(.6, { fov: 54, ads: true }), H(5, 120, { ramp: R }), W(.6), { do: 'spray', time: 2 }, W(.6, { fov: f25 }), H(12, 50, { ramp: R }), W(.7)], { fps: 30 });
  const all = await analyse(c), h = all.filter(m => m.axis === 'h' && m.speed), v = all.filter(m => m.axis === 'v' && m.speed).map(m => m.speed);
  assert.equal(h.length, 4); [200, 290, 120, 50].forEach((s, i) => close(h[i].speed, s, .004, 'turn ' + i)); close(Math.max(...v), 130, .03, 'vertical'); assert.ok(v.every(s => s < 135));
});
test('a very fast turn, in a 4:3 picture stretched wide', async () => {
  const c = clip([W(.7, { fov: 74 }), H(2.4, 540, { ramp: { g0: .5, d: .05, len: .12 } }), W(.7), W(.6, { from: -82 }), V(1, 230), W(.6)], { stretch: 4 / 3, pano: room(5, false, 90) });
  for (const o of [{ fov: 74 }, { fov: 60 }, { fov: 74, stretch: 4 / 3 }]) { const all = await analyse(c, o), h = all.find(m => m.axis === 'h'), v = all.find(m => m.axis === 'v'); close(h.speed, 540, .003, 'turn'); close(v.speed, 230, .03, 'vertical'); close(h.fov, 74, .03, 'fov'); close(all.stretch, 4 / 3, .01, 'shape'); }
});
test('less than a full turn is refused, not guessed', async () => {
  const found = await analyse(clip([W(1), H(1.2, 200), W(1)])); assert.ok(found.length && found.every(m => !m.speed));
});

const cur = { h: 50, v: 45, ads1: 50, ads25: 50 }, stick = { dead: 0, exp: 1 };
test('three measured values, and vertical on its own', () => {
  const s = makeScale(cur, { hipA: { slider: 50, speed: 180 }, hipB: { slider: 80, speed: 330 }, hipC: { slider: 20, speed: 60 }, v: { slider: 45, speed: 80 } });
  for (const [k, v] of [[20, 60], [50, 180], [80, 330], [65, 255], [90, 380]]) { assert.ok(Math.abs(s.hip(k) - v) < 1e-9); assert.ok(Math.abs(s.toHip(v) - k) < 1e-9); }
  assert.ok(Math.abs(s.vert(45) - 80) < 1e-9 && Math.abs(s.toVert(s.vert(70)) - 70) < 1e-9);
  assert.ok(Math.abs(makeScale(cur, { hipA: { slider: 50, speed: 180 }, hipB: { slider: 80, speed: 90 } }).hip(100) - 360) < 1e-9);
});
test('the drills speed up the way the clip did', () => {
  const scale = makeScale(cur, { hipA: { slider: 50, speed: 200, ramp: R } }), turn = fps => { const s = new Sim({ mode: 'range', scale, current: cur, stick, seed: 1 }); s.setRange(cur, false); for (let i = 0; i < fps * .8; i++) s.step(1 / fps, { x: 1, y: 0 }); return s; };
  for (const fps of [30, 60, 144]) assert.ok(Math.abs(turn(fps).cam.yaw - 200 * rampTurned(R, .8)) < 1.5);
  const s = turn(60), a = s.cam.yaw; s.step(.01, { x: -1, y: 0 }); assert.ok(Math.abs((a - s.cam.yaw) / .01 - 110) < 1); // turning back starts over
});
test('measuring after a test corrects its numbers', () => {
  const pts = [{ v: 200, y: 1 }], q = { speed: 240, low: 200, high: 280, points: pts, curve: pts }, R = { current: cur, raw: { h: q, v: q, ads25: { carry: true } } };
  const a = refit(R, makeScale(cur, { hipA: { slider: 50, speed: 200 }, ads25: { slider: 50, hipSlider: 50, speed: 80 } })), b = refit(R, makeScale(cur, { hipA: { slider: 50, speed: 300 }, v: { slider: 50, speed: 200 } }));
  assert.equal(a.best.h, 60); assert.equal(b.best.h, 40); assert.equal(b.best.v, 60); assert.equal(a.best.ads25, 42); assert.equal(b.detail.h.lo, 33);
});
