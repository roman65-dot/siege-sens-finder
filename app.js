import * as T from './vendor/three.module.min.js';
import { makeScale, shape, clamp } from './fit.js';
import { Sim, PHASES } from './sim.js';
const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const KEY = 'siege-sens-v1', FIELDS = ['h', 'v', 'ads1', 'ads25', 'dead', 'fov', 'exp'], NAMES = { h: 'Horizontal', v: 'Vertical', ads1: 'ADS 1x', ads25: 'ADS 2.5x' };
const num = (v, lo, hi, d) => Number.isFinite(+v) && v !== '' && v !== null ? clamp(+v, lo, hi) : d;

// ---------- saved state ----------
let S = { set: {}, cal: {}, map: null, result: null };
try { S = { ...S, ...JSON.parse(localStorage.getItem(KEY)) }; } catch {}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch {} };
if (location.hash.startsWith('#r=')) {
  try {
    const q = JSON.parse(atob(decodeURIComponent(location.hash.slice(3))));
    S.set = q.set || {}; S.cal = q.cal || {}; S.result = q.result || null; save();
  } catch { /* damaged link: keep what this browser had */ }
  history.replaceState(null, '', location.pathname);
}
for (const f of FIELDS) { if (S.set[f] != null) $(f).value = S.set[f]; $(f).addEventListener('change', () => { read(); drawCal(); }); }
function read() {
  const g = (f, d) => { const e = $(f), v = num(e.value, +e.min || 0, +e.max || 9, d); e.value = v; return v; };
  S.set = { h: g('h', 50), v: g('v', 50), ads1: g('ads1', 50), ads25: g('ads25', 50), dead: g('dead', 10), fov: g('fov', 60), exp: +$('exp').value || 1.6 };
  save(); return S.set;
}
const scaleNow = () => {
  const cal = {};
  for (const r of CAL) { const c = S.cal[r.id], s = num(c?.sec, .2, 300, 0), k = num(c?.slider, 1, 200, 0); if (s && k) cal[r.id] = { slider: k, speed: 360 * r.turns / s, hipSlider: num(c.hip, 1, 100, S.set.h) }; }
  return makeScale(S.set, cal);
};

// ---------- timing spins ----------
const CAL = [
  { id: 'hipA', turns: 5, name: 'Hip fire', def: () => S.set.h, what: 'at your Horizontal value' },
  { id: 'hipB', turns: 5, name: 'Hip fire again', def: () => S.set.h > 55 ? S.set.h - 30 : S.set.h + 30, what: 'at a very different Horizontal value' },
  { id: 'ads1', turns: 3, name: 'Aiming, 1x sight', def: () => S.set.ads1, what: 'at your ADS 1x value' },
  { id: 'ads25', turns: 2, name: 'Aiming, 2.5x scope', def: () => S.set.ads25, what: 'at your ADS 2.5x value' }];
