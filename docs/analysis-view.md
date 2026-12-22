# The analysis view: what we took from the pro tools

December 2026. This note compares the First Serve results screen with how professional and consumer tennis analytics present a serve, and records what we copied, what we changed and what we left out.

## What the pro tools show

| Tool | How it presents analysis | Notes |
|---|---|---|
| **Hawk-Eye / SkeleTRACK** (Grand Slams, broadcast) | Skeleton tracking of body points plus seven points on the racket. Broadcast graphics show joint angles such as knee bend and shoulder-over-shoulder angle, racket speed, ball speed and spin, drawn over the replay. | Needs a multi-camera stadium rig. Its data and graphics are for broadcasters and teams. |
| **IBM serve quality score** (US Open 2026) | One serve score out of 100, built from tracked knee, wrist and elbow movement plus ball and placement data. Fans see it after the match, in the app's AI chat. | One number with no breakdown on screen. |
| **TennisViz / Tennis Data Innovations** (ATP) | Shot quality on a 0–10 scale. Every number is shown next to the player's own average and the tour average. | The benchmark context is the useful idea. |
| **SwingVision** (phone app, paid) | Phone camera tracking, shot-by-shot video clips, slow-motion replays, stats and trends over sessions, AI coaching notes. | Closest to us. Paid subscription with an account. |

## What First Serve now does

| Idea | Taken from | How we did it |
|---|---|---|
| Analysis drawn on the replay | Hawk-Eye broadcast | Skeleton, knee and elbow angle arcs, racket-hand trail, plus two coach markings: the shoulder line against level at the trophy (with the toss arm's straight-up guide), and the contact-height ruler with the pro 1.5× line. |
| Live stats over the video | Hawk-Eye broadcast | A corner panel shows racket-hand height, elbow and front-knee angle for the frame on screen. Hidden on phones, where the motion graph shows the same values. |
| Telemetry trace | SkeleTRACK / race-car telemetry | Motion graph: heights and angles through the serve on a dark broadcast-style panel, phase lines, pro reference lines, synced playhead, tap to seek. |
| One overall score with a breakdown | IBM serve score | The 0–100 ring stays, with "N of 6 checks look good" next to it and the six-way serve shape in the breakdown. |
| Benchmarks next to every number | TennisViz | Each measurement sits on a scale from "starting out" to "pro level", using the same cutoffs the score uses, with a PRO tick where the research gives a pro average. |
| Compare with a reference serve | Coaching apps | A "model serve" inset (the research-based advanced sample, posed from published pro kinematics) plays in step with the player: its phases line up with the player's, so trophy shows next to trophy. Rhythm bars compare the timing. |

## What we deliberately left out

- **Ball speed, spin and placement.** One phone, no ball tracking. We don't guess them.
- **Shoulder rotation and true 3D angles.** 2D video can't measure them (see Known limits in CLAUDE.md).
- **Cloud processing and accounts.** Everything above runs on the device; the video is never uploaded.
- **Real pro footage as the reference.** It's copyrighted. The model serve is synthetic and labelled as a model.

## Keeping it kid-first

The default tab is still "Your fix": one tip, one drill and what's working. The numbers are in "Full breakdown", for coaches and older players. The panel says the pro numbers come from adult studies and haven't been checked on kids.

## Sources

- Hawk-Eye, "SkeleTRACK: a new era of data in tennis": https://www.hawkeyeinnovations.com/news/4243365/skeletrack-a-new-era-of-data-in-tennis
- Fortune, "IBM launched limb tracking at this year's U.S. Open" (12 Sep 2026): https://fortune.com/2026/09/12/ibm-launched-limb-tracking-at-this-years-u-s-open-and-its-scoring-every-tennis-players-serve-for-fans-to-see/
- ATP Tour, "Insights introduction" (TennisViz): https://www.atptour.com/en/news/insights-introduction
- iMore, "Level up your serve with AI-powered tennis coaching app SwingVision": https://www.imore.com/apps/level-up-your-serve-with-ai-powered-tennis-coaching-iphone-app-swingvision
