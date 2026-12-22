# Filming from any side

**Question:** does the same serve get the same result wherever the phone stands?

**Short answer:** yes for the score, within limits. From the side all six checks are scored. From behind or from the net the app scores what it can see, skips the rest and says so.

## What each position can show

| Check | From the side | From behind or the net |
|---|---|---|
| Knee bend | Full | Full. If one leg hides the other, hip drop alone is used |
| Toss arm | Full | Half weight: how upright the arm is, not how straight |
| Trophy pose | Full | Skipped |
| Reach | Full | Half weight: contact height, not arm angle |
| Leg drive | Full | Full |
| Follow-through | Full | Skipped when the body hides the racket hand, which is common from behind |

Heights look the same from every side. Whether an elbow is bent does not: seen end-on, a bent arm looks straight. If half or less of the full score's weight is visible, no overall number is shown.

## How the app finds the camera

1. The shoulder and hip lines in MediaPipe's 3D points during the toss, when a server stands side-on to the net.
2. How far the racket hand crosses the picture between trophy and finish. This catches players who stand facing the net.

## Tests

**Rendered serves (2026-12-22).** Three serves with known 3D angles (`test/serve3d.js`) were drawn as a 3D figure, filmed from 12 positions and run through the real pose model. This is a mannequin, not a person, so treat it as a test of geometry. The camera positions and serves used here were also used to design the rules.

| Overall score, lowest to highest over 12 positions | Before this change (PR 4) | After |
|---|---|---|
| Advanced | 88 to 100 | 91 to 100 |
| Intermediate | 54 to 100 | 56 to 83 |
| Beginner | 33 to 78 | 30 to 43 |

After the change, 2 of the 36 clips get no overall score (too little visible), and 2 are refused before and after, because the model loses or mixes up the arms mid-swing.

Average error against the true angle: front knee read from the picture 17 degrees, from leg length 8. MediaPipe's own 3D points were 12 to 23 degrees off for elbows and knees, so they are used only to find the camera.

**THETIS (495 clips, mostly from the net side).** 436 analysed before and after; 27 of those now get no overall score.

| | PR 4 | After |
|---|---|---|
| Beginners vs experts | 55 vs 74 | 55 vs 76 |
| AUC per player [95% CI] | 0.82 [0.70, 0.92] | 0.80 [0.68, 0.91] |

Ranking is unchanged within the uncertainty. The slightly wider gap partly comes from leaving out clips with too little visible.

**Web clips.** The camera position was checked by eye. At least one clip is wrong: a player filmed from behind is called "from the side" because the model mixed up left and right.

## Still open

- No real serve has been filmed from several sides at once. That is the test that would settle this: two or three phones, one serve.
- Intermediate serves still move by up to 27 points between positions.
- A phone that moves or tilts during the clip is not corrected.
