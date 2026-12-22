# First Serve — handoff for Claude Code

## What this is
First Serve is a **free web tool that analyzes a tennis serve from a phone video**, for kids in free and low-cost public tennis programs. You upload a clip. A pose model finds 33 body points per frame. The app finds the serve phases, scores six checks, and gives one or two kid-friendly tips with drills.

The owner does the technical build himself, so explain your choices as you go.

## Hard rules
- **Analysis runs on the device.** The video must never leave the phone or laptop: no uploads, no accounts, no server-side analysis. Users are minors, and privacy is the main thing that sets us apart.
- **Free, with no daily cap.** It must work on Android and cheap phones, not just iPhone.
- **Tips are written for kids:** short, concrete, and doable with only a racket, balls and a fence.
- **No copyrighted pro footage** in the shipped app or repo. Pro clips are fine for private testing only.
- Real kids' clips need signed parent consent. Never commit them to the repo.

## Current code (v0.2): plain JS, no framework
| File | Role |
|---|---|
| `src/engine.js` | Pure analysis: preprocessing, phase detection, six checks, feedback. Also the research-based sample-serve generator (`makeSample`). Works in Node and the browser. |
| `src/render.js` | Canvas drawing: court, posed figure, racket, ball, body-point overlay |
| `src/app.js` | UI logic: playback, timeline, compare modes, results panel, MediaPipe video pipeline |
| `src/app.html` | Template with styles. `build.js` inlines the three JS files at their `/*@inline name.js*/` markers into `first-serve.html` |
| `first-serve.html` | Built single-file app |

Build: `npm run build`. Test: `npm test` (Node built-in runner, no installs). Run: `npm run serve`, then open `localhost:8000/first-serve.html`. The model download fails over file://.

## How the analysis works
- **Frame format:** `{ t, lm: [{x, y, v} × 33], w: [{x, y, z} × 33] }` (`w` = MediaPipe's rough 3D points, optional, used to find the camera angle) using MediaPipe landmark indices. x is multiplied by width/height so angles aren't distorted.
- **Pose model:** `@mediapipe/tasks-vision@0.10.32`, self-hosted (no CDN), `pose_landmarker_full`, VIDEO mode. Frames are sampled at 30 fps by seeking.
- **Preprocessing:** missing frames are filled by interpolation, then smoothed with a 5-frame moving average. Body scale H = (ankles − nose) × 1.07, and all distances are divided by H.
- **Handedness:** the hitting wrist peaks after the toss wrist. The user can override it.
- **Phases:**
  - Contact = hitting wrist highest.
  - Trophy = deepest knee bend (lowest hips) in the 1 s before contact. If the hips drop less than 2.5% of H, use the toss-arm peak instead.
  - Toss = toss wrist lowest before the trophy.
  - Drop = hitting hand lowest relative to the shoulder.
  - Finish = hitting hand lowest after contact.
- **Checks** (0–100, linear ramps). Cutoffs come from the Jacquier-Bret & Gorce 2024 meta-analysis:
  - Knee bend: front knee inside angle 165° → 125° (pros ~115°), plus hip drop.
  - Toss arm: straight arm (125° → 160°), close to vertical.
  - Trophy pose: elbow in line with the tilted shoulders (−18% → −11% of H below the shoulder); shoulder tilt 5° → 22° (pros ~25°).
  - Reach: estimated ball contact height 1.22 → 1.45 × H (pros ~1.5×); elbow 110° → 140° (elite 10 year olds average about 137°).
  - Leg drive: hip rise 3% → 11% of H (our estimate for kids).
  - Follow-through: racket hand finishes at or below the hips.
- **Feedback:** up to two fixes, ordered toss → knees → reach → trophy → legs → finish. Trophy and finish count half in the overall score. Evidence for every cutoff, tip and drill: `docs/coaching-evidence.md`. Update it when you change one.
- **Samples** (synthetic, posed from published kinematics): advanced 100, intermediate 75, beginner 29.

## Your tasks, in order
1. **Set up the repo.**
   - git init, a README, and a `package.json` with `build` and `test` scripts.
   - Node tests for `engine.js`: sample scores stay in range, mirrored and left-handed clips work, and analysis survives dropped frames and noise.
   - Keep the single-file build working.
2. **Offline pipeline (Python).**
   - `extract.py`: MediaPipe on a video (or a folder of videos) → landmark JSON in the frame format above.
   - `score.js`: runs `engine.analyze` on that JSON → CSV of phases, metrics and check scores.
   - Use the same model version as the browser so results match.
3. **THETIS validation.**
   - Get the THETIS dataset (search "THETIS dataset Gourgari", GitHub mirror). It has flat, kick and slice serves, 165 videos each: 495 serves from 31 beginners and 24 experts.
   - Score them all. Pass if experts average at least 20 points above beginners and the knee, reach and leg-drive checks each separate the groups.
   - Report per-check distributions. The THETIS camera is mostly front-on, not side-on, so note which checks break because of camera angle.
4. **Calibrate and test robustness.**
   - Tune the cutoffs on the data. Keep pro values as the "great" end.
   - Camera angle: done. Any side works; checks that can't be seen from behind or the net are skipped (docs/camera-angles.md).
   - Scores should move less than 10 points across 30 vs. 60 fps and different camera distances.
5. **Host it.** Deploy to GitHub Pages. Confirm in-browser MediaPipe works end to end on desktop Chrome, iPhone Safari and an Android phone.
6. **Then the product features:**
   - Progress history per player, stored locally.
   - A coach/group view: one coach films many kids and sees who needs which fix.
   - Spanish translations of the tips.
   - Two optional reference datasets: Bath serve mocap (CC BY 4.0, researchdata.bath.ac.uk/1454) and the 2024 Taipei tennis pose dataset (500 serve images with COCO keypoints).

## Known limits
- 2D can't measure shoulder rotation or true 3D elbow angles. Knee angle is therefore averaged with how much the hip-to-ankle distance shortens, and hip drop is weighted in. See docs/camera-angles.md.
- The handedness heuristic and the trophy fallback haven't been tested on real clips.
- Sample serves are synthetic. Replace them with consented real clips when available.
