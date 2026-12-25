// Starts the real page code on a tiny pretend page, with every kind of saved data a returning visitor can have.
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs';
const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8'), edge = 'high';
class El {
  constructor(tag = 'div') { Object.assign(this, { tag, kids: [], style: {}, dataset: {}, classList: { toggle() {} }, value: '', own: '', hidden: false, clientWidth: 500, on: {} }); }
  set textContent(t) { this.own = String(t); this.kids = []; } get textContent() { return this.own + this.kids.map(k => k.textContent ?? k).join(' '); }
  append(...k) { this.kids.push(...k); } replaceChildren(...k) { this.own = ''; this.kids = k; }
  addEventListener(t, f) { this.on[t] = f; } setAttribute() {} focus() {} scrollIntoView() {} animate() {} pause() {}
  getContext() { return this.g ||= new Proxy({ arcs: 0 }, { get: (t, k) => k === 'arcs' ? t.arcs : k === 'arc' ? () => t.arcs++ : () => ({}), set: () => true }); }
}
let n = 0;
async function start(saved, hash = '') {
  const ids = {}, queue = [], errors = []; for (const [tag, name, id] of html.matchAll(/<(\w+)[^>]*?\sid="([^"]+)"[^>]*>/g)) { const e = ids[id] = new El(name), at = k => tag.match(new RegExp(` ${k}="([^"]*)"`))?.[1]; e.value = at('value') ?? ''; e.min = at('min') ?? ''; e.max = at('max') ?? ''; }
  ids.exp.value = '1.6'; ids.style.value = 'balanced'; ids.shape.value = 'auto'; ids.pad.textContent = html.match(/id="pad"[^>]*>([^<]*)/)[1];
  const pad = { index: 0, id: 'Xbox Controller (STANDARD GAMEPAD)', mapping: 'standard', axes: [0, 0, .5, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) }, store = { 'siege-sens-v1': typeof saved === 'string' ? saved : JSON.stringify(saved) }, log = console.error;
  const g = { document: { getElementById: i => ids[i] || find(ids, i), createElement: t => new El(t), createElementNS: (_, t) => new El(t), addEventListener() {}, body: new El(), documentElement: new El() }, location: { hash, pathname: '/', origin: 'https://x.test' }, history: { replaceState() {} }, localStorage: { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = v; } }, addEventListener() {}, requestAnimationFrame: f => queue.push(f), navigator: { getGamepads: () => [pad], userAgent: 'test' }, window: {} };
  for (const k in g) Object.defineProperty(globalThis, k, { value: g[k], configurable: true, writable: true });
  console.error = e => errors.push(e); try { await import('../app.js?start=' + ++n); for (let i = 1; i < 4; i++) queue.splice(0).forEach(f => f(performance.now() + i * 16)); await new Promise(r => setTimeout(r)); } finally { console.error = log; }
  assert.equal(ids.pad.textContent, 'Xbox Controller connected'); assert.ok(ids.plot.getContext().arcs > 5, 'stick circle drawn'); assert.equal(ids['go-quick'].disabled, false); assert.equal(globalThis.window.siegeReady, true);
  return { ids, errors, text: ids.results.textContent };
}
const find = (ids, id) => { const walk = e => e instanceof El ? (e.id === id ? e : e.kids.map(walk).find(Boolean)) : null; return Object.values(ids).map(walk).find(Boolean) || null; };

const set = { h: 50, v: 45, ads1: 50, ads25: 50, dead: 10, fov: 60, exp: 1.6 }, cur = { h: 50, v: 45, ads1: 50, ads25: 50 }, pts = [{ s: 30, y: 1 }, { s: 50, y: 1.2 }, { s: 70, y: 1.4 }];
const old = (over = {}) => ({ set, cal: { hipA: { sec: 9, slider: 50, hip: 50 } }, map: null, result: { mode: 'quick', calibrated: true, timed: { h: true }, current: cur, best: { ...cur, h: 70 }, date: 'x', detail: Object.fromEntries(['h', 'v', 'ads1'].map(k => [k, { lo: 60, hi: 70, confidence: 'fair', edge: null, limit: null, points: pts, curve: pts, overFast: .5, overNear: .1, ...over }])) } });
const played = slope => { const speeds = [110, 150, 200, 270, 360], rows = () => [...speeds, ...speeds].flatMap(s => [0, 1].map(k => [s, +(2 + (slope ? slope * Math.log2(s / 200) : -(Math.log2(s / 200) ** 2))).toFixed(3), k, ...(k ? [] : [.2])])); return { id: 1766600000000 + slope * 1000, mode: 'quick', current: cur, feel: '10/1.6/1.0/0.0/0.0', ramp: { g0: 1, d: 0, len: 0 }, obs: { h: rows(), v: rows(), ads1: rows() } }; };
test('a first visit', async () => { const r = await start(null); assert.deepEqual(r.errors, []); assert.equal(+r.ids.dead.value, 5); for (const k of ['h', 'v', 'ads1', 'ads25']) assert.equal(+r.ids[k].value, 50); assert.match(r.ids.setnote.textContent, /only starting values/); });
test('results saved by the first version', async () => {
  for (const over of [{}, { edge }, { edge: 'low', confidence: 'weak' }, { limit: 'max', edge }]) { const r = await start(old(over)); assert.deepEqual(r.errors, []); assert.match(r.text, /Your best Siege settings/); if (over.edge && !over.limit) assert.match(r.text, /Partial answer/); }
});
test('saved tests, with the best at the middle or at either edge', async () => {
  for (const slope of [0, 1, -1]) { const r = await start({ set, cal: {}, map: null, tests: [played(slope), { ...played(slope), id: 5 }] }); assert.deepEqual(r.errors, []); assert.match(r.text, /Added up from 2 tests/); if (slope) assert.match(r.text, /Play another test and it will look further/); }
});
test('damaged saved data or link still leaves a working controller', async () => {
  for (const bad of ['{oops', 'null', '5', { set: null, cal: null, tests: 5 }, { ...old(), cal: { hipA: null, v: 7 } }, { set, cal: {}, result: { best: {}, detail: { h: {} } } }, { set, cal: {}, tests: [{ id: 1, feel: 'a', current: {}, obs: { h: [[1, 2]] } }] }]) await start(bad);
  await start(null, '#r=not-a-link');
});

test('a page that cannot start says so, and every file carries the same version', () => {
  const code = html.match(/<script>\n([\s\S]*?)<\/script>/)[1], on = {}, later = [], pad = { textContent: 'Click anywhere' }, win = {};
  new Function('window', 'document', 'navigator', 'addEventListener', 'setTimeout', code)(win, { getElementById: () => pad }, { userAgent: 'TestBrowser 1' }, (k, f) => { on[k] = f; }, f => later.push(f));
  on.error({ message: 'Boom', filename: 'https://x/app.js?v=10', lineno: 7, target: win }); later.forEach(f => f()); assert.match(pad.textContent, /couldn't start.*Boom at app.js\?v=10:7, TestBrowser 1/);
  pad.textContent = 'Xbox connected'; win.siegeReady = true; later.forEach(f => f()); assert.equal(pad.textContent, 'Xbox connected');
  const v = [...html.matchAll(/\?v=(\d+)/g)].map(m => m[1]); assert.equal(new Set(v).size, 1); assert.ok(code.includes('v' + v[0] + ','));
  for (const f of fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8').matchAll(/from '\.\/(\w+\.js)'/g)) assert.ok(html.includes(`"./${f[1]}":"./${f[1]}?v=${v[0]}"`), f[1]);
});