let timing = null, lastCal = 'hipA';
function drawCal() {
  $('cal').replaceChildren(...CAL.map(r => {
    const c = S.cal[r.id] || {}, slider = el('input', { type: 'number', min: 1, max: 200, value: c.slider ?? r.def(), id: 'c-s-' + r.id });
    const sec = el('input', { type: 'number', step: '.01', min: 0, value: c.sec ?? '', placeholder: 'seconds', id: 'c-t-' + r.id });
    const out = el('output', { textContent: c.sec > 0 ? Math.round(360 * r.turns / c.sec) + '° per second' : '' });
    const btn = el('button', { textContent: 'Start timer', id: 'c-b-' + r.id });
    const keep = () => { const t = num(sec.value, .2, 300, null); if (t) S.cal[r.id] = { sec: t, slider: num(slider.value, 1, 200, r.def()), hip: S.set.h }; else delete S.cal[r.id]; save(); drawCal(); };
    slider.onchange = () => { if (sec.value) keep(); }; sec.onchange = keep;
    btn.onclick = () => toggle(r.id);
    return el('div', { className: 'cal' }, el('div', {}, el('b', { textContent: `${r.name}, ${r.turns} full turns` }), r.what), el('label', { textContent: 'Slider' }, slider), el('label', { textContent: 'Seconds' }, sec), btn, out);
  }));
  const ok = S.cal.hipA?.sec > 0;
  $('calnote').textContent = ok ? (S.cal.ads1?.sec > 0 && S.cal.ads25?.sec > 0 ? 'Matched to your game.' : 'Horizontal and vertical are matched to your game. ADS numbers are estimates until you time the ADS rows below.') : 'Do the spin timing below first. Without it, the recommended numbers are only a rough guess.';
}
function toggle(id) {
  const b = $('c-b-' + id), now = performance.now();
  if (timing?.id === id) { const s = (now - timing.t) / 1000; timing = null; $('c-t-' + id).value = s.toFixed(2); $('c-t-' + id).onchange(); $('c-b-' + id).focus(); return; }
  if (timing) return;
  timing = { id, t: now }; lastCal = id; b.textContent = 'Stop'; b.className = 'on';
}
addEventListener('keydown', e => {
  if (e.code === 'Space' && !sim && !e.repeat) {
    const a = document.activeElement, m = a?.id?.match(/^c-[bst]-(.+)/);
    if (!timing && !m) return; // Space keeps its normal meaning elsewhere on the page
    e.preventDefault(); toggle(timing ? timing.id : m[1]);
  }
  if (e.code === 'Escape' && sim) pause();
});
addEventListener('keyup', e => { if (e.code === 'Space' && /^c-b-/.test(document.activeElement?.id || '')) e.preventDefault(); });

// ---------- controller ----------
const STD = { x: 2, y: 3, fire: { b: 7 }, ads: { b: 6 } };
let padId = null, prev = {};
const pads = () => [...(navigator.getGamepads?.() || [])].filter(Boolean);
function getPad() {
  const all = pads(); let p = all.find(q => q.index === padId);
  const active = all.find(q => q.buttons.some(b => b.pressed)); if (!p || (active && !p.buttons.some(b => b.pressed) && !sim)) p = active || p || all[0];
  if (p) padId = p.index; return p || null;
}
const mapFor = p => S.map?.id === p.id ? S.map : STD;
const pressed = (p, m) => m.b != null ? (p.buttons[m.b]?.value > .35 || !!p.buttons[m.b]?.pressed) : Math.abs((p.axes[m.a] ?? m.rest) - m.rest) > .5;
function readPad(p) { const m = mapFor(p); return { x: p.axes[m.x] || 0, y: p.axes[m.y] || 0, fire: pressed(p, m.fire), ads: pressed(p, m.ads) }; }
const edge = (p, i) => { const d = !!p?.buttons[i]?.pressed, was = prev[i]; prev[i] = d; return d && !was; };

let job = null; // drift check or remap in progress
$('drift').onclick = () => { job = { type: 'drift', t: performance.now(), max: 0 }; $('padmsg').textContent = 'Let go of the stick…'; };
$('remap').onclick = () => { const p = getPad(); if (!p) return; job = { type: 'map', step: 0, rest: [...p.axes], out: { id: p.id }, free: true }; $('padmsg').textContent = STEPS[0]; };
const STEPS = ['Push the right stick fully right.', 'Push the right stick fully down.', 'Pull the fire trigger.', 'Pull the aim trigger.'];
function runJob(p) {
  if (job.type === 'drift') {
    const t = performance.now() - job.t; if (t < 1000) return;
    const i = readPad(p); job.max = Math.max(job.max, Math.hypot(i.x, i.y));
    if (t > 4000) {
      const m = job.max * 100; job = null;
      if (m > 45) return $('padmsg').textContent = 'The stick was being moved. Let go and try again.';
      const d = Math.max(3, Math.ceil(m) + 2); $('dead').value = d; read();
      $('padmsg').textContent = `Resting movement ${m.toFixed(1)}%. Deadzone set to ${d}%, the lowest that hides it.`;
    }
    return;
  }
  const moved = p.axes.findIndex((a, i) => Math.abs(a - job.rest[i]) > .6), btn = p.buttons.findIndex(b => b.value > .6);
  if (!job.free) { if (moved < 0 && btn < 0) job.free = true; return; }
  const s = job.step; if (s < 2 ? moved < 0 : moved < 0 && btn < 0) return;
  if (s < 2) job.out[s ? 'y' : 'x'] = moved; else job.out[s === 2 ? 'fire' : 'ads'] = btn >= 0 ? { b: btn } : { a: moved, rest: job.rest[moved] };
  job.free = false; job.step++;
  if (job.step === 4) { S.map = job.out; save(); job = null; $('padmsg').textContent = 'Controller remapped.'; } else $('padmsg').textContent = STEPS[job.step];
}

