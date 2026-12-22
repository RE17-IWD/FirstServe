# First Serve

A free web tool that checks a tennis serve from a phone video. It is built for kids in free and low-cost public tennis programs.

You pick a clip. A pose model finds 33 body points in each frame. The app finds the parts of the serve (toss, trophy, racket drop, contact, finish), scores six checks, and gives one or two tips with drills you can do with a racket, some balls and a fence.

**The video never leaves your device.** All analysis runs in the browser. Nothing is uploaded, there are no accounts, and there is no daily limit. The page loads nothing from other companies (no CDNs, web fonts or analytics; a Content-Security-Policy enforces this), and after the first analysis a service worker keeps the app and model on the device, so it works offline.

## Try it

```sh
npm run serve
```

Then open <http://localhost:8000/first-serve.html>. Real-video analysis needs `npm install` (for the MediaPipe library) and the model in `models/` (`python pipeline/extract.py --help` downloads it), because the app only loads them from its own site, never from a CDN. The dev server falls back to `site/` for `vendor/`, `models/` and `sw.js`. It does not work if you open the file directly from disk.

You need Node 18 or newer.

## Develop

| Command | What it does |
|---|---|
| `npm run build` | Inlines `src/*.js` into `src/app.html` and writes `first-serve.html` |
| `npm test` | Runs the engine, build and scoring tests (Node's built-in test runner, nothing to install) |
| `npm run serve` | Builds, then serves the repo on <http://localhost:8000> (`tools/devserver.js`, local only) |

Edit the files in `src/`, then rebuild. Do not edit `first-serve.html` by hand, because the next build overwrites it.

```
src/engine.js    analysis: cleanup, phases, six checks, tips, sample-serve generator (Node + browser)
src/render.js    canvas drawing: court, figure, racket, ball (the model-serve inset uses it)
src/overlay.js   analysis drawn on the player's own video: skeleton, angles, racket path, trophy and contact markings
src/pose.js      video -> body points with MediaPipe (shared by the app and tools/parity.html)
src/app.js       UI: playback, timeline, motion graph, rhythm, model serve, results (Your fix / Full breakdown)
src/app.html     page template and styles
build.js         makes the single-file first-serve.html
pipeline/        offline scoring of many videos (see below)
tools/           dev server and browser test pages
test/            node:test suites, plus test_extract.py
```

## Offline pipeline

Scores a folder of videos with the same model and engine as the app, for validation.

```sh
conda create -n firstserve -c conda-forge --override-channels python=3.12 pip
conda activate firstserve
pip install -r pipeline/requirements.txt

python pipeline/extract.py videos/ -j 4          # -> data/landmarks/**/*.json
node pipeline/score.js data/landmarks -o results/scores.csv
```

- `extract.py` runs MediaPipe Pose 0.10.32 (`pose_landmarker_full`), exactly like the browser: the same 30 fps sampling grid, 12 s cap, timestamps and confidence settings. It downloads the model to `models/` on first run and checks its sha256 (the same hash `tools/site.js` checks before publishing). Folders are searched recursively and the output keeps the same layout. Videos that already have JSON are skipped unless you pass `--overwrite`.
- `score.js` writes one CSV row per clip: the overall score, six check scores, phase times and frame numbers, every raw metric, the two tips the app would show, and warnings. `--hand right|left` skips handedness detection.
- `compare.js a.json b.json` measures how far two landmark files of the same video differ. Results of the browser/Python parity check are in [docs/parity.md](docs/parity.md).
- Landmark JSON from real kids' clips counts as personal data. `data/` and `results/` are gitignored as a whole, so keep it there.

**On a slow or flaky connection:** pip and conda restart a big download from zero every time the connection drops. `tools/fetch.py` resumes instead. Download the wheels with it, then install offline:

```sh
python tools/fetch.py wheels/ URL [URL ...]       # or --list urls.txt
pip install --no-index --no-deps wheels/*.whl
```

Running pose detection only needs mediapipe, numpy<2, opencv-python, protobuf, absl-py, attrs, flatbuffers and matplotlib (plus matplotlib's own dependencies). jax, jaxlib and scipy are listed as mediapipe dependencies, but only its training tools use them.

## The six checks

| Check | What it measures | What strong players do |
|---|---|---|
| Knee bend | Front-knee angle and hip drop at the trophy | about 115° |
| Toss arm | How straight and vertical the toss arm is | 160°+, pointing up (coaching advice, not a studied value) |
| Trophy pose | Elbow height and shoulder tilt | elbow in line with the tilted shoulders, about 25° tilt |
| Reach | Estimated ball-contact height and arm angle | about 1.5× body height, about 150° (elite 10 year olds about 137°) |
| Leg drive | How far the hips rise from the bend to the hit | feet leave the court |
| Follow-through | Where the racket hand finishes | low, across the body (coaching advice) |

Knee, trophy and reach cutoffs come from motion-capture studies, including studies of trained 9 to 12 year olds. Toss arm, leg drive and follow-through rely on coaching advice or our own estimate. Trophy and follow-through count half in the overall score. [docs/coaching-evidence.md](docs/coaching-evidence.md) has the evidence for every cutoff, tip and drill. Every distance is divided by the player's height, so kids and adults are measured on the same scale.

## The analysis view

After an analysis the page shows, on top of the player's video, the skeleton, live joint angles, the racket-hand path, the shoulder tilt at the trophy and the ball-contact height against the pro average. Live stats sit in the corner, and an optional "model serve" inset plays a research-based model serve in step with the player's phases.

Below the video, a motion graph traces racket hand, toss hand and hip height and the knee and elbow angles through the serve, with pro reference lines, and a rhythm bar compares the timing of each part with the model serve. The results panel has two tabs: "Your fix" (one tip and one drill, for kids) and "Full breakdown" (a six-way serve shape and every measurement on a beginner-to-pro scale, for coaches). See `docs/analysis-view.md` for how this compares with Hawk-Eye, SwingVision and TennisViz.

## Privacy and data rules

- Clips of real kids need signed parent consent and must never be committed. `.gitignore` blocks video formats in any letter case (including Android's `.3gp`), plus all of `data/` and `results/`.
- Copyrighted pro footage may be used only for private testing. Never commit it.
- The sample serves are synthetic. They are posed from published kinematics, not filmed.

## Status

v0.2 prototype with an offline scoring pipeline. See `CLAUDE.md` for the roadmap: THETIS validation, calibration, hosting, and coach features.
