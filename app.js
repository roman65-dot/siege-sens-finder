import * as T from './vendor/three.module.min.js';
import { makeScale, shape, clamp, refit, mean, combine, STYLES, KINDS } from './fit.js';
import { Sim, PHASES } from './sim.js';
import { analyse, focalFor, fovFor } from './measure.js';
import { openClip, readFrames, show, LONGEST } from './clip.js';
const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const KEY = 'siege-sens-v1', FIELDS = ['h', 'v', 'ads1', 'ads25', 'dead', 'fov', 'exp', 'style', 'shape'], NAMES = { h: 'Horizontal', v: 'Vertical', ads1: 'ADS 1x', ads25: 'ADS 2.5x' };
const num = (v, lo, hi, d) => Number.isFinite(+v) && v !== '' && v !== null ? clamp(+v, lo, hi) : d;

// ---------- saved state ----------
let S = { set: {}, cal: {}, map: null, tests: [], check: null, result: null }; // result: one saved by the first version of this site
try { S = { ...S, ...JSON.parse(localStorage.getItem(KEY)) }; } catch {}
const plain = o => o && typeof o === 'object' && !Array.isArray(o) ? o : {}; // saved data can be old or damaged: never let it stop the page
S.set = plain(S.set); S.cal = plain(S.cal);
const cleanTests = a => (Array.isArray(a) ? a : []).filter(t => t?.obs && t.current && Number.isFinite(t.id) && typeof t.feel === 'string').map(t => ({
  id: t.id, mode: t.mode === 'full' ? 'full' : 'quick', feel: t.feel, ramp: { g0: num(t.ramp?.g0, 0, 1, 1), d: num(t.ramp?.d, 0, 2, 0), len: num(t.ramp?.len, 0, 2, 0) }, current: Object.fromEntries(Object.keys(NAMES).map(k => [k, num(t.current[k], 1, 200, 50)])),
  obs: Object.fromEntries(Object.keys(NAMES).filter(k => Array.isArray(t.obs[k])).map(k => [k, t.obs[k].filter(o => Array.isArray(o) && o.every(Number.isFinite) && o[0] > 0 && KINDS[o[2]])]).filter(([, a]) => a.length > 5))
})).filter(t => t.obs.h);
S.tests = cleanTests(S.tests);
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch {} };
if (location.hash.startsWith('#r=')) {
  try {
    const q = JSON.parse(atob(decodeURIComponent(location.hash.slice(3))));
    S.set = plain(q.set); S.cal = plain(q.cal); S.result = q.result || S.result;
    S.tests = [...new Map([...S.tests, ...cleanTests(q.tests)].map(t => [t.id, t])).values()].sort((a, b) => a.id - b.id).slice(-20); save(); // tests already here are kept
  } catch { /* damaged link: keep what this browser had */ }
  history.replaceState(null, '', location.pathname);
}
const SLIDERS = Object.keys(NAMES); S.mine = !!S.mine || SLIDERS.some(k => S.set[k] != null && +S.set[k] !== 50); // mine: these are the player's own values, not the starting ones
for (const f of FIELDS) { if (S.set[f] != null) $(f).value = S.set[f]; $(f).addEventListener('change', () => { if (SLIDERS.includes(f)) S.mine = true; read(); drawCal(); drawResult(); }); }
function read() {
  const g = (f, d) => { const e = $(f), v = num(e.value, +e.min || 0, +e.max || 9, d); e.value = v; return v; };
  S.set = { h: g('h', 50), v: g('v', 50), ads1: g('ads1', 50), ads25: g('ads25', 50), dead: g('dead', 5), fov: g('fov', 60), exp: +$('exp').value || 1.6, style: STYLES[$('style').value] ? $('style').value : 'balanced', shape: num($('shape').value, 1, 3, 0) || 'auto' };
  $('mine').classList.toggle('unset', !S.mine); $('setnote').textContent = S.mine ? 'Copied from Options, Controls. Change them here whenever you change them in Siege.' : 'These are only starting values. Type in yours from Options, Controls.';
  save(); return S.set;
}
let memo = {};
function answer() { // every saved test, added up and turned into slider values with the latest measurements
  if (!S.tests.length) return refit(S.result, scaleNow());
  const key = S.tests.map(t => t.id) + S.set.style; if (memo.key !== key) memo = { key, all: combine(S.tests, S.set.style) };
  return refit(memo.all, scaleNow());
}
const scaleNow = () => {
  const cal = {};
  for (const [id, turns] of Object.entries(TURNS)) {
    const c = S.cal[id], k = num(c?.slider, 1, 200, 0), s = num(c?.sec, .2, 300, 0), speed = num(c?.speed, 1, 5000, 0) || (s && turns ? 360 * turns / s : 0), r = c?.ramp;
    if (k && speed) cal[id] = { slider: k, speed, hipSlider: num(c.hip, 1, 100, S.set.h), ramp: r ? { g0: num(r.g0, 0, 1, 1), d: num(r.d, 0, 2, 0), len: num(r.len, 0, 2, 0) } : null };
  }
  return makeScale(S.set, cal);
};

// ---------- timing spins ----------
const TURNS = { hipA: 5, hipB: 5, hipC: 0, v: 0, ads1: 3, ads25: 2 }, CAL = [
  { id: 'hipA', turns: 5, name: 'Hip fire', def: () => S.set.h, what: 'at your Horizontal value' },
  { id: 'hipB', turns: 5, name: 'Hip fire again', def: () => S.set.h > 55 ? S.set.h - 30 : S.set.h + 30, what: 'at a very different Horizontal value' },
  { id: 'ads1', turns: 3, name: 'Aiming, 1x sight', def: () => S.set.ads1, what: 'at your ADS 1x value' },
  { id: 'ads25', turns: 2, name: 'Aiming, 2.5x scope', def: () => S.set.ads25, what: 'at your ADS 2.5x value' }];