// ---------- stick picture ----------
const pc = $('plot').getContext('2d'), trail = [];
function drawPlot(i) {
  const c = 320, R = 290, dead = num($('dead').value, 0, 50, 10) / 100; pc.clearRect(0, 0, 640, 640);
  const ring = (r, fill) => { pc.beginPath(); pc.arc(c, c, r, 0, 7); if (fill) { pc.fillStyle = fill; pc.fill(); } else pc.stroke(); };
  ring(R, '#131517'); pc.strokeStyle = '#4a5055'; pc.lineWidth = 2; ring(R * .75); ring(R * .5); ring(R * .25);
  pc.beginPath(); pc.moveTo(c - R, c); pc.lineTo(c + R, c); pc.moveTo(c, c - R); pc.lineTo(c, c + R); pc.stroke();
  ring(R * dead, '#000'); pc.strokeStyle = '#ffd60a'; pc.lineWidth = 3; ring(R * dead);
  trail.push([i.x, i.y]); if (trail.length > 40) trail.shift();
  pc.lineCap = 'round'; for (let k = 1; k < trail.length; k++) { pc.strokeStyle = `rgba(255,214,10,${k / 60})`; pc.lineWidth = 8; pc.beginPath(); pc.moveTo(c + trail[k - 1][0] * R, c + trail[k - 1][1] * R); pc.lineTo(c + trail[k][0] * R, c + trail[k][1] * R); pc.stroke(); }
  pc.beginPath(); pc.arc(c + i.x * R, c + i.y * R, 24, 0, 7); pc.fillStyle = '#ffd60a'; pc.fill();
}

