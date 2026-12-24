# Siege sensitivity finder

Fan-made site that finds your best controller sensitivity for Rainbow Six Siege. Static files, no build step, no tracking.

- `measure.js` reads turn speed, vertical speed and the speed-up out of a gameplay clip (no DOM, testable)
- `clip.js` turns the chosen video into small grey frames; the file never leaves the browser
- `fit.js` slider/turn-speed maths, peak finding, adding up several tests
- `sim.js` the aim drills (no drawing, testable)
- `app.js` controller input, clip checks, 3D range, results
- `npm test` runs the tests, including made-up clips with known speeds and simulated players

How a clip is measured: standing still, one full turn brings back the same picture, so the time between matching frames gives degrees per second. That also gives the size of a degree on screen, which gives vertical speed from how far the picture slides. The first moments of a turn give the speed-up. How far the stick was pushed can't be seen in a clip, so the stick response stays a setting.

The spray drill's recoil is made up, not copied from a real gun.

3D by three.js (MIT, `vendor/LICENSE`). Not affiliated with Ubisoft.
