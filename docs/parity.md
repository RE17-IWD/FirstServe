# Browser vs. Python parity (task 2)

**Question:** does `pipeline/extract.py` give the same body points as the app does in the browser, so that offline validation results carry over to the app?

**Setup (2026-11-26).** Three synthetic serves (advanced, intermediate, beginner) were drawn with the app's own figure renderer (`tools/render-sample.html`) and encoded as 960×720, 30 fps H.264 (`pipeline/frames_to_video.py`). Each video was run through:

- **Browser:** `tools/parity.html`, which calls the app's own `src/pose.js`. MediaPipe Tasks Vision 0.10.14 (WebAssembly), CPU delegate, in Chrome.
- **Python:** `pipeline/extract.py`. MediaPipe 0.10.14 (native), CPU, Python 3.12, numpy 1.26.4, OpenCV 4.10.

Both used the same model file (`pose_landmarker_full`, float16 v1, 9,398,198 bytes), VIDEO mode, and 0.5 confidence thresholds. `pipeline/compare.js` compared the outputs.

## Results

| Clip | Frames (browser / Python) | Same sample times | Pose found | Frames with opposite L/R labels | Median point difference* | Worst frame* |
|---|---|---|---|---|---|---|
| Intermediate | 72 / 72 | yes | 72 / 72 both | 2 | 0.51% | 5.2% |
| Beginner | 67 / 67 | yes | 67 / 67 both | 1 | 0.38% | 5.5% |
| Advanced | 79 / 79 | yes | 79 / 79 both | 8 | 0.75% | 6.5% |

\* Mean distance over the 13 body points the engine uses, as a percentage of frame height, after lining up left/right labels. Before lining them up, the worst frames differed by about 30% because of the label flips.

Shifting either side by one frame makes the match worse (for example, intermediate: −1 frame 1.10%, aligned 0.96%, +1 frame 1.47%). **So both runtimes read the same video frames.** The leftover ~0.5% comes from Chrome and OpenCV/FFmpeg decoding H.264 into slightly different pixels, plus small numerical differences between the WebAssembly and native builds of the model.

## Scores

| Clip | Synthetic truth | Browser | Python |
|---|---|---|---|
| Intermediate | 63 | 77 | 81 |
| Beginner | 24 | 53 | 53 |
| Advanced | 98 | 88 | 98 |

**The landmarks match closely, but the scores can still differ by up to 55 points on one check** (reach on the advanced clip: 45 in the browser, 100 in Python). The cause is in the engine, not the pipeline:

1. **MediaPipe mixes up left and right in side-on views.** On the intermediate clip it labels the hitting wrist as the *left* wrist in 38 of 71 frames, so the engine decides every clip is left-handed and scores the wrong arm and leg. This also explains why every score is far from the truth.
2. **Borderline label decisions differ between runtimes.** A frame-to-frame relabeling pass (tested here, not shipped) brings beginner to 37 / 37 but cannot fix the advanced clip (73 / 98).

**Next step (before THETIS):** stop trusting MediaPipe's left/right labels. Assign limb roles by geometry and motion instead: the toss arm is the one that rises first, the hitting arm is the one that reaches highest later, and the front foot is the one closer to the net. That fixes real-world handedness and runtime differences together.

## Caveats

- The test figures are drawn, not filmed. MediaPipe found them in every frame, but real clips (lighting, clothing, motion blur, phone compression) will behave differently. Repeat this with a few consented real clips.
- The browser ran with the CPU delegate to match Python. Phones usually use the GPU delegate, which adds another small source of difference.

## How to rerun

```sh
npm run serve                                     # local server on :8000
# render + encode a test serve
#   open http://localhost:8000/tools/render-sample.html?key=intermediate&fps=30
python pipeline/frames_to_video.py data/tmp/synthetic/intermediate_30fps --fps 30
# browser side
#   open http://localhost:8000/tools/parity.html?video=/data/tmp/synthetic/intermediate_30fps.mp4&delegate=CPU&model=/models/pose_landmarker_full.task
# python side
python pipeline/extract.py data/tmp/synthetic -o data/tmp/py
node pipeline/compare.js data/tmp/parity/intermediate_30fps.json data/tmp/py/intermediate_30fps.json
```