// ---------- 3D range ----------
let gl = null;
function buildScene() {
  const r = new T.WebGLRenderer({ canvas: $('view'), antialias: true }); r.setPixelRatio(Math.min(devicePixelRatio, 2));
  const scene = new T.Scene(); scene.background = new T.Color('#dfe3e2');
  const cam = new T.PerspectiveCamera(60, 1, .05, 80); cam.rotation.order = 'YXZ';
  scene.add(new T.HemisphereLight('#ffffff', '#aab0ae', 2.4)); const sun = new T.DirectionalLight('#ffffff', 1.8); sun.position.set(4, 9, 6); scene.add(sun);
  // white simulation room with tiled walls, so motion is easy to read
  const tile = (bg, line, mark) => { const c = el('canvas', { width: 256, height: 256 }), g = c.getContext('2d'); g.fillStyle = bg; g.fillRect(0, 0, 256, 256); g.strokeStyle = line; g.lineWidth = 5; g.strokeRect(0, 0, 256, 256); if (mark) { g.lineWidth = 2; g.beginPath(); g.moveTo(128, 0); g.lineTo(128, 256); g.moveTo(0, 128); g.lineTo(256, 128); g.stroke(); } const t = new T.CanvasTexture(c); t.wrapS = t.wrapT = T.RepeatWrapping; t.colorSpace = T.SRGBColorSpace; t.anisotropy = 8; return t; };
  const W = 28, H = 14, wall = (w, h, tex, p, rot) => { const t = tex.clone(); t.repeat.set(w / 2, h / 2); const m = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshLambertMaterial({ map: t })); m.position.set(...p); m.rotation.set(...rot); scene.add(m); };
  const a = tile('#f4f6f5', '#b9c0be', true), f = tile('#c3c9c7', '#939b99', false);
  for (let i = 0; i < 4; i++) { const q = i * Math.PI / 2; wall(W, H, a, [-Math.sin(q) * W / 2, 0, -Math.cos(q) * W / 2], [0, q, 0]); }
  wall(W, W, f, [0, -H / 2, 0], [-Math.PI / 2, 0, 0]); wall(W, W, a, [0, H / 2, 0], [Math.PI / 2, 0, 0]);
  const box = (x, y, z, w, h, d, c) => { const m = new T.Mesh(new T.BoxGeometry(w, h, d), new T.MeshLambertMaterial({ color: c })); m.position.set(x, y, z); scene.add(m); };
  for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) box(x * 12.4, 0, z * 12.4, 1.6, H, 1.6, '#131517');
  for (const i of [-1, 1]) { box(i * 13.8, -5.2, 0, .5, 3.6, 7, '#565c61'); box(0, -5.2, i * 13.8, 7, 3.6, .5, '#7c8488'); }
  // a helmeted head; the red sphere is exactly the hit area
  const head = new T.Group(), skin = new T.MeshStandardMaterial({ color: '#e0261b', roughness: .55 }), dark = new T.MeshStandardMaterial({ color: '#131517', roughness: .3 });
  head.add(new T.Mesh(new T.SphereGeometry(1, 40, 28), skin));
  const visor = new T.Mesh(new T.SphereGeometry(1.015, 32, 12, Math.PI * .2, Math.PI * .6, Math.PI * .36, Math.PI * .17), dark); head.add(visor);
  scene.add(head); gl = { r, scene, cam, head, skin };
}
const D = Math.PI / 180;
function render() {
  const { r, scene, cam, head, skin } = gl, w = innerWidth, h = innerHeight;
  if (gl.w !== w || gl.h !== h) { r.setSize(w, h, false); gl.w = w; gl.h = h; }
  const base = S.set.fov, ph = sim.phase, z = ph === 'ads25' ? 2 * Math.atan(Math.tan(base * D / 2) / 2.5) / D : ph === 'ads1' ? base * .9 : base;
  cam.aspect = w / h; cam.fov += (z - cam.fov) * .35; cam.updateProjectionMatrix();
  cam.rotation.set(sim.cam.pitch * D, -sim.cam.yaw * D, 0);
  const t = sim.target; head.visible = !!t;
  if (t) {
    const d = 9, p = t.pitch * D, y = t.yaw * D; head.position.set(Math.sin(y) * Math.cos(p) * d, Math.sin(p) * d, -Math.cos(y) * Math.cos(p) * d);
    head.scale.setScalar(d * Math.sin(t.r * D)); head.lookAt(0, 0, 0); skin.color.set(t.track && sim.onHead ? '#ffb000' : '#e0261b');
  }
  $('game').classList.toggle('scoped', ph === 'ads25'); r.render(scene, cam);
}

// ---------- sound ----------
let ac; const beep = (f, len, vol) => { if (!ac) return; const o = ac.createOscillator(), g = ac.createGain(); o.frequency.value = f; o.type = 'triangle'; g.gain.setValueAtTime(vol, ac.currentTime); g.gain.exponentialRampToValueAtTime(.001, ac.currentTime + len); o.connect(g).connect(ac.destination); o.start(); o.stop(ac.currentTime + len); };