let timing = null, lastCal = 'hipA';
function drawCal() {
  $('cal').replaceChildren(...CAL.map(r => {
    const c = S.cal[r.id] || {}, slider = el('input', { type: 'number', min: 1, max: 200, value: c.slider ?? r.def(), id: 'c-s-' + r.id });
    const sec = el('input', { type: 'number', step: '.01', min: 0, value: c.sec ?? '', placeholder: 'seconds', id: 'c-t-' + r.id });
    const out = el('output', { textContent: c.speed > 0 ? `${Math.round(c.speed)}° per second, from a clip` : c.sec > 0 ? Math.round(360 * r.turns / c.sec) + '° per second' : '' });
    const btn = el('button', { textContent: 'Start timer', id: 'c-b-' + r.id });
    const keep = () => { const t = num(sec.value, .2, 300, null); if (t) S.cal[r.id] = { sec: t, slider: num(slider.value, 1, 200, r.def()), hip: S.set.h }; else delete S.cal[r.id]; save(); drawCal(); drawResult(); };
    slider.onchange = () => { if (sec.value) keep(); else if (c.speed) { c.slider = num(slider.value, 1, 200, c.slider); save(); drawCal(); drawResult(); } }; sec.onchange = keep;
    btn.onclick = () => toggle(r.id);
    return el('div', { className: 'cal' }, el('div', {}, el('b', { textContent: `${r.name}, ${r.turns} full turns` }), r.what), el('label', { textContent: 'Slider' }, slider), el('label', { textContent: 'Seconds' }, sec), btn, out);
  }));
  drawKnow();
}
const about = c => c.speed ? (c.eye ? 'marked by eye in your clip' : 'measured from your clip') + `, within about ${Math.max(1, Math.ceil(num(c.err, 0, 1, .05) * 100))}%` : 'timed by hand, within about 3%';
function drawKnow() { // what comes from the player's own game and what is still borrowed
  const sc = scaleNow(), set = S.set, hips = ['hipA', 'hipB', 'hipC'].map(k => S.cal[k]).filter(c => c?.speed > 0 || c?.sec > 0), r = sc.ramp('h'), rows = [];
  const add = (name, sure, big, text) => rows.push(el('div', { className: 'know' + (sure ? ' sure' : '') }, el('b', { textContent: name }), el('strong', { textContent: big }), el('p', { textContent: text })));
  const speed = (name, sure, v, at, c, how) => add(name, sure, sure ? `${Math.round(v)}°` : 'Not yours yet', sure ? `a second at ${at}, ${how || about(c)}.` : 'Using the shared clip for now.');
  speed('Horizontal', hips.length > 0, sc.hip(set.h), set.h, hips[0], hips.length > 1 && `measured at ${hips.map(c => c.slider).sort((p, q) => p - q).join(' and ')}`);
  speed('Vertical', sc.timed.v, sc.vert(set.v), set.v, S.cal.v); for (const k of ['ads1', 'ads25']) speed(NAMES[k], sc.timed[k], sc.ads(k, set.h, set[k]), set[k], S.cal[k]);
  add('Speed-up', sc.timed.ramp, sc.timed.ramp ? r.d + r.len < .01 ? 'Instant' : `${(r.d + r.len).toFixed(2)} s` : 'Not yours yet', sc.timed.ramp ? 'from pushing the stick to full speed, from your clip.' : 'Using the shared clip for now.');
  add('Stick response', false, 'By feel', 'A clip can\'t show this one. Set it above.');
  const clear = el('button', { textContent: 'Clear measurements', id: 'clear-cal' }); clear.onclick = () => { S.cal = {}; save(); drawCal(); drawResult(); };
  $('know').replaceChildren(...rows, ...(Object.keys(S.cal).length ? [clear] : []));
  const left = [!sc.timed.v && 'vertical', !sc.timed.ads1 && 'ADS 1x', !sc.timed.ads25 && 'ADS 2.5x', !sc.timed.ramp && 'the speed-up'].filter(Boolean);
  $('calnote').textContent = !hips.length ? 'Turn speeds come from one real Siege clip until you add your own below.' : left.length ? `Horizontal is matched to your game. Still using the shared clip for ${left.join(', ')}.` : 'Matched to your game.';
}
const cap = s => s[0].toUpperCase() + s.slice(1);

