# THETIS validation (task 3), first pass

**Question:** do First Serve scores separate experienced players from beginners on real video?

**Data.** THETIS (Gourgari et al. 2013), the 495 RGB serve clips (flat, kick, slice): 31 beginners (p1–p31) and 24 experts (p32–p55), 2–4 repeats each. Kinect RGB, 640×480, 18 fps, indoor gym. Downloaded from github.com/THETIS-dataset/dataset (sparse checkout of `VIDEO_RGB/*_service`). Not redistributed.

**Run (2026-12-09).** `pipeline/extract.py` with MediaPipe 0.10.32 (`pose_landmarker_full`), then `node tools/thetis_summary.js src/engine.js data/thetis_lm`. AUC = chance that a random expert clip outscores a random beginner clip (0.5 = no separation, 1.0 = perfect).

| Check | Beginners (mean ± SD) | Experts (mean ± SD) | AUC |
|---|---|---|---|
| **Overall** | **54 ± 14** | **71 ± 16** | **0.80** |
| Knee bend | 29 ± 30 | 64 ± 37 | 0.75 |
| Toss arm | 52 ± 38 | 80 ± 28 | 0.71 |
| Reach | 76 ± 28 | 92 ± 15 | 0.67 |
| Leg drive | 29 ± 35 | 49 ± 41 | 0.63 |
| Trophy pose | 41 ± 25 | 46 ± 23 | 0.56 |
| Follow-through | 93 ± 14 | 91 ± 15 | 0.48 |

474 of 495 clips analysed (21 "no serve found", mostly clips where the racket hand is hidden or leaves the frame for the whole swing).

**Pass criteria from CLAUDE.md:** experts ≥ 20 points above beginners: **17 points, just short**. Knee, reach and leg drive each separate the groups: **yes** (AUC 0.75 / 0.67 / 0.63).

## What changed from v0.2 on the same clips

v0.2 scored 53 vs 73 (AUC 0.82) on the same clips, with only 4 failures, so on THETIS v0.3 is slightly worse. The v0.3 changes target phone footage that THETIS doesn't have: label swaps in side-on views, extra footage before and after the serve, and clips with more than one hand movement. On THETIS, the stricter contact rule rejects 17 more clips where the racket hand is never clearly seen above the head. Whether v0.3 is better on side-on phone clips still has to be shown on those clips.

## Why trophy and follow-through don't separate the groups here

- **Camera angle.** THETIS films from the front or a diagonal, not the side. Shoulder tilt and elbow height at the trophy are hard to read when the player faces the camera, and the engine's camera-angle estimate flags many THETIS clips as front/angled.
- **Mirrored video.** Kinect RGB is mirrored, so most right-handers appear left-handed. Handedness detection handles this, so it does not change scores.
- **Follow-through.** Every THETIS player, beginner or not, walks toward the camera after the serve with the racket low, so the "hand finishes low" check is satisfied by everyone.
- **18 fps and blur.** The racket arm moves ~1 m between frames near contact, and MediaPipe often loses the wrist.

## Next

Calibrate on side-on clips (free-license Pexels clips and private YouTube tests), where all six checks are measurable. Re-run this table after each engine change: `node tools/thetis_summary.js src/engine.js data/thetis_lm`.

## Changes since the first v0.3 run (2026-12-09)

- **Feet out of the picture:** if the knees and ankles are hidden or outside the frame for more than 40% of the serve, the knee and leg-drive checks are skipped (shown as n/a) instead of scored as a straight leg. The overall score then uses the other four checks, and the app asks the player to step the camera back. This affects 10 of the 474 THETIS clips.
- **Toss arm** is measured at the trophy pose again, because a toss arm that has already dropped by then is a real beginner habit. It is measured at the top of the toss only when the hand is still rising at the trophy frame.
- **Knee bend** can still be earned from hip drop alone, which helps front-view clips where the knee angle looks straight. The hip-drop range for that route is now stricter (3% → 10% of height), which keeps beginners from scoring well on it.
- **Slow motion** is detected and the time windows stretch to match.

## Re-run after the PR 2 engine changes (2026-12-22)

Same 495 clips, landmarks extracted again with MediaPipe 0.10.32. `tools/thetis_summary.js` now leaves skipped checks out instead of counting them as 0, and adds a per-player AUC (each player's mean score) with a bootstrap 95% interval over players. The per-clip AUC treats ~9 clips from one player as independent, so it overstates certainty.

| | v0.3 (Dec 9 engine) | After PR 2 | After PR 2 + toss rule fix |
|---|---|---|---|
| Clips analysed | 474 | 409 | 436 |
| Overall, beginners vs experts | 54 vs 71 | 56 vs 70 | 54 vs 70 |
| Gap | 17.6 | 13.7 | 15.3 |
| AUC per player [95% CI] | 0.85 [0.74, 0.94] | 0.82 [0.69, 0.92] | 0.83 [0.71, 0.92] |

Per check, after the fix (AUC per player [95% CI]): knee bend 0.82 [0.71, 0.92], reach 0.78 [0.65, 0.89], toss arm 0.73 [0.58, 0.85], leg drive 0.69 [0.55, 0.82], trophy 0.54 [0.39, 0.69], follow-through 0.43 [0.28, 0.59].

**What PR 2 changed on THETIS, and why**
- **The serve check turned away 46 real beginner serves** because it required the toss hand to reach shoulder height. Many THETIS beginners release a low toss around chest height. The rule now asks for the middle of the chest; the speed and racket-hand rules still reject non-serves (all engine tests pass). 27 clips came back; 59 are still refused (24 where the swing can't be found at all, 13 with a racket hand too slow or blurred at 18 fps to count as a swing).
- **Reach is now skipped on 73 expert clips** where MediaPipe can't see the racket hand at contact (18 fps motion blur). Before PR 2 the reach score on those clips came from a guessed wrist position. This is the honest behaviour, but it removes experts' best check from their overall score, which is most of why the gap shrank.

**Pass criteria:** experts ≥ 20 points above beginners: **no (15 points)**. Knee, reach and leg drive each separate the groups: **yes**, though leg drive's interval comes close to 0.5. Trophy and follow-through still don't separate the groups on this front-on, 18 fps footage, for the reasons above. They should get less weight in the overall score until side-on clips show whether they work there (review item 35).