// ---------- running a test ----------
let sim = null, paused = false, live = null;
function start(mode) {
  const set = read(); try { if (!gl) buildScene(); } catch { $('padmsg').textContent = ''; $('pad').textContent = 'This browser has 3D graphics (WebGL) turned off, so the test can\'t run.'; return; }
  try { ac ||= new (window.AudioContext || window.webkitAudioContext)(); ac.resume(); } catch {}
  if (timing) { timing = null; drawCal(); }
  live = { ...set }; paused = false; job = null; $('setup').inert = true; $('game').hidden = false; document.body.style.overflow = 'hidden'; $('hud').hidden = false;
  document.documentElement.requestFullscreen?.().catch(() => {});
  sim = new Sim({ mode, scale: scaleNow(), current: set, best: S.result?.best, stick: { dead: set.dead / 100, exp: set.exp }, on: event });
  if (mode === 'range') { sim.setRange(live, false); $('card').hidden = true; } else showPhase();
  gl.cam.fov = set.fov;
}
function showPhase() {
  const check = sim.mode === 'check', c = PHASES[sim.phase], n = sim.order.indexOf(sim.phase) + 1;
  card(check ? 'Old against new' : `${c.title}: part ${n} of ${sim.order.length}`, check ? 'Eight short rounds. Your old and new sensitivity are mixed, and you won\'t be told which is which.' : c.how + ' The speed changes every round, so just aim naturally.', 'Start (A or ✕)');
}
function event(e, d) {
  if (e === 'phase' && sim) showPhase();
  if (e === 'hit') { beep(880, .09, .16); $('flash').animate([{ opacity: 1 }, { opacity: 0 }], 180); }
  if (e === 'miss') beep(150, .07, .1);
  if (e === 'over') {
    if (d.mode === 'check') S.result.check = { gain: d.gain, clear: d.clear }; else S.result = { ...d, date: new Date().toLocaleDateString() };
    save(); setTimeout(() => { quit(); drawResult(); $('results').scrollIntoView(); }, 0);
  }
}
function card(t, p, ok) { $('card-t').textContent = t; $('card-p').textContent = p; $('card-ok').textContent = ok; $('card').hidden = false; $('card-ok').focus(); }
function accept() {
  if (!sim || $('card').hidden) return; $('card').hidden = true;
  if (paused) { paused = false; sim.restartBlock(); } else sim.begin();
}
function pause(why) {
  if (!sim || paused || sim.state === 'ready') return; paused = true;
  card(why || 'Paused', sim.mode === 'range' ? 'Your range settings are kept until you leave.' : 'The current round restarts when you continue.', 'Continue (A or ✕)');
}
function quit() {
  if (sim?.mode === 'range') { for (const k of ['h', 'v']) if (live[k] !== S.set[k]) $(k).value = live[k]; read(); drawCal(); }
  sim = null; paused = false; $('game').hidden = true; $('setup').inert = false; document.body.style.overflow = ''; if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
}
$('card-ok').onclick = accept; $('card-quit').onclick = quit;
$('go-full').onclick = () => start('full'); $('go-quick').onclick = () => start('quick'); $('go-range').onclick = () => start('range');
addEventListener('blur', () => pause()); document.addEventListener('visibilitychange', () => document.hidden && pause());

