// Made-up gameplay clips with known turn speeds: a furnished room, a gun and HUD that never move, motion blur and noise.
import { rng } from '../fit.js';
import { rampTurned, INSTANT } from '../fit.js';
const D = Math.PI / 180, PW = 2048, PH = 1024;
export function room(seed = 1, twin = false, grain = 0) { // twin: opposite walls look nearly the same, grain: fine detail, as real walls have
  const r = rng(seed), P = new Uint8Array(PW * PH), X = [-4, 6], Z = [-5, 3.5], Y = [-1.6, 1.5], things = [];
  const q0 = rng(seed + 99), speck = Array.from({ length: grain ? 512 * 256 : 0 }, () => q0() - .5);
  for (let wall = 0; wall < 4; wall++) { const L = things[wall] = []; for (let i = 0; i < 9; i++) { const w = .4 + r() * 1.6, h = .3 + r() * 1.4; L.push({ a: -5 + r() * 11, b: -1.6 + r() * 2.4, w, h, v: 40 + r() * 190, s: 3 + r() * 14 }); } }
  if (twin) { things[2] = things[0].map((q, i) => i ? q : { ...q, v: 255 - q.v }); things[3] = things[1]; X[0] = -5; X[1] = 5; Z[0] = -5; Z[1] = 5; }
  for (let y = 0; y < PH; y++) for (let x = 0; x < PW; x++) {
    const lon = (x / PW * 2 - 1) * Math.PI, lat = (.5 - y / PH) * Math.PI, dx = Math.sin(lon) * Math.cos(lat), dy = Math.sin(lat), dz = Math.cos(lon) * Math.cos(lat);
    const tx = (dx > 0 ? X[1] : X[0]) / dx, tz = (dz > 0 ? Z[1] : Z[0]) / dz, ty = (dy > 0 ? Y[1] : Y[0]) / dy, t = Math.min(tx, ty, tz), px = dx * t, py = dy * t, pz = dz * t; let v;
    if (t === ty) v = dy < 0 ? 95 + (((Math.floor(px / .7) + Math.floor(pz / .7)) & 1) ? 22 : 0) + 14 * Math.sin(px * 3.1 + pz * 1.7) : 185 + (Math.hypot(px - 1.5, pz + 1) < .7 ? 65 : 0) - (Math.abs(pz % 1.6) < .08 ? 40 : 0);
    else { const wall = t === tx ? (dx > 0 ? 0 : 2) : dz > 0 ? 1 : 3, a = (wall & 1) ? px * (twin && wall === 3 ? -1 : 1) : pz * (twin && wall === 2 ? -1 : 1); v = [150, 120, 165, 135][twin ? wall & 1 : wall] + 8 * Math.sin(a * 9) * (py < -.6 ? 1 : 0); for (const q of things[wall]) if (a > q.a && a < q.a + q.w && py > q.b && py < q.b + q.h) v = q.v + 18 * Math.sin((a + py) * q.s); }
    if (grain) v += grain * (speck[(y >> 2) * 512 + (x >> 2)] + speck[(y >> 1) % 256 * 512 + (x >> 1) % 512]);
    P[y * PW + x] = v < 0 ? 0 : v > 255 ? 255 : v;
  }
  return P;
}
// script: [{ do: 'wait'|'h'|'v'|'look'|'spray'|'menu', time, speed, ramp, fov, drift, from }]; every push starts from rest
// look: gentle wandering, spray: recoil kicks being pulled back down, menu: the options screen covers the view
export function pose(script, t) {
  let yaw = 0, pitch = 0, fov = 60, ads = false, menu = false;
  for (const s of script) {
    if (s.fov) fov = s.fov; if (s.ads != null) ads = s.ads; if (s.from != null) pitch = s.from;
    const q = Math.min(t, s.time), a = (s.speed || 0) * rampTurned(s.ramp || INSTANT, q);
    if (s.do === 'h') { yaw += a; pitch += a * (s.drift || 0); } if (s.do === 'v') pitch = Math.max(-85, Math.min(85, pitch + a));
    if (s.do === 'look') { yaw += 25 * Math.sin(q * 1.9) * Math.sin(q * .7); pitch += 9 * Math.sin(q * 1.3); } if (s.do === 'spray') { pitch += 3 * (1 - Math.exp(-q * 3)) + .5 * Math.abs(Math.sin(q * 42)); yaw += 1.2 * Math.sin(q * 6); }
    menu = s.do === 'menu'; if (t <= s.time) break; t -= s.time;
  }
  return { yaw, pitch, fov, ads, menu, t };
}
// stretch: 4 / 3 is a 4:3 game pulled out to a 16:9 screen
export function clip(script, { fps = 60, w = 160, h = 90, pano = room(), noise = 3, seed = 5, blur = 3, aa = 2, drop = 0, twice = false, stretch = 1 } = {}) {
  const r = rng(seed), total = script.reduce((s, q) => s + q.time, 0), frames = [], ts = [], half = h / 2, S = 1 / (blur * aa * aa);
  for (let k = 0; k / fps < total; k++) {
    const t = k / fps; if (drop && r() < drop) continue;
    const F = new Uint8Array(w * h), acc = new Float32Array(w * h), T = twice ? Math.floor(k / 2) * 2 / fps : t;
    for (let b = 0; b < blur; b++) {
      const p = pose(script, T + (blur > 1 ? b / blur * .5 / fps : 0)), f = half / Math.tan(p.fov * D / 2), cp = Math.cos(p.pitch * D), sp = Math.sin(p.pitch * D);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let j = 0; j < aa * aa; j++) {
        const u = (x - w / 2 + ((j % aa) + .5) / aa) / stretch, v = -(y - half + (Math.floor(j / aa) + .5) / aa), Y = v * cp + f * sp, Zc = f * cp - v * sp, lat = Math.atan2(Y, Math.hypot(u, Zc)), lon = Math.atan2(u, Zc) / D + p.yaw;
        const q = ((lon / 360 + .5) % 1 + 1) % 1; acc[y * w + x] += pano[Math.min(PH - 1, Math.floor((.5 - lat / Math.PI) * PH)) * PW + Math.floor(q * PW)] * S;
      }
    }
    const { ads, menu, t: into } = pose(script, t);
    if (menu) for (let i = 0; i < acc.length; i++) { const y = Math.floor(i / w), row = Math.floor(y / 9); acc[i] = 30 + (row === Math.floor(into * 1.5) % 9 ? 90 : 0) + (y % 9 > 3 && i % w > 20 && i % w < 60 + row * 5 && (i * 7) % 5 < 3 ? 120 : 0); }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const nx = x / w, ny = y / h; let v = acc[y * w + x];
      if (menu) ; else if (ads ? Math.abs(nx - .5) < .1 + (ny - .5) * .5 && ny > .53 || Math.abs(Math.hypot((nx - .5) * w / h, ny - .5) - .3) < .03 : nx > .58 && ny > .55 && nx + ny > 1.3) v = 45 + 25 * Math.sin(nx * 60) * Math.sin(ny * 40); // gun or sight
      if (ny > .9 && nx < .2 || ny < .07 && Math.abs(nx - .5) < .12) v = (Math.floor(x / w * 80) & 1) ? 235 : 60; // HUD
      v += (r() + r() - 1) * noise; F[y * w + x] = v < 0 ? 0 : v > 255 ? 255 : v;
    }
    frames.push(F); ts.push(t);
  }
  return { frames, t: ts, w, h };
}
