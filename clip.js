// Reads a clip into small grey frames. The file is opened from disk and never leaves the browser.
const WIDE = 160, LONGEST = 150;
const once = (v, ok, bad = 'error', ms = 15000) => new Promise((yes, no) => { const t = setTimeout(() => no(new Error('slow')), ms); v.addEventListener(ok, () => { clearTimeout(t); yes(); }, { once: true }); v.addEventListener(bad, () => { clearTimeout(t); no(new Error('unreadable')); }, { once: true }); });
export async function openClip(file, video) {
  if (video.dataset.url) URL.revokeObjectURL(video.dataset.url);
  Object.assign(video, { muted: true, playsInline: true, preload: 'auto' }); video.dataset.url = video.src = URL.createObjectURL(file);
  if (video.readyState < 2) await once(video, 'loadeddata');
  if (!video.videoWidth) throw new Error('unreadable');
  return video;
}
export async function readFrames(video, tick = () => {}, stop = () => false) {
  const w = WIDE, h = Math.max(40, Math.round(WIDE * video.videoHeight / video.videoWidth / 2) * 2), c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true }), frames = [], t = [], end = Math.min(LONGEST, Number.isFinite(video.duration) ? video.duration : LONGEST); g.imageSmoothingQuality = 'high';
  const grab = time => {
    if (t.length && time <= t.at(-1) + 1e-4) return; g.drawImage(video, 0, 0, w, h);
    const d = g.getImageData(0, 0, w, h).data, f = new Uint8Array(w * h); for (let i = 0, k = 0; i < f.length; i++, k += 4) f[i] = (d[k] * 77 + d[k + 1] * 150 + d[k + 2] * 29) >> 8;
    frames.push(f); t.push(time); tick(Math.min(1, time / end));
  };
  let played = false;
  if (video.requestVideoFrameCallback) played = await new Promise(done => { // play it through; each frame arrives with its exact time
    let seen = null, lost = 0, last = performance.now(), over = false;
    const finish = v => { if (over) return; over = true; clearInterval(watch); document.removeEventListener('visibilitychange', vis); video.pause(); done(v); };
    const vis = () => { last = performance.now(); if (document.hidden) video.pause(); else video.play().catch(() => finish(false)); };
    const watch = setInterval(() => { if (stop()) finish(true); else if (!document.hidden && performance.now() - last > 5000) finish(t.length > 30 && video.ended); }, 250);
    const next = (now, m) => {
      if (over) return; last = performance.now(); if (seen != null) lost += Math.max(0, m.presentedFrames - seen - 1); seen = m.presentedFrames;
      grab(m.mediaTime); if (m.mediaTime >= end - .001) return finish(true);
      if (lost > 8 && video.playbackRate > .3) { video.playbackRate /= 2; lost = 0; } // too fast for this computer: slow down
      video.requestVideoFrameCallback(next);
    };
    document.addEventListener('visibilitychange', vis); video.addEventListener('ended', () => setTimeout(() => finish(true), 120), { once: true });
    video.requestVideoFrameCallback(next); video.playbackRate = 1; (video.currentTime > .01 ? show(video, 0) : Promise.resolve()).then(() => video.play()).catch(() => finish(false));
  });
  if (!played && !stop()) { frames.length = t.length = 0; for (let x = 0; x < end && !stop(); x += 1 / 60) { await show(video, x); grab(x); } } // step through it instead
  video.playbackRate = 1;
  return { frames, t, w, h, cut: Number.isFinite(video.duration) && video.duration > LONGEST };
}
export async function show(video, time) { // land just inside the frame, not on its edge
  const x = Math.min(time + .002, (video.duration || 1e9) - .001); if (Math.abs(video.currentTime - x) < 1e-4 && video.readyState > 1) return;
  const s = once(video, 'seeked', 'error', 8000); video.currentTime = x; await s;
}