// ---------- result ----------
const LABEL = { strong: 'Clear result', fair: 'Fairly clear', weak: 'Not clear yet' };
function drawResult() {
  const R = S.result, box = $('results'); if (!R?.best || !R.detail) { box.hidden = true; return; }
  box.hidden = false; const n = (v, d = 0) => Math.round(num(v, 0, 999, d));
  const rows = Object.keys(NAMES).filter(k => R.detail[k]).map(k => {
    const d = R.detail[k], b = n(R.best[k]), c = n(R.current[k]), lines = [];
    if (!d.edge && !d.limit) lines.push(`${LABEL[d.confidence] || LABEL.weak}. ` + (d.confidence === 'weak' ? `Your scores barely separated ${n(d.lo)} to ${n(d.hi)}, so run it again before changing much.` : `Anything from ${n(d.lo)} to ${n(d.hi)} should feel close.`));
    if (d.limit) lines.push(`You did best past the ${d.limit === 'max' ? 'top' : 'bottom'} of Siege's slider.`);
    else if (d.edge) lines.push(`Partial answer. You did best at the ${d.edge === 'high' ? 'fast' : 'slow'} end of what was tested, so your real best may be ${d.edge === 'high' ? 'higher' : 'lower'}. Use this as your current value and run it again.`);
    if (k.startsWith('ads') && R.calibrated && !R.timed?.[k]) lines.push(`This number is an estimate until you time the ${k === 'ads1' ? '1x' : '2.5x'} row below.`);
    if (d.overFast > d.overNear + .12) lines.push(`Faster settings made you overshoot ${Math.round(d.overFast * 100)}% of heads, against ${Math.round(d.overNear * 100)}% near this value.`);
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const row = el('div', { className: 'res' }, el('div', {}, el('h3', { textContent: NAMES[k] }), el('div', { className: 'num', textContent: b }), el('div', { className: 'was', textContent: b === c ? 'Same as you use now' : `You use ${c} now` })), el('div', {}, svg, ...lines.map(t => el('p', { textContent: t }))));
    queueMicrotask(() => chart(svg, d, b, c)); return row;
  });
  const head = [el('h2', { textContent: 'Your best Siege settings' })];
  if (!R.calibrated) head.push(el('p', { className: 'warn', textContent: 'These numbers are a rough guess, because the site wasn\'t matched to your game. Time your spins below, then test again.' }));
  if (!R.detail.ads25) head.push(el('p', { textContent: `ADS 2.5x wasn't tested. Use ${n(R.best.ads25)} to keep it turning at the speed you're used to.` }));
  if (R.check) head.push(el('p', { className: 'warn', textContent: !R.check.clear ? 'Old against new: too close to call. Keep whichever feels better.' : R.check.gain > 0 ? `Old against new: you were ${Math.round(R.check.gain * 100)}% better on the new horizontal and vertical settings.` : `Old against new: you were ${Math.round(-R.check.gain * 100)}% better on your old settings. Keep those, and retest another day.` }));
  const chk = el('button', { className: 'main', id: 'go-check', textContent: 'Blind test old against new', disabled: !getPad() }); chk.onclick = () => { const keep = S.set; for (const k of Object.keys(NAMES)) $(k).value = n(R.current[k], keep[k]); start('check'); };
  const cp = el('button', { textContent: 'Copy link' }); cp.onclick = async () => {
    const u = location.origin + location.pathname + '#r=' + encodeURIComponent(btoa(JSON.stringify({ set: S.set, cal: S.cal, result: slim(R) })));
    try { await navigator.clipboard.writeText(u); cp.textContent = 'Link copied'; } catch { prompt('Copy this link', u); }
  };
  const use = el('button', { textContent: 'Use these as my current settings' }); use.onclick = () => { for (const k of Object.keys(NAMES)) $(k).value = n(R.best[k]); read(); drawCal(); use.textContent = 'Saved as current'; };
  box.replaceChildren(...head, ...rows, el('div', { className: 'row' }, chk, use, cp));
}
const slim = R => { const f = a => a.map(p => ({ ...p, s: +p.s.toFixed(1), y: +p.y.toFixed(3) })); return { ...R, detail: Object.fromEntries(Object.entries(R.detail).map(([k, d]) => [k, { ...d, points: f(d.points), curve: f(d.curve.filter((_, i) => i % 4 === 0)) }])) }; };
function chart(svg, d, best, cur) {
  const w = svg.clientWidth || 500, h = 190, pts = [...d.points, ...d.curve].map(p => ({ s: +p.s || 0, y: +p.y || 0 })), ns = 'http://www.w3.org/2000/svg';
  const x0 = Math.min(...pts.map(p => p.s), cur), x1 = Math.max(...pts.map(p => p.s), cur), y0 = Math.min(...pts.map(p => p.y)), y1 = Math.max(...pts.map(p => p.y));
  const X = s => 14 + (s - x0) / (x1 - x0 || 1) * (w - 28), Y = y => 142 - (y - y0) / (y1 - y0 || 1) * 116;
  const add = (t, a, txt) => { const e = document.createElementNS(ns, t); for (const k in a) e.setAttribute(k, a[k]); if (txt) e.textContent = txt; svg.append(e); };
  svg.replaceChildren(); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', `Score by slider value, best at ${best}`);
  const a = X(clamp(+d.lo || x0, x0, x1)), b = X(clamp(+d.hi || x1, x0, x1)); add('rect', { x: a, y: 14, width: Math.max(4, b - a), height: 136, fill: '#ffd60a' });
  add('line', { x1: 0, x2: w, y1: 150, y2: 150, stroke: '#131517', 'stroke-width': 2 });
  for (const p of d.points) add('circle', { cx: X(+p.s), cy: Y(+p.y), r: 4.5, fill: '#565c61', 'fill-opacity': .55 });
  add('polyline', { points: d.curve.map(p => `${X(+p.s)},${Y(+p.y)}`).join(' '), fill: 'none', stroke: '#131517', 'stroke-width': 3 });
  const bx = X(clamp(best, x0, x1)); add('line', { x1: bx, x2: bx, y1: 14, y2: 150, stroke: '#d9281e', 'stroke-width': 3 });
  const lab = (s, t, w8) => { const x = X(clamp(s, x0, x1)); add('text', { x, y: 170, 'text-anchor': x < 60 ? 'start' : x > w - 60 ? 'end' : 'middle', 'font-size': 14, 'font-weight': w8 }, t); };
  lab(best, `best ${best}`, 700); if (Math.abs(X(clamp(cur, x0, x1)) - bx) > 90) lab(cur, `now ${cur}`, 400);
  add('text', { x: 0, y: 8, 'font-size': 13, fill: '#565c61' }, 'Higher is better aim');
}
let rw; addEventListener('resize', () => { clearTimeout(rw); rw = setTimeout(() => !sim && drawResult(), 150); });