// ---------- measuring from a clip ----------
const video = $('clipvideo'), KIND = { hip: 'Turning, hip fire', ads1: 'Turning, 1x sight', ads25: 'Turning, 2.5x scope', v: 'Looking up or down, hip fire', skip: 'Don\'t use this' };
let reading = null, turnQueue = Promise.resolve();
const say = t => { $('clipmsg').textContent = t; };
const shots = el('video'), clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`; // shots: a second copy, only for the check pictures
let part = [0, 0], clipName = '', clipRead = null;
const failed = e => { say(e.message === 'stop' ? 'Cancelled.' : e.message === 'unreadable' ? 'This browser can\'t play that clip. Try Chrome or Edge. If OBS saved it as MKV, use File, Remux Recordings in OBS to turn it into an MP4.' : e.message === 'slow' ? 'The clip took too long to open. Try again, or save it as an MP4.' : 'Something went wrong while reading the clip. Try a shorter part.'); if (!['stop', 'unreadable', 'slow'].includes(e.message)) console.error(e); };
$('clip-stop').onclick = () => { if (reading) reading.stop = true; };
$('clip').onchange = async () => {
  const file = $('clip').files[0]; if (!file || reading) return;
  $('moves').replaceChildren(); clipRead = null; $('part').hidden = true; video.hidden = false; say('Opening the clip…');
  try { await openClip(file, video); } catch (e) { video.hidden = true; $('clip').value = ''; return failed(e); }
  shots.muted = true; shots.preload = 'auto'; shots.src = video.src; $('clip').value = ''; clipName = file.name;
  const long = Number.isFinite(video.duration) ? video.duration : 0; part = [0, long || LONGEST]; if (long <= 45) return readPart();
  video.controls = true; $('part').hidden = false; say(''); tellPart();
};
function tellPart() {
  const long = part[1] - part[0]; $('part-text').textContent = `${clipName}: reading from ${clock(part[0])} to ${clock(part[1])}. ` + (long > LONGEST ? 'Only the first 5 minutes of that will be read, so set a closer start or end.' : `This takes about as long as playing it, ${clock(long)}.`);
}
$('part-from').onclick = () => { part[0] = video.currentTime; if (part[1] <= part[0] + 1) part[1] = Number.isFinite(video.duration) ? video.duration : part[0] + LONGEST; tellPart(); };
$('part-to').onclick = () => { if (video.currentTime > part[0] + 1) part[1] = video.currentTime; tellPart(); };
$('part-go').onclick = () => readPart();
$('shape').addEventListener('change', () => { if (clipRead && $('moves').children.length) readPart(clipRead); });
async function readPart(again = null) { // again: frames already read, to be measured with another picture shape
  if (reading) return; const me = reading = { stop: false }, pick = !$('part').hidden;
  $('clip').disabled = true; $('part').hidden = true; $('clip-stop').hidden = false; $('moves').replaceChildren(); video.controls = false; video.hidden = false; video.pause();
  try {
    const c = again || await readFrames(video, { from: part[0], to: part[1], tick: p => say(`Reading the clip, ${Math.round(p * 100)}%. Keep this tab open.`), stop: () => me.stop }); if (me.stop) throw new Error('stop');
    say('Measuring…');
    clipRead = c; const found = await analyse(c, { fov: S.set.fov, stretch: +S.set.shape || 0, tick: async p => { say(`Measuring, ${Math.round(p * 100)}%.`); await new Promise(r => setTimeout(r)); if (me.stop) throw new Error('stop'); } });
    drawMoves(c, found);
  } catch (e) { failed(e); } finally { reading = null; $('clip').disabled = false; $('clip-stop').hidden = true; video.hidden = !pick; video.controls = pick; $('part').hidden = !pick; }
}
const SLOT = { hip: 'h', v: 'v', ads1: 'ads1', ads25: 'ads25' }, nameOf = m => NAMES[SLOT[m.kind]], same = (p, q) => Math.abs(p.speed / q.speed - 1) < .06;
function drawMoves(c, found) {
  const good = found.filter(m => m.speed), k = found.stretch || 1, base = focalFor(S.set.fov) * k, wide = Math.min(...good.filter(m => m.axis === 'h').map(m => m.view)), hipView = fovFor(wide / k) > S.set.fov * .94 ? wide : base /* nothing is wider than hip fire */, near = x => c.t.reduce((b, v, i) => Math.abs(v - x) < Math.abs(c.t[b] - x) ? i : b, 0);
  const list = good.map(m => { const zoom = m.axis === 'v' ? 1 : m.view / hipView; return { ...m, zoom, a: near(m.markA), b: near(m.markB), kind: m.axis === 'v' ? 'v' : zoom < 1.06 || zoom > 5 ? 'hip' : zoom < 1.7 ? 'ads1' : 'ads25' }; });
  const looks = list.filter(m => m.axis === 'v').sort((p, q) => q.speed - p.speed), hips = list.filter(m => m.kind === 'hip');
  for (const m of looks) if (!same(m, looks[0])) m.kind = 'skip'; // slower looks were made with the stick part way
  for (const m of hips) m.mixed = hips.some(q => !same(m, q)) && (m.speed > Math.min(...hips.map(q => q.speed)) * 1.06 ? 'fast' : 'slow');
  const more = el('button', { textContent: 'Mark a turn myself' }), use = el('button', { className: 'main', id: 'use-clip', textContent: 'Save these speeds' }), box = el('div'), left = el('span', { role: 'status' }), row = el('div', { className: 'row save' }, left, use, more), out = el('details', {}, el('summary', { textContent: 'Left out' }));
  const count = () => { const n = list.filter(m => m.kind !== 'skip' && !m.slider).length; left.textContent = !list.length ? '' : n ? `${n} ${n === 1 ? 'number' : 'numbers'} left to type in` : 'All filled in. Save them and you\'re done.'; use.hidden = !list.length; };
  const typed = m => { for (const q of list) if (q !== m && m.slider && !q.slider && q.kind === m.kind && same(q, m)) q.fill?.(m.slider); count(); }; // the same move at the same speed had the same slider
  const put = m => (m.kind === 'skip' ? out : box).append(moveCard(c, m, typed)); list.forEach(put); count();
  more.onclick = () => { const m = { axis: 'h', dir: 1, manual: true, eye: true, a: 0, b: Math.min(c.t.length - 1, 60), kind: 'hip', view: hipView, zoom: 1 }; list.push(m); put(m); count(); box.lastChild.scrollIntoView({ block: 'nearest' }); };
  use.onclick = () => {
    const empty = list.find(m => m.kind !== 'skip' && !m.slider && m.speed > 0); if (empty) { say(`Type the ${nameOf(empty)} value first.`); return empty.focus?.(); }
    const bad = clash(list); if (bad) return say(bad); keepMoves(list); $('moves').replaceChildren(); say('Saved. The drills now turn like your game.' + ($('part').hidden ? '' : ' You can read another part of this clip too.')); $('know').scrollIntoView({ block: 'center' });
  };
  const why = new Set(found.map(m => m.fail)), tips = [];
  if (!list.length) tips.push(why.has('covered') ? 'The view was mostly covered by the gun or menus.' : found.length ? 'No full turn could be read. Hold the stick fully right for at least two turns, keep the view level, and stand still.' : 'No turning was found in this clip.', 'You can record it again, or mark a turn yourself.');
  else { const n = list.filter(m => m.kind !== 'skip').length; tips.push(`Found ${n} ${n === 1 ? 'move' : 'moves'} in your clip.`, 'For each one, type what that slider was set to in Siege when you recorded it. That\'s all that\'s left.'); }
  if (k > 1.02 && found.guessed) tips.push('This looks like a 4:3 picture stretched wide, so vertical allows for that. If it isn\'t, set your aspect ratio above.');
  if (c.cut) tips.push('Only the first 5 minutes of that part were read.');
  const f = good.find(m => m.axis === 'h' && m.zoom < 1.06); if (f && Math.abs(f.fov - S.set.fov) > 5) tips.push(`This clip looks like a vertical FOV of about ${Math.round(f.fov)}, but your settings say ${S.set.fov}. Check that box, unless you filmed the screen.`);
  if (good.some(m => m.drift > 12)) tips.push('The view crept up or down during a turn. The result allows for it, but a level turn is more exact.');
  say(''); $('moves').replaceChildren(el('div', { className: 'tips', role: 'status' }, ...tips.map(t => el('p', { textContent: t }))), box, ...(list.some(m => m.kind === 'skip') ? [out] : []), row); $('moves').scrollIntoView({ block: 'start' });
}
function moveCard(c, m, typed) {
  const n = c.t.length - 1, out = el('output'), hint = el('p', { className: 'note' }), pics = el('div', { className: 'pics' }), turns = el('input', { type: 'number', min: 1, max: 20, value: m.turnsUsed = 1 });
  const kind = el('select', {}, ...Object.entries(KIND).filter(([k]) => k === 'skip' || (k === 'v') === (m.axis === 'v')).map(([value, textContent]) => el('option', { value, textContent }))); kind.value = m.kind;
  const slider = el('input', { type: 'number', min: 1, max: 200, placeholder: '?' }), word = el('span'), mine = el('button'), help = el('p', { className: 'note' }), ask = el('div', { className: 'ask' }, el('label', {}, word, slider), mine, help), head = el('h4');
  const now = () => S.set[SLOT[m.kind]], put = v => { m.slider = v; slider.value = v ?? ''; card.className = 'move' + (v || m.kind === 'skip' ? ' ready' : ''); mine.hidden = !!v || !S.mine || !!m.mixed; };
  m.fill = put; m.focus = () => slider.focus();
  const label = () => {
    const skip = m.kind === 'skip'; ask.hidden = skip; if (!skip) { word.textContent = `${nameOf(m)} was set to`; mine.textContent = `It was ${now()}`; }
    help.textContent = m.mixed ? `You turned ${m.mixed === 'fast' ? 'faster here than in another turn, so Horizontal was higher' : 'slower here than in another turn, so Horizontal was lower'}.` : '';
    head.textContent = m.manual ? 'Your own marks' : skip ? (m.axis === 'v' ? 'Slow look, stick not fully pushed' : 'Not used') : { hip: 'Hip fire turn', ads1: '1x sight turn', ads25: '2.5x scope turn', v: m.dir < 0 ? 'Look up' : 'Look down' }[m.kind];
  };
  kind.onchange = () => { m.kind = kind.value; m.mixed = ''; label(); put(null); typed(m); };
  slider.onchange = () => { put(slider.value === '' ? null : num(slider.value, 1, m.kind.startsWith('ads') ? 200 : 100, null)); typed(m); }; mine.onclick = () => { put(now()); typed(m); };
  const angle = () => Math.atan(m.line / m.view) * 180 / Math.PI; if (m.axis === 'v') m.line = m.view * Math.tan(m.moved * Math.PI / 180);
  const tell = () => { out.replaceChildren(...(m.speed ? [`${Math.round(m.speed)}°`, el('small', { textContent: `per second, within ${Math.max(1, Math.ceil(m.err * 100))}%` })] : [el('small', { textContent: 'Mark both pictures' })])); };
  const auto = m.manual ? null : { speed: m.speed, err: m.err, ramp: m.ramp, eye: false };
  const byEye = () => { // the pictures were changed by hand: trust the marks
    const s = c.t[m.b] - c.t[m.a], frame = (c.t[n] - c.t[0]) / n; m.eye = true; m.ramp = null;
    if (auto && s > 0 && m.turnsUsed === 1 && m.axis === 'h' && Math.abs(360 / s / auto.speed - 1) < Math.max(.01, .9 * frame / s)) { Object.assign(m, auto); return tell(); } // still the same turn: the automatic value is finer than one frame
    if (s <= 0) m.speed = 0; else if (m.axis === 'h') { m.speed = 360 * m.turnsUsed / s; m.err = clamp(frame / s, .01, .5); } else { m.speed = angle() / s; m.err = clamp(frame / s * .5 + .03, .03, .5); } tell();
  };
  const pic = (key, label) => {
    const cv = el('canvas', { width: 480, height: Math.round(480 * c.h / c.w) }), g = cv.getContext('2d'), range = el('input', { type: 'range', min: 0, max: n, step: 1, value: m[key] }), cap = el('span');
    range.setAttribute('aria-label', label);
    const paint = () => { cap.textContent = `${label}, ${c.t[m[key]].toFixed(2)} s`; const want = m[key]; turnQueue = turnQueue.then(async () => {
      if (want !== m[key] || !cv.isConnected) return; await show(shots, c.t[want]); g.drawImage(shots, 0, 0, cv.width, cv.height); g.strokeStyle = '#ff6a2b'; g.lineWidth = 2; g.beginPath();
      if (m.axis === 'h') { g.moveTo(cv.width / 2, 0); g.lineTo(cv.width / 2, cv.height); } else { const y = cv.height * (.5 + (key === 'b' ? -m.dir * m.line : 0)); g.moveTo(0, y); g.lineTo(cv.width, y); } g.stroke();
    }).catch(() => {}); };
    const go = v => { m[key] = clamp(Math.round(v), 0, n); range.value = m[key]; paint(); byEye(); };
    range.oninput = () => go(+range.value); const step = d => { const b = el('button', { textContent: d < 0 ? 'Back 1 frame' : 'On 1 frame' }); b.onclick = () => go(m[key] + d); return b; };
    if (m.axis === 'v' && key === 'b') cv.onclick = e => { const b = cv.getBoundingClientRect(); m.line = Math.max(.01, Math.abs((e.clientY - b.top) / b.height - .5)); paint(); byEye(); };
    queueMicrotask(paint); return el('div', {}, cv, cap, range, el('div', { className: 'row' }, step(-1), step(1)));
  };
  hint.textContent = m.axis === 'v' ? 'The orange line should sit on the same spot in both pictures. If it doesn\'t, click that spot in the second one.' : m.manual ? 'Find a landmark on the orange line once the turn is at full speed, then the same landmark after a full turn.' : 'These are one full turn apart, so they should match. If they don\'t, move the second one until they do.';
  turns.onchange = () => { m.turnsUsed = num(turns.value, 1, 20, 1); byEye(); };
  pics.append(pic('a', 'First'), pic('b', m.axis === 'v' ? 'A moment later' : 'After the turn')); tell();
  const when = m.manual ? '' : `At ${clock(m.start)}` + (m.axis === 'h' ? `. One full turn took ${(360 / m.speed).toFixed(2)} s.` : '.');
  const card = el('div', { className: 'move' }, el('div', {}, head, el('p', { className: 'note', textContent: when })), out, ask, el('details', { open: !!m.manual }, el('summary', { textContent: 'Looks wrong? Check it' }), el('div', { className: 'fields' }, el('label', { textContent: 'This was ' }, kind), ...(m.manual ? [el('label', { textContent: 'Full turns between ' }, turns)] : [])), hint, pics));
  label(); put(null); return card;
}
function clash(list) { // one slider value can't have two speeds
  const used = list.filter(m => m.kind !== 'skip' && m.speed > 0); if (!used.length) return 'Nothing is set to be used yet.';
  for (const m of used) for (const q of used) if (m.kind === q.kind && m.slider === q.slider && m.speed / q.speed > 1.08) return `${KIND[m.kind]}: two moves say ${m.slider} but ran at ${Math.round(m.speed)}° and ${Math.round(q.speed)}° per second. Correct one of the numbers, or open Check it and pick "Don't use this".`;
}
function keepMoves(list) {
  const first = kind => list.find(m => m.kind === kind && m.slider)?.slider;
  if (!S.mine && first('hip')) { for (const [kind, id] of Object.entries(SLOT)) if (first(kind)) $(id).value = first(kind); S.mine = true; read(); } // no settings typed yet: the clip's values are the best start
  const groups = {}; for (const m of list) if (m.kind !== 'skip' && m.speed > 0) (groups[m.kind + '/' + m.slider] ||= []).push(m);
  for (const g of Object.values(groups)) {
    const m = [...g].sort((p, q) => p.err - q.err)[0], r = g.find(q => q.ramp)?.ramp || null; let id = m.kind;
    if (id === 'hip') { const slots = ['hipA', 'hipB', 'hipC'], gap = k => Math.abs((S.cal[k]?.slider ?? 1e3) - m.slider); id = slots.find(k => gap(k) < 3) || slots.find(k => !S.cal[k]) || slots.sort((p, q) => gap(p) - gap(q))[0]; }
    S.cal[id] = { speed: +mean(g.map(q => q.speed)).toFixed(2), slider: m.slider, hip: S.set.h, err: +Math.max(...g.map(q => q.err)).toFixed(3), eye: !!m.eye, ramp: r && { g0: +r.g0.toFixed(2), d: +r.d.toFixed(3), len: +r.len.toFixed(3) }, zoom: m.eye ? null : +m.zoom.toFixed(3) };
  }
  save(); drawCal(); drawResult();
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
  const c = 320, R = 290, dead = num($('dead').value, 0, 50, 5) / 100; pc.clearRect(0, 0, 640, 640);
  const ring = (r, fill) => { pc.beginPath(); pc.arc(c, c, r, 0, 7); if (fill) { pc.fillStyle = fill; pc.fill(); } else pc.stroke(); };
  ring(R, 'rgba(13,18,20,.9)'); const push = Math.min(1, Math.hypot(i.x, i.y));
  if (push > dead) { const a = Math.atan2(i.y, i.x); pc.beginPath(); pc.moveTo(c, c); pc.arc(c, c, R * push, a - .42, a + .42); pc.fillStyle = 'rgba(255,106,43,.2)'; pc.fill(); }
  pc.strokeStyle = '#45565a'; pc.lineWidth = 2; ring(R * .66); ring(R * .33);
  pc.beginPath(); for (let k = 0; k < 24; k++) { const a = k * Math.PI / 12, q = k % 6 ? .95 : .84; pc.moveTo(c + Math.cos(a) * R * q, c + Math.sin(a) * R * q); pc.lineTo(c + Math.cos(a) * R, c + Math.sin(a) * R); } pc.stroke();
  pc.strokeStyle = '#a3afaf'; pc.lineWidth = 4; ring(R);
  ring(Math.max(R * dead, 1), '#000'); pc.strokeStyle = '#ece8dc'; pc.lineWidth = 3; ring(R * dead);
  trail.push([i.x, i.y]); if (trail.length > 40) trail.shift();
  pc.lineCap = 'round'; for (let k = 1; k < trail.length; k++) { pc.strokeStyle = `rgba(255,106,43,${k / 60})`; pc.lineWidth = 8; pc.beginPath(); pc.moveTo(c + trail[k - 1][0] * R, c + trail[k - 1][1] * R); pc.lineTo(c + trail[k][0] * R, c + trail[k][1] * R); pc.stroke(); }
  const x = c + i.x * R, y = c + i.y * R; pc.strokeStyle = '#ff6a2b'; pc.lineWidth = 6; pc.beginPath(); for (const [p, q] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { pc.moveTo(x + p * 10, y + q * 10); pc.lineTo(x + p * 30, y + q * 30); } pc.stroke();
}

// ---------- 3D range ----------
let gl = null;
function buildScene() {
  gl = false; const r = new T.WebGLRenderer({ canvas: $('view'), antialias: true }); gl = null; r.setPixelRatio(Math.min(devicePixelRatio, 2));
  const scene = new T.Scene(); scene.background = new T.Color('#12181a');
  const cam = new T.PerspectiveCamera(60, 1, .05, 80); cam.rotation.order = 'YXZ';
  // A practice house. The view is at eye height, 7 units over the floor, so 4 units are about a metre. Nothing stands closer than the targets do.
  let q = 11; const rnd = () => (q = q * 16807 % 2147483647) / 2147483647, W = 28, H = 14;
  const paint = (w, h, draw) => { const c = el('canvas', { width: w, height: h }), g = c.getContext('2d'); draw(g, w, h); const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 8; return t; };
  const grit = (g, w, h, n) => { for (let i = 0; i < n; i++) { g.fillStyle = i % 2 ? 'rgba(0,0,0,.05)' : 'rgba(255,255,255,.04)'; const s = 4 + rnd() * 46; g.fillRect(rnd() * w, rnd() * h, s, s * (.15 + rnd() * .5)); } };
  const shade = (g, w, h, d) => { for (const [x0, y0, x1, y1] of [[0, 0, d, 0], [w, 0, w - d, 0], [0, 0, 0, d], [0, h, 0, h - d]]) { const k = g.createLinearGradient(x0, y0, x1, y1); k.addColorStop(0, 'rgba(6,10,11,.62)'); k.addColorStop(1, 'rgba(6,10,11,0)'); g.fillStyle = k; g.fillRect(0, 0, w, h); } }; // soft dark where surfaces meet
  const wallMap = name => paint(1024, 512, (g, w, h) => {
    g.fillStyle = '#8d9a9c'; g.fillRect(0, 0, w, h); g.fillStyle = '#5a6b69'; g.fillRect(0, h * .56, w, h * .44); grit(g, w, h, 420);
    g.strokeStyle = 'rgba(30,40,42,.55)'; g.lineWidth = 3; for (let x = 128; x < w; x += 128) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); } for (const y of [h * .28, h * .8]) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
    g.fillStyle = 'rgba(30,40,42,.6)'; for (let x = 64; x < w; x += 128) for (const y of [44, 116, 440]) { g.beginPath(); g.arc(x, y, 4, 0, 7); g.fill(); }
    g.fillStyle = '#ff6a2b'; g.globalAlpha = .75; g.fillRect(0, h * .55, w, 7); g.globalAlpha = 1;
    for (let i = 0; i < 9; i++) { const x = rnd() * w, k = g.createLinearGradient(0, 0, 0, 260); k.addColorStop(0, 'rgba(20,26,26,.3)'); k.addColorStop(1, 'rgba(20,26,26,0)'); g.fillStyle = k; g.fillRect(x, 0, 5 + rnd() * 22, 260); } // damp
    for (let i = 0; i < 14; i++) { const x = rnd() * w, y = h * (.2 + rnd() * .6), r = 1.5 + rnd() * 2; g.fillStyle = 'rgba(190,200,198,.45)'; g.beginPath(); g.arc(x, y, r + 2, 0, 7); g.fill(); g.fillStyle = '#1a2122'; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); } // old bullet marks
    g.globalAlpha = .62; g.fillStyle = '#1c2527'; g.font = '800 230px Stencil, Impact, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(name, 800, 142); g.globalAlpha = 1; shade(g, w, h, 120);
  });
  const floorMap = paint(1024, 1024, (g, w, h) => {
    g.fillStyle = '#56625f'; g.fillRect(0, 0, w, h); grit(g, w, h, 700); g.strokeStyle = 'rgba(20,27,28,.6)'; g.lineWidth = 4; for (let x = 256; x < w; x += 256) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.moveTo(0, x); g.lineTo(w, x); g.stroke(); }
    g.strokeStyle = 'rgba(255,106,43,.6)'; g.lineWidth = 9; g.setLineDash([54, 30]); g.strokeRect(232, 232, 560, 560); g.setLineDash([]); shade(g, w, h, 190);
  });
  const roofMap = paint(512, 512, (g, w, h) => { g.fillStyle = '#4b585a'; g.fillRect(0, 0, w, h); grit(g, w, h, 200); g.strokeStyle = 'rgba(15,20,21,.7)'; g.lineWidth = 3; for (let x = 0; x <= w; x += 64) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); } shade(g, w, h, 90); });
  const wood = paint(256, 256, (g, w, h) => { g.fillStyle = '#a5804f'; g.fillRect(0, 0, w, h); g.strokeStyle = 'rgba(70,45,18,.32)'; g.lineWidth = 2; for (let y = 6; y < h; y += 12) { g.beginPath(); g.moveTo(0, y); g.bezierCurveTo(80, y + 10, 170, y - 10, 256, y); g.stroke(); } g.strokeStyle = '#4a341a'; g.lineWidth = 7; g.strokeRect(0, 0, w, h); g.fillStyle = '#33271a'; for (const x of [18, 238]) for (const y of [18, 238]) g.fillRect(x - 4, y - 4, 8, 8); });
  const stripes = paint(256, 64, (g, w, h) => { g.fillStyle = '#ff6a2b'; g.fillRect(0, 0, w, h); g.fillStyle = '#14191b'; for (let x = -64; x < w; x += 64) { g.beginPath(); g.moveTo(x, h); g.lineTo(x + 32, h); g.lineTo(x + 96, 0); g.lineTo(x + 64, 0); g.fill(); } });
  const tall = paint(32, 640, (g, w, h) => { g.fillStyle = '#ff6a2b'; g.fillRect(0, 0, w, h); g.fillStyle = '#14191b'; for (let y = -64; y < h; y += 64) { g.beginPath(); g.moveTo(0, y + 32); g.lineTo(w, y); g.lineTo(w, y + 32); g.lineTo(0, y + 64); g.fill(); } });
  const mat = o => new T.MeshLambertMaterial(o), M = { wood: mat({ map: wood }), steel: mat({ color: '#3b474a' }), dark: mat({ color: '#1d2527' }), drum: mat({ color: '#3f5a4a' }), stripes: mat({ map: stripes }), tall: mat({ map: tall }), glow: new T.MeshBasicMaterial({ color: '#fff1d6' }), sky: new T.MeshBasicMaterial({ color: '#9fc0cc' }) };
  const still = (geo, m, x, y, z, to = scene, turn = 0, tilt = 0) => { const o = new T.Mesh(geo, m); o.position.set(x, y, z); o.rotation.set(0, turn, tilt); to.add(o); return o; }, box = (w, h, d) => new T.BoxGeometry(w, h, d), plane = (w, h) => new T.PlaneGeometry(w, h);
  still(plane(W, W), mat({ map: floorMap }), 0, -H / 2, 0).rotation.set(-Math.PI / 2, 0, 0); still(plane(W, W), mat({ map: roofMap }), 0, H / 2, 0).rotation.set(Math.PI / 2, 0, 0);
  for (let i = 0; i < 4; i++) { // each wall is built facing you, then swung into place
    const g = new T.Group(); g.rotation.y = i * Math.PI / 2; scene.add(g); const z = -W / 2; still(plane(W, H), mat({ map: wallMap('ABCD'[i]) }), 0, 0, z, g);
    still(box(W, .5, .25), M.dark, 0, -6.75, z + .13, g); // skirting
    if (i % 2) { // a boarded window, with daylight behind the planks
      still(box(6.6, 5.6, .3), M.dark, -4, .6, z + .1, g); still(plane(5.8, 4.8), M.sky, -4, .6, z + .27, g);
      [[-1.75, .03], [-.6, -.05], [.62, .04], [1.8, -.02]].forEach(([y, a]) => still(box(6.5, .95, .16), M.wood, -4, .6 + y, z + .42, g, 0, a));
    } else { // a steel door with a striped frame
      for (const x of [-6.4, -1.6]) still(box(.45, 9.2, .3), M.tall, x, -2.4, z + .12, g); still(box(5.25, .45, .32), M.stripes, -4, 2.05, z + .12, g); still(box(4.4, 8.8, .34), M.steel, -4, -2.6, z + .16, g); still(box(3.4, 2.6, .1), M.dark, -4, 0, z + .34, g); still(box(3.4, 3.4, .1), M.dark, -4, -4.1, z + .34, g); still(box(.35, 1.1, .4), M.glow, -2.3, -2.2, z + .4, g).scale.set(.5, .5, .5);
    }
    still(box(2.7, 2.7, 2.7), M.wood, 5.4, -5.65, z + 1.7, g, .12); still(box(2.7, 2.7, 2.7), M.wood, 8.4, -5.65, z + 1.6, g, -.08); if (i !== 2) still(box(2.5, 2.5, 2.5), M.wood, 6.7, -3.05, z + 1.6, g, .3);
    for (const x of [1.6, 3.2]) if (i > 1) { still(new T.CylinderGeometry(.78, .78, 3.4, 20), M.drum, x, -5.3, z + 1.1, g); for (const y of [-6.3, -5.3, -4.3]) still(new T.CylinderGeometry(.83, .83, .12, 20), M.dark, x, y, z + 1.1, g); }
    still(new T.CylinderGeometry(.16, .16, W, 10), M.steel, 0, 5.7, z + .4, g).rotation.set(0, 0, Math.PI / 2); still(new T.CylinderGeometry(.1, .1, W, 10), M.dark, 0, 5.2, z + .3, g).rotation.set(0, 0, Math.PI / 2); // pipes
    still(box(.35, H, 1.5), M.steel, -13.2, 0, z + .8, g); still(box(1.5, H, .35), M.steel, -13.2, 0, z + .8, g); still(box(1.7, 1.6, 1.7), M.stripes, -13.1, -6.2, z + .9, g); // corner post
  }
  for (const x of [-7, 7]) { still(box(.6, .9, W), M.steel, x, 6.6, 0); for (const z of [-7, 7]) { still(box(1, .3, 3.4), M.dark, x, 6.05, z); still(box(.7, .08, 3), M.glow, x, 5.88, z); const l = new T.PointLight('#ffe2bd', 130, 26, 1.8); l.position.set(x, 4.9, z); scene.add(l); } }
  scene.add(new T.HemisphereLight('#c9dde2', '#4a4c48', 1.25)); scene.traverse(o => { o.updateMatrix(); o.matrixAutoUpdate = false; }); // nothing in the room moves
  // The target: a helmet, goggles and straps drawn on one ball. The ball is exactly the hit area, so nothing sticks out of it.
  const face = paint(1024, 512, (g, w, h) => {
    const x = w * .25; g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.fillStyle = '#b9aaa8'; g.fillRect(0, 0, w, h * .36); g.fillStyle = '#4c3b3a'; g.fillRect(0, h * .35, w, 11); // helmet and rim
    g.fillStyle = '#8f8482'; for (const a of [-130, 0, 130]) g.fillRect(x + a - 9, 0, 18, h * .35); g.fillStyle = '#4c3b3a'; for (const a of [-205, 205]) { g.fillRect(x + a - 9, h * .36, 18, h * .4); g.beginPath(); g.ellipse(x + a, h * .52, 34, 46, 0, 0, 7); g.fill(); } // straps and ear cups
    g.fillStyle = '#15191a'; g.beginPath(); g.roundRect(x - 142, h * .4, 284, 92, 34); g.fill(); const k = g.createLinearGradient(0, h * .4, 0, h * .4 + 92); k.addColorStop(0, '#5f7f8c'); k.addColorStop(.5, '#1d2a30'); k.addColorStop(1, '#0c1214'); g.fillStyle = k; for (const a of [-128, 8]) { g.beginPath(); g.roundRect(x + a, h * .4 + 12, 120, 66, 24); g.fill(); }
    g.strokeStyle = '#6b4a47'; g.lineWidth = 6; for (const y of [.68, .72, .76]) { g.beginPath(); g.moveTo(x - 46, h * y); g.lineTo(x + 46, h * y); g.stroke(); } // mask vents
  });
  const head = new T.Group(), skin = new T.MeshStandardMaterial({ map: face, color: '#ff2a1c', emissive: '#ff2a1c', emissiveMap: face, emissiveIntensity: .32, roughness: .5 }), ball = new T.Mesh(new T.SphereGeometry(1, 48, 32), skin);
  head.add(ball); scene.add(head); gl = { r, scene, cam, head, skin };
}
const D = Math.PI / 180;
function render() {
  const { r, scene, cam, head, skin } = gl, w = innerWidth, h = innerHeight;
  if (gl.w !== w || gl.h !== h) { r.setSize(w, h, false); gl.w = w; gl.h = h; }
  const base = S.set.fov, ph = sim.view, seen = S.cal[ph]?.zoom, zoom = ph === 'ads25' ? (seen > 1.8 && seen < 3.4 ? seen : 2.5) : ph === 'ads1' && seen > 1 && seen < 1.7 ? seen : 0, z = zoom ? 2 * Math.atan(Math.tan(base * D / 2) / zoom) / D : ph === 'ads1' ? base * .9 : base;
  cam.aspect = w / h; cam.fov += (z - cam.fov) * .35; cam.updateProjectionMatrix();
  cam.rotation.set(sim.cam.pitch * D, -sim.cam.yaw * D, 0);
  const t = sim.target; head.visible = !!t;
  if (t) {
    const d = 9, p = t.pitch * D, y = t.yaw * D; head.position.set(Math.sin(y) * Math.cos(p) * d, Math.sin(p) * d, -Math.cos(y) * Math.cos(p) * d);
    head.scale.setScalar(d * Math.sin(t.r * D)); head.lookAt(0, 0, 0); const c = (t.track || t.spray) && sim.onHead ? '#ffe45c' : '#ff2a1c'; skin.color.set(c); skin.emissive.set(c);
  }
  $('game').classList.toggle('scoped', ph === 'ads25'); r.render(scene, cam);
}

// ---------- sound ----------
let ac; const beep = (f, len, vol) => { if (!ac) return; const o = ac.createOscillator(), g = ac.createGain(); o.frequency.value = f; o.type = 'triangle'; g.gain.setValueAtTime(vol, ac.currentTime); g.gain.exponentialRampToValueAtTime(.001, ac.currentTime + len); o.connect(g).connect(ac.destination); o.start(); o.stop(ac.currentTime + len); };

// ---------- running a test ----------
let sim = null, paused = false, live = null;
function start(mode) {
  const set = read(); try { if (!gl) buildScene(); } catch (e) { console.error(e); $('padmsg').textContent = ''; $('pad').className = 'status'; $('pad').textContent = gl === false ? 'This browser has 3D graphics (WebGL) turned off, so the test can\'t run.' : `The practice room couldn\'t be built. Copy this line to Claude: ${e.message}`; gl = null; return; }
  try { ac ||= new (window.AudioContext || window.webkitAudioContext)(); ac.resume(); } catch {}
  if (timing) { timing = null; drawCal(); }
  const past = answer(), centre = {}; if (S.tests.length) for (const k in past.raw) if (past.raw[k].speed) centre[k] = past.raw[k].speed; // look around the best so far
  live = { ...set }; paused = false; job = null; $('setup').inert = true; $('game').hidden = false; document.body.style.overflow = 'hidden'; $('hud').hidden = false;
  document.documentElement.requestFullscreen?.().catch(() => {});
  sim = new Sim({ mode, scale: scaleNow(), current: set, best: past?.best, centre, stick: { dead: set.dead / 100, exp: set.exp }, on: event });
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
  if (e === 'shot') beep(95, .05, .09);
  if (e === 'over') {
    if (d.mode === 'check') S.check = { gain: d.gain, clear: d.clear }; else { S.tests = [...S.tests, d].slice(-20); S.check = S.result = null; }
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
function drawResult() { // a result that can't be drawn must not take the controller down with it
  try { paintResult(); } catch (e) {
    console.error(e); const redo = el('button', { textContent: 'Clear saved results' }); redo.onclick = () => { S.tests = []; S.check = S.result = null; save(); drawResult(); };
    $('results').hidden = false; $('results').replaceChildren(el('h2', { textContent: 'Your saved result couldn\'t be shown' }), el('p', { textContent: 'The tests still work. Clearing the saved results fixes this.' }), redo);
  }
}
function paintResult() {
  const R = answer(), box = $('results'), N = S.tests.length, check = N ? S.check : S.check || R?.check; if (!R?.best || !R.detail) { box.hidden = true; return; }
  box.hidden = false; const n = (v, d = 0) => Math.round(num(v, 0, 999, d));
  const rows = Object.keys(NAMES).filter(k => R.detail[k]).map(k => {
    const d = R.detail[k], b = n(R.best[k]), c = n(R.current[k]), lines = [];
    if (!d.edge && !d.limit) lines.push(`${LABEL[d.confidence] || LABEL.weak}. ` + (d.confidence === 'weak' ? `Your scores barely separated ${n(d.lo)} to ${n(d.hi)}, so run it again before changing much.` : `Anything from ${n(d.lo)} to ${n(d.hi)} should feel close.`));
    if (d.limit) lines.push(`You did best past the ${d.limit === 'max' ? 'top' : 'bottom'} of Siege's slider.`);
    else if (d.edge) lines.push(`Partial answer. You did best at the ${d.edge === 'high' ? 'fast' : 'slow'} end of what was tested, so your real best may be ${d.edge === 'high' ? 'higher' : 'lower'}. ${N ? 'Play another test and it will look further that way.' : 'Use this as your current value and run it again.'}`);
    if (k !== 'h' && R.calibrated && !R.timed?.[k]) lines.push(`This number uses the shared clip until yours includes ${k === 'v' ? 'the look-up part' : k === 'ads1' ? 'a turn with a 1x sight' : 'a turn with a 2.5x scope'}.`);
    if (k === 'h' && R.calibrated && R.raw && !['hipA', 'hipB', 'hipC'].some(q => Math.abs((S.cal[q]?.slider ?? 1e3) - b) < 4)) lines.push(`Worked out from the values you measured. To lock it in, set ${b} in Siege, record one more turn and add that clip.`);
    if (d.overFast > d.overNear + .12) lines.push(`Faster settings made you overshoot ${Math.round(d.overFast * 100)}% of heads, against ${Math.round(d.overNear * 100)}% near this value.`);
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const row = el('div', { className: 'res' }, el('div', {}, el('h3', { textContent: NAMES[k] }), el('div', { className: 'num', textContent: b }), el('div', { className: 'was', textContent: b === c ? 'Same as you use now' : `You use ${c} now` })), el('div', {}, svg, ...lines.map(t => el('p', { textContent: t }))));
    queueMicrotask(() => chart(svg, d, b, c)); return row;
  });
  const head = [el('h2', { textContent: 'Your best Siege settings' })];
  if (N) {
    const pick = el('select', { id: 'style2' }, ...Object.entries(STYLES).map(([value, q]) => el('option', { value, textContent: q.name }))); pick.value = S.set.style; pick.onchange = () => { $('style').value = pick.value; read(); drawResult(); $('style2').focus(); };
    const clear = Object.values(R.detail).every(d => d.confidence === 'strong');
    head.push(el('p', { textContent: (R.used === 1 ? 'From 1 test.' : `Added up from ${R.used} tests over ${R.days} ${R.days === 1 ? 'day' : 'days'}.`) + (clear ? '' : ' Another test, best on a different day, will make this surer.') + (R.left ? ` ${R.left} older ${R.left === 1 ? 'test isn\'t' : 'tests aren\'t'} counted, because your deadzone, stick response or speed-up was different then.` : '') }));
    head.push(el('label', { className: 'pick', textContent: 'Playstyle ' }, pick), el('p', { className: 'note', textContent: STYLES[S.set.style].why }));
  }
  if (!R.calibrated) head.push(el('p', { className: 'warn', textContent: R.raw ? 'These numbers use turn speeds from one real Siege clip, not yours. Add your own clip below and they correct themselves.' : 'These numbers are a rough guess, because the site wasn\'t matched to your game. Match it below, then test again.' }));
  if (R.raw && R.timed.ramp && JSON.stringify(R.ramp) !== JSON.stringify(scaleNow().ramp('h'))) head.push(el('p', { className: 'warn', textContent: 'You played this before the site knew how Siege speeds up. The numbers are right for turn speed, but a new test will fit you better.' }));
  if (!R.detail.ads25) head.push(el('p', { textContent: `ADS 2.5x wasn't tested. Use ${n(R.best.ads25)} to keep it turning at the speed you're used to.` }));
  if (check) head.push(el('p', { className: 'warn', textContent: !check.clear ? 'Old against new: too close to call. Keep whichever feels better.' : check.gain > 0 ? `Old against new: you were ${Math.round(check.gain * 100)}% better on the new horizontal and vertical settings.` : `Old against new: you were ${Math.round(-check.gain * 100)}% better on your old settings. Keep those, and retest another day.` }));
  const chk = el('button', { className: 'main', id: 'go-check', textContent: 'Blind test old against new', disabled: !getPad() }); chk.onclick = () => { const keep = S.set; for (const k of Object.keys(NAMES)) $(k).value = n(R.current[k], keep[k]); start('check'); };
  const cp = el('button', { textContent: 'Copy link' }); cp.onclick = async () => {
    const u = location.origin + location.pathname + '#r=' + encodeURIComponent(btoa(JSON.stringify({ set: S.set, cal: S.cal, ...(N ? { tests: S.tests.slice(-12) } : { result: slim(R) }) })));
    try { await navigator.clipboard.writeText(u); cp.textContent = 'Link copied'; } catch { prompt('Copy this link', u); }
  };
  const use = el('button', { textContent: 'Use these as my current settings' }); use.onclick = () => { for (const k of Object.keys(NAMES)) $(k).value = n(R.best[k]); read(); drawCal(); use.textContent = 'Saved as current'; };
  const wipe = el('button', { textContent: 'Clear all tests' }); wipe.onclick = () => { if (wipe.dataset.sure) { S.tests = []; S.check = S.result = null; save(); drawResult(); } else { wipe.dataset.sure = 1; wipe.textContent = 'Press again to clear them for good'; } };
  const past = N ? el('details', { id: 'past', open: !!$('past')?.open }, el('summary', { textContent: `Your tests (${N})` }), ...S.tests.map(t => { const del = el('button', { textContent: 'Remove' }); del.onclick = () => { S.tests = S.tests.filter(q => q !== t); S.check = null; save(); drawResult(); }; return el('div', { className: 'past' }, el('span', { textContent: `${new Date(t.id).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}, ${t.mode} test` }), del); }), el('div', { className: 'row' }, wipe)) : '';
  box.replaceChildren(...head, ...rows, el('div', { className: 'row' }, chk, use, cp), past);
}
const slim = R => { const f = a => a.map(p => ({ s: +p.s.toFixed(1), y: +p.y.toFixed(3) })); return { ...R, detail: Object.fromEntries(Object.entries(R.detail).map(([k, d]) => [k, { ...d, points: f(d.points), curve: f(d.curve.filter((_, i) => i % 4 === 0)) }])) }; };
function chart(svg, d, best, cur) {
  const w = svg.clientWidth || 500, h = 190, pts = [...d.points, ...d.curve].map(p => ({ s: +p.s || 0, y: +p.y || 0 })), ns = 'http://www.w3.org/2000/svg';
  const x0 = Math.min(...pts.map(p => p.s), cur), x1 = Math.max(...pts.map(p => p.s), cur), y0 = Math.min(...pts.map(p => p.y)), y1 = Math.max(...pts.map(p => p.y));
  const X = s => 14 + (s - x0) / (x1 - x0 || 1) * (w - 28), Y = y => 142 - (y - y0) / (y1 - y0 || 1) * 116;
  const add = (t, a, txt) => { const e = document.createElementNS(ns, t); for (const k in a) e.setAttribute(k, a[k]); if (txt) e.textContent = txt; svg.append(e); };
  svg.replaceChildren(); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', `Score by slider value, best at ${best}`);
  const a = X(clamp(+d.lo || x0, x0, x1)), b = X(clamp(+d.hi || x1, x0, x1)); add('rect', { x: a, y: 14, width: Math.max(4, b - a), height: 136, fill: '#ff6a2b', 'fill-opacity': .38 });
  add('line', { x1: 0, x2: w, y1: 150, y2: 150, stroke: '#14191b', 'stroke-width': 2 });
  for (const p of d.points) add('circle', { cx: X(+p.s), cy: Y(+p.y), r: 4.5, fill: '#4b5557', 'fill-opacity': .55 });
  add('polyline', { points: d.curve.map(p => `${X(+p.s)},${Y(+p.y)}`).join(' '), fill: 'none', stroke: '#14191b', 'stroke-width': 3 });
  const bx = X(clamp(best, x0, x1)); add('line', { x1: bx, x2: bx, y1: 14, y2: 150, stroke: '#b23708', 'stroke-width': 4 });
  const lab = (s, t, w8) => { const x = X(clamp(s, x0, x1)); add('text', { x, y: 170, 'text-anchor': x < 60 ? 'start' : x > w - 60 ? 'end' : 'middle', 'font-size': 14, 'font-weight': w8 }, t); };
  lab(best, `best ${best}`, 700); if (Math.abs(X(clamp(cur, x0, x1)) - bx) > 90) lab(cur, `now ${cur}`, 400);
  add('text', { x: 0, y: 8, 'font-size': 13, class: 'cap' }, 'Higher is better aim');
}
let rw; addEventListener('resize', () => { clearTimeout(rw); rw = setTimeout(() => !sim && drawResult(), 150); });

// ---------- main loop ----------
const HELLO = 'Click anywhere on this page, then press A on your controller.'; let clicked = 0; addEventListener('pointerdown', () => { if (!had) clicked = performance.now(); });
let last = performance.now(), had; // had: the controller shown now, not known yet
function frame(now) {
  requestAnimationFrame(frame); const dt = (now - last) / 1000; last = now;
  const p = getPad(), name = p ? p.id.replace(/\(.*?\)/g, '').trim() || 'Controller' : null;
  if (name !== had) {
    had = name; $('pad').textContent = p ? `${name} connected` : HELLO; $('pad').className = 'status' + (p ? ' on' : ''); clicked = 0;
    for (const b of ['go-full', 'go-quick', 'go-range', 'drift', 'remap', 'go-check']) if ($(b)) $(b).disabled = !p;
    if (!p) { job = null; pause('Controller disconnected'); } else if (p.mapping !== 'standard' && S.map?.id !== p.id) $('padmsg').textContent = 'This browser doesn\'t recognise your controller\'s layout. Use Remap if the stick picture looks wrong.';
  }
  if (!p && clicked && now - clicked > 6000) { clicked = 0; $('pad').textContent = 'Still nothing? Check the controller is plugged in or paired, then press A again.'; }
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
  $('hud-l').textContent = sim.mode === 'range' ? `Horizontal ${live.h}, vertical ${live.v}, ADS 1x ${live.ads1}` : sim.mode === 'check' ? 'Old against new' : sim.target?.spray ? 'Hold fire and keep the spray on the head' : sim.target?.track ? 'Stay on the moving head' : sim.cfg.title;
  $('hud-r').textContent = sim.mode === 'range' ? 'D-pad changes sensitivity. Menu to leave.' : `${Math.round(sim.progress * 100)}% done`;
  $('bar').style.width = sim.progress * 100 + '%'; render();
}
requestAnimationFrame(frame); read(); window.siegeReady = true; // tells index.html that the page started
try { drawCal(); } catch (e) { console.error(e); S.cal = {}; drawCal(); }
drawResult();
