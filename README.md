# First Serve

A free web tool that checks a tennis serve from a phone video. It is built for kids in free and low-cost public tennis programs.

You pick a clip. A pose model finds 33 body points in each frame. The app finds the parts of the serve (toss, trophy, racket drop, contact, finish), scores six checks, and gives one or two tips with drills you can do with a racket, some balls and a fence.

**The video never leaves your device.** All analysis runs in the browser. Nothing is uploaded, there are no accounts, and there is no daily limit.

## Try it

```sh
npm run serve
```

Then open <http://localhost:8000/first-serve.html>. The sample serves work anywhere. Real-video analysis downloads the pose model, so it needs a web server (it does not work if you open the file directly from disk).

You need Node 18 or newer. `npm run serve` also needs Python 3 for the local web server.

## Develop

| Command | What it does |
|---|---|
| `npm run build` | Inlines `src/*.js` into `src/app.html` and writes `first-serve.html` |
| `npm test` | Runs the engine and build tests (Node's built-in test runner, nothing to install) |

Edit the files in `src/`, then rebuild. Do not edit `first-serve.html` by hand, because the next build overwrites it.

```
src/engine.js    analysis: cleanup, phases, six checks, tips, sample-serve generator (Node + browser)
src/render.js    canvas drawing: court, figure, racket, ball, body-point overlay
src/app.js       UI: playback, timeline, compare modes, results, MediaPipe video pipeline
src/app.html     page template and styles
build.js         makes the single-file first-serve.html
test/            node:test suites
```

## The six checks

| Check | What it measures | Pro value |
|---|---|---|
| Knee bend | Front-knee angle and hip drop at the trophy | about 115° |
| Toss arm | How straight and vertical the toss arm is | 160°+, pointing up |
| Trophy pose | Elbow height and shoulder tilt | elbow at shoulder height, about 25° tilt |
| Reach | Estimated ball-contact height and arm angle | about 1.5× body height, about 150° |
| Leg drive | How far the hips rise from the bend to the hit | feet leave the court |
| Follow-through | Where the racket hand finishes | below the hips |

The cutoffs come from the Jacquier-Bret & Gorce (2024) meta-analysis of serve kinematics. Every distance is divided by the player's height, so kids and adults are measured on the same scale.

## Privacy and data rules

- Clips of real kids need signed parent consent and must never be committed. `.gitignore` blocks common video formats.
- Copyrighted pro footage may be used only for private testing. Never commit it.
- The sample serves are synthetic. They are posed from published kinematics, not filmed.

## Status

v0.2 prototype. See `CLAUDE.md` for the roadmap: offline Python pipeline, THETIS validation, calibration, hosting, and coach features.