// ---------- main loop ----------
let last = performance.now(), had = null;
function frame(now) {
  requestAnimationFrame(frame); const dt = (now - last) / 1000; last = now;
  const p = getPad(), name = p ? p.id.replace(/\(.*?\)/g, '').trim() || 'Controller' : null;
  if (name !== had) {
    had = name; $('pad').textContent = p ? `${name} connected` : 'No controller found. Plug it in or pair it, then press any button.';
    for (const b of ['go-full', 'go-quick', 'go-range', 'drift', 'remap', 'go-check']) if ($(b)) $(b).disabled = !p;
    if (!p) { job = null; pause('Controller disconnected'); } else if (p.mapping !== 'standard' && S.map?.id !== p.id) $('padmsg').textContent = 'This browser doesn\'t recognise your controller\'s layout. Use Remap if the stick picture looks wrong.';
  }
  const i = p ? readPad(p) : { x: 0, y: 0, fire: false, ads: false };
  const a = edge(p, 0), menu = edge(p, 9), up = edge(p, 12), down = edge(p, 13), left = edge(p, 14), right = edge(p, 15);
  if (!sim) { if (job && p) runJob(p); drawPlot(i); return; }
  if (!$('card').hidden) { if (a) accept(); } else {
    if (menu) pause();
    if (sim && !paused) {
      if (sim.mode === 'range') {
        const k = i.ads ? 'ads1' : 'h'; live[k] = clamp(live[k] + right - left, 1, i.ads ? 200 : 100); live.v = clamp(live.v + up - down, 1, 100); sim.setRange(live, i.ads);
      }
      sim.step(dt, i);
    }
  }
  if (!sim) return;
  $('hud-l').textContent = sim.mode === 'range' ? `Horizontal ${live.h}, vertical ${live.v}, ADS 1x ${live.ads1}` : sim.mode === 'check' ? 'Old against new' : sim.cfg.title;
  $('hud-r').textContent = sim.mode === 'range' ? 'D-pad changes sensitivity. Menu to leave.' : `${Math.round(sim.progress * 100)}% done`;
  $('bar').style.width = sim.progress * 100 + '%'; render();
}
read(); drawCal(); drawResult(); requestAnimationFrame(frame);
