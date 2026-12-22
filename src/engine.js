/* ==========================================================================
   First Serve — analysis engine
   Pure functions, no DOM. Works on MediaPipe Pose (33-landmark) sequences.

   Frame format:  { t: seconds, lm: [ {x, y, v} x 33 ] | null, w: [ {x, y, z} x 33 ] }
     x, y are in "frame-height units": y in 0..1 (down), x in 0..aspect.
     (MediaPipe gives x,y in 0..1 of width/height; multiply x by W/H so
      angles are not distorted by the video's aspect ratio.)
     w (optional) is MediaPipe's 3D guess: metres, origin between the hips, x right,
      y down, z away from the camera. It is too rough to measure joint angles with, but
      good enough to tell where the camera stood (see cameraView).
   ========================================================================== */
(function (root) {
  'use strict';

  // MediaPipe landmark indices
  const L = {
    nose: 0, lSh: 11, rSh: 12, lEl: 13, rEl: 14, lWr: 15, rWr: 16,
    lHip: 23, rHip: 24, lKn: 25, rKn: 26, lAn: 27, rAn: 28,
  };

  /* ---------------------------------------------------------------- math */
  const deg = (r) => (r * 180) / Math.PI;
  const rad = (d) => (d * Math.PI) / 180;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, k) => a + (b - a) * k;
  const mid = (p, q) => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, v: Math.min(p.v, q.v) });
  const dist = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
  // interior angle at b (degrees, 0..180)
  function angle3(a, b, c) {
    const v1x = a.x - b.x, v1y = a.y - b.y, v2x = c.x - b.x, v2y = c.y - b.y;
    const d = Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y) || 1e-9;
    return deg(Math.acos(clamp((v1x * v2x + v1y * v2y) / d, -1, 1)));
  }
  // angle of vector p->q away from straight up (0 = up, 90 = sideways, 180 = down)
  function fromVertical(p, q) {
    return deg(Math.acos(clamp((p.y - q.y) / (dist(p, q) || 1e-9), -1, 1)));
  }
  function median(arr) {
    const s = arr.filter(Number.isFinite).sort((a, b) => a - b);
    if (!s.length) return NaN;
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }
  function quantile(arr, p) {
    const s = arr.filter(Number.isFinite).sort((a, b) => a - b);
    return s.length ? s[Math.round(p * (s.length - 1))] : NaN;
  }
  // Knee angle that reads about the same from every side: the average of two estimates.
  //  1. The angle drawn in the picture. It looks too straight when the knee points at the camera.
  //  2. How much closer the hip gets to the ankle than on a straight leg (`full`). Hip to ankle
  //     stays close to vertical, so the camera direction hardly matters, but it is noisier.
  // On serves rendered from 12 directions the picture angle was off by 17 degrees on average and
  // the leg length by 8. On THETIS (one direction) the picture angle ranked players slightly
  // better (AUC 0.82 against 0.78). The average keeps most of both.
  function kneeAngle(hip, knee, ankle, full) {
    const leg = 2 * deg(Math.asin(clamp(dist(hip, ankle) / full, 0, 1)));
    return (leg + angle3(hip, knee, ankle)) / 2;
  }
  // linear ramp → 0..100
  function ramp(v, bad, good) {
    if (!Number.isFinite(v)) return 0;
    return Math.round(clamp((v - bad) / (good - bad), 0, 1) * 100);
  }

  /* ---------------------------------------------- left/right label repair */
  // MediaPipe often swaps the left/right labels of the arms or legs for a few frames,
  // especially in side-on views where one limb hides the other. We keep each limb's
  // identity by continuity: in every frame, if crossing the labels moves the limbs
  // less than keeping them, swap them back. Arms and legs are repaired separately.
  const ARM_PAIRS = [[11, 12], [13, 14], [15, 16], [17, 18], [19, 20], [21, 22]];
  const LEG_PAIRS = [[23, 24], [25, 26], [27, 28], [29, 30], [31, 32]];
  function fixSwaps(frames) {
    const out = frames.map((f) => (f.lm ? { ...f, lm: f.lm.slice(), ...(f.w ? { w: f.w.slice() } : {}) } : { ...f }));
    let swaps = 0;
    const flip = (f, pairs) => { for (const q of [f.lm, f.w]) if (q) for (const [a, b] of pairs) { const t = q[a]; q[a] = q[b]; q[b] = t; } };
    const dist3 = (p, q) => Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z);
    for (const pairs of [ARM_PAIRS, LEG_PAIRS]) {
      const probe = pairs.slice(1, 3); // elbows+wrists, or knees+ankles
      let prev = null;
      const state = [];                // true = this frame's raw labels were crossed
      for (const f of out) {
        if (!f.lm) continue;
        let crossed = false;
        if (prev) {
          let keep = 0, cross = 0;
          for (const [a, b] of probe) {
            keep += dist(f.lm[a], prev.lm[a]) + dist(f.lm[b], prev.lm[b]);
            cross += dist(f.lm[a], prev.lm[b]) + dist(f.lm[b], prev.lm[a]);
          }
          crossed = cross < keep * 0.6;
          // From behind or the net the two arms pass in front of each other in the picture, which
          // looks like a small swap in 2D. If the 3D points say nothing jumped, it wasn't one. A real
          // label swap makes the hands jump right across the body, so big jumps are always repaired.
          const trunk = dist(mid(f.lm[L.lSh], f.lm[L.rSh]), mid(f.lm[L.lHip], f.lm[L.rHip]));
          if (crossed && keep < 1.4 * trunk && f.w && prev.w) {
            let keep3 = 0, cross3 = 0;
            for (const [a, b] of probe) {
              keep3 += dist3(f.w[a], prev.w[a]) + dist3(f.w[b], prev.w[b]);
              cross3 += dist3(f.w[a], prev.w[b]) + dist3(f.w[b], prev.w[a]);
            }
            crossed = cross3 < keep3;
          }
          if (crossed) flip(f, pairs);
        }
        state.push([f, crossed]);
        prev = f;
      }
      // `crossed` compares each frame with the already-repaired previous frame, so it says
      // whether this frame's raw labels disagree with the track that started at frame 0.
      // Majority vote: MediaPipe's labels are right more often than wrong, so if most frames
      // had to be crossed, the very first frame was the wrong one. Cross everything back.
      const nCrossed = state.filter(([, c]) => c).length;
      if (nCrossed > state.length / 2) for (const [f] of state) flip(f, pairs);
      swaps += Math.min(nCrossed, state.length - nCrossed);
    }
    return { frames: out, swaps };
  }

  /* ------------------------------------------------------- preprocessing */
  // Fill missing frames by linear interpolation, then smooth (centered moving avg)
  function prepare(frames, win = 2) {
    const n = frames.length;
    const ok = frames.map((f) => !!(f.lm && f.lm.length >= 29));
    const okIdx = ok.map((o, i) => (o ? i : -1)).filter((i) => i >= 0);
    if (okIdx.length < 5) return null;
    const filled = frames.map((f, i) => {
      if (ok[i]) return f.lm;
      let a = okIdx.filter((j) => j < i).pop();
      let b = okIdx.find((j) => j > i);
      if (a === undefined) a = b;
      if (b === undefined) b = a;
      const k = a === b ? 0 : (i - a) / (b - a);
      return frames[a].lm.map((p, j) => {
        const q = frames[b].lm[j];
        return { x: lerp(p.x, q.x, k), y: lerp(p.y, q.y, k), v: Math.min(p.v ?? 1, q.v ?? 1) * 0.5 };
      });
    });
    const out = filled.map((lm, i) => {
      const lo = Math.max(0, i - win), hi = Math.min(n - 1, i + win);
      return lm.map((_, j) => {
        let sx = 0, sy = 0, sv = 0, c = 0;
        for (let k = lo; k <= hi; k++) { const p = filled[k][j]; sx += p.x; sy += p.y; sv += p.v ?? 1; c++; }
        return { x: sx / c, y: sy / c, v: sv / c };
      });
    });
    return out.map((lm, i) => ({ t: frames[i].t, lm }));
  }

  /* ------------------------------------------------------------ analysis */
  function argBy(lo, hi, fn, better) {
    let best = -1, bv = null;
    for (let i = Math.max(0, lo); i <= hi; i++) {
      const v = fn(i);
      if (!Number.isFinite(v)) continue;
      if (best < 0 || better(v, bv)) { best = i; bv = v; }
    }
    return best;
  }
  const argMin = (lo, hi, fn) => argBy(lo, hi, fn, (a, b) => a < b);
  const argMax = (lo, hi, fn) => argBy(lo, hi, fn, (a, b) => a > b);

  function sideMap(hand) {
    // right-hander: hits with right arm, tosses with left, left foot in front
    return hand === 'left'
      ? { hSh: L.lSh, hEl: L.lEl, hWr: L.lWr, tSh: L.rSh, tEl: L.rEl, tWr: L.rWr, fHip: L.rHip, fKn: L.rKn, fAn: L.rAn }
      : { hSh: L.rSh, hEl: L.rEl, hWr: L.rWr, tSh: L.lSh, tEl: L.lEl, tWr: L.lWr, fHip: L.lHip, fKn: L.lKn, fAn: L.lAn };
  }

  /* -------------------------------------------------------- camera angle */
  // Where did the phone stand? Two clues:
  //  1. The body. In the ready stance and toss a server stands side-on to the net, so the way
  //     the chest points in the picture tells us which side of the player the camera is on. We
  //     read it from the shoulder and hip lines in MediaPipe's 3D points, averaged over the
  //     toss. (The same line in 2D can't tell behind from the net side.)
  //  2. The swing. It travels toward the net, so it crosses the picture when filmed from the
  //     side and hardly moves left or right when filmed from behind or the net. This catches
  //     players who stand facing the net, as many beginners do, where the body alone misleads.
  //   az = 0: side fence, chest toward the camera     90: behind the player
  //       180: other side, back toward the camera    -90: from the net
  // bodyEndOn and endOn run from 0 (side-on) to 1 (straight from behind or the net). bodyEndOn
  // is about the shoulders at the trophy; endOn is about arms swinging toward the net, which
  // then point into the picture and hide how bent they are.
  const END_ON = 0.71;       // more than 45 degrees away from side-on
  const SWING_ACROSS = 0.36; // body heights the racket hand crosses the picture, trophy to finish
  const VIEW_LABEL = { side: 'Filmed from the side', behind: 'Filmed from behind', front: 'Filmed from the net side', end: 'Filmed from behind or the net side' };
  function cameraView(rawFrames, frames, lo, hi, hand, H, swingX) {
    let sx = 0, sz = 0, n = 0;
    for (let i = lo; i <= hi; i++) {
      const w = rawFrames[i] && rawFrames[i].w;
      if (!w || w.length < 25) continue;
      for (const [r, l] of [[L.rSh, L.lSh], [L.rHip, L.lHip]]) {
        const dx = w[l].x - w[r].x, dz = w[r].z - w[l].z, d = Math.hypot(dx, dz);
        if (!(d > 1e-6)) continue;
        sx += dx / d; sz += dz / d; n++;
      }
    }
    const crosses = swingX >= SWING_ACROSS;
    const swingEndOn = crosses ? 0 : Math.sqrt(1 - (swingX / 0.8) ** 2);
    let az = null, bodyEndOn, key;
    if (n >= 6 && Math.hypot(sx, sz) / n > 0.5) {
      const yaw = deg(Math.atan2(sz, sx));               // 0 = chest to the camera
      az = Math.round(hand === 'left' ? yaw : -yaw);     // a left-hander is the mirror image
      bodyEndOn = Math.abs(Math.sin(rad(az)));
      if (bodyEndOn > END_ON) key = az > 0 ? 'behind' : 'front';
      else if (crosses) key = 'side';
      else key = Math.abs(az) < 90 ? 'front' : 'behind'; // standing square to the net: we see the chest from the net side
    } else {
      // No usable 3D points: shoulders in line with the camera look narrow.
      const wide = median(frames.slice(lo, hi + 1).map((f) => Math.abs(f.lm[L.lSh].x - f.lm[L.rSh].x))) / H;
      bodyEndOn = Math.sqrt(1 - clamp(wide / 0.17, 0, 1) ** 2);
      key = crosses ? 'side' : 'end';
      if (crosses) bodyEndOn = Math.min(bodyEndOn, END_ON);
    }
    return { key, az, bodyEndOn, endOn: Math.max(bodyEndOn, swingEndOn), label: VIEW_LABEL[key] };
  }

  function analyze(rawFrames, opts = {}) {
    const repaired = fixSwaps(rawFrames);
    const frames = prepare(repaired.frames);
    if (!frames || frames.length < 20) {
      return { ok: false, reason: 'too-short', message: 'We need at least a second of video with the player in view.' };
    }
    const n = frames.length;
    const dt = (frames[n - 1].t - frames[0].t) / (n - 1);
    // Slow-motion clips stretch every phase. `slow` is how many times slower than real time
    // the clip plays (1 = real time); all time windows below are in real-time seconds.
    const slow = opts.timeScale || 1;
    const idx = (sec) => Math.max(1, Math.round((sec * slow) / dt));
    const P = (i, j) => frames[i].lm[j];

    // visibility check (MediaPipe visibility; demo data is 1)
    const keyJ = [L.lSh, L.rSh, L.lWr, L.rWr, L.lHip, L.rHip, L.lAn, L.rAn];
    const vis = median(frames.map((f) => median(keyJ.map((j) => f.lm[j].v ?? 1))));

    // Rough body scale over the whole clip (refined below, once we know where the serve is)
    const H0 = median(frames.map((f) => (mid(f.lm[L.lAn], f.lm[L.rAn]).y - f.lm[L.nose].y) * 1.07));
    if (!(H0 > 0.15)) return { ok: false, reason: 'no-body', message: 'The whole body needs to be in the picture, head to feet.' };

    // Wrist speed in body-heights per second (central difference). Frames where MediaPipe
    // is unsure of the wrist (low visibility, it jitters) count as zero.
    const speed = (j) => frames.map((_, i) => {
      const fa = frames[Math.max(0, i - 1)], fb = frames[Math.min(n - 1, i + 1)];
      const a = fa.lm[j], b = fb.lm[j];
      if (Math.min(a.v ?? 1, b.v ?? 1) < 0.5) return 0;
      return dist(a, b) / ((fb.t - fa.t) || dt) / H0;
    });
    const spR = speed(L.rWr), spL = speed(L.lWr);
    const peakR = argMax(0, n - 1, (i) => spR[i]), peakL = argMax(0, n - 1, (i) => spL[i]);

    // When does each hand first go (and stay) above the head?
    const upTime = (j, from = 0, run = 4) => {
      for (let i = Math.max(0, from); i + run - 1 < n; i++) {
        let ok = true;
        for (let k = i; k <= i + run - 1 && ok; k++) ok = P(k, j).y < P(k, L.nose).y - 0.02 * H0;
        if (ok) return i;
      }
      return -1;
    };

    // Handedness. In a serve the toss hand goes up first and the racket hand comes over the
    // top later, so the hand that rises above the head second is the hitting hand. If both
    // rise at about the same time, the racket arm is the faster one.
    // The racket hand is often above the head for only a handful of frames, and motion blur at
    // contact can hide it, so two frames in a row are enough here. If only one hand is seen
    // above the head we can't tell whether it was the toss or the hit (the slow toss arm is the
    // one most likely to be seen), so the faster wrist decides.
    let hand = opts.hand;
    const upR = upTime(L.rWr, 0, 2), upL = upTime(L.lWr, 0, 2);
    if (!hand || hand === 'auto') {
      if (upR >= 0 && upL >= 0 && Math.abs(upR - upL) > idx(0.12)) hand = upR > upL ? 'right' : 'left';
      else hand = spR[peakR] >= spL[peakL] ? 'right' : 'left';
    }
    const S = sideMap(hand);

    // Contact = the racket hand at its highest after it comes over the head. If the hand
    // leaves the top of the picture, MediaPipe pins it to the edge for a few frames; we
    // take the middle of that flat stretch.
    const upT = upTime(S.tWr), upH = upTime(S.hWr, upT >= 0 ? upT + 1 : 0);
    let contact;
    if (upH >= 0) {
      // The swing ends when the racket hand falls well below the shoulder after contact.
      let down = -1;
      for (let i = upH + 1; i + 1 < n && down < 0; i++) {
        const below = (k) => P(k, S.hWr).y > P(k, S.hSh).y + 0.12 * H0;
        if (below(i) && below(i + 1)) down = i;
      }
      // Search the whole stretch from when the hand went up until it comes down. (Starting the
      // search 0.5 s before the hand comes down could cut off the real contact on slower swings.)
      const lo = upH;
      const hi = down > 0 ? down : Math.min(n - 1, upH + idx(0.9));
      const top = argMin(lo, hi, (i) => P(i, S.hWr).y);
      const yTop = P(top, S.hWr).y;
      let a = top, b = top;
      while (a > lo && P(a - 1, S.hWr).y <= yTop + 0.01 * H0) a--;
      while (b < hi && P(b + 1, S.hWr).y <= yTop + 0.01 * H0) b++;
      contact = Math.round((a + b) / 2);
    } else {
      const sp = hand === 'left' ? spL : spR, pk = hand === 'left' ? peakL : peakR;
      contact = argMin(pk - idx(0.25), Math.min(n - 1, pk + idx(0.12)), (i) => P(i, S.hWr).y);
      if (contact < 0) contact = pk;
      void sp;
    }
    // The serve lives around contact. Anything else in the clip (walking in, bouncing the
    // ball, walking off) is ignored.
    const w0 = Math.max(0, contact - idx(3.0));

    // Slow motion? In real time the racket hand reaches contact about 0.35-0.9 s after the toss
    // hand goes above the head. If this clip takes much longer, it is slowed down: analyse it
    // again with every time window stretched to match.
    // Use the toss that belongs to this serve: the last stretch of the toss hand above the
    // head before contact (an earlier raised hand, like a practice swing, doesn't count).
    const aboveHead = (i) => P(i, S.tWr).y < P(i, L.nose).y - 0.02 * H0;
    let lastUp = -1;
    for (let i = contact; i >= 0 && lastUp < 0; i--) if (aboveHead(i)) lastUp = i;
    let tossUp = lastUp;
    for (let i = lastUp, gap = 0; i >= 0 && gap <= 3; i--) { if (aboveHead(i)) { tossUp = i; gap = 0; } else gap++; }
    if (!opts.timeScale && tossUp >= 0 && contact > tossUp) {
      const ratio = ((contact - tossUp) * dt) / 0.75;
      if (ratio > 1.8) {
        const again = analyze(rawFrames, { ...opts, timeScale: Math.min(10, ratio) });
        if (again.ok) return again;
      }
    }

    // body scale H ≈ standing height (nose→ankles × 1.07) from the stance before the serve
    const stanceLo = Math.max(w0, contact - idx(2.4)), stanceHi = Math.max(stanceLo + 2, contact - idx(0.9));
    const stance = frames.slice(stanceLo, Math.min(n, stanceHi + 1));
    const early = stance.length >= 3 ? stance : frames.slice(0, Math.max(5, Math.round(n * 0.25)));
    const H = median(early.map((f) => (mid(f.lm[L.lAn], f.lm[L.rAn]).y - f.lm[L.nose].y) * 1.07));
    if (!(H > 0.15)) return { ok: false, reason: 'no-body', message: 'The whole body needs to be in the picture, head to feet.' };
    const hipY = (i) => mid(P(i, L.lHip), P(i, L.rHip)).y;
    const groundY = median(early.map((f) => Math.max(f.lm[L.lAn].y, f.lm[L.rAn].y)));

    // Trophy = deepest knee bend before contact (the biomechanics definition: max knee flexion,
    // racket arm loaded). If the player barely bends, fall back to the highest point of the toss arm.
    const standEarly = median(early.map((f) => mid(f.lm[L.lHip], f.lm[L.rHip]).y));
    let trophy = argMax(contact - idx(1.0), contact - idx(0.1), hipY);
    if (trophy < 0 || (hipY(trophy) - standEarly) / H < 0.025) trophy = argMin(contact - idx(1.3), contact - idx(0.08), (i) => P(i, S.tWr).y);
    if (trophy < 0 || contact - trophy < 3) {
      return { ok: false, reason: 'no-serve', message: "We couldn't find a full serve motion. Make sure the toss and the hit are both in the clip." };
    }
    // Is this actually a serve? Without this, standing still, waving, stretching or a forehand
    // would still get a score and tips. A serve needs all of:
    //  - the toss hand lifted to at least the middle of the chest before contact (beginners
    //    often release a low toss around chest height; on THETIS a shoulder-height rule turned
    //    away 46 real beginner serves, and the speed and racket-hand rules still reject
    //    non-serves),
    //  - the racket hand above the head before or around contact,
    //  - a fast racket hand (a real swing, not a slow reach),
    //  - the racket hand coming back down after contact (unless the clip ends first).
    const NOT_SERVE = { ok: false, reason: 'no-serve', message: "We couldn't find a serve in this clip. Film one full serve, from the toss to the follow-through, with the whole body in the picture." };
    const near = (lo, hi, fn) => { for (let i = Math.max(0, lo); i <= Math.min(n - 1, hi); i++) if (fn(i)) return true; return false; };
    const sc = {};
    sc.tossUp = near(contact - idx(1.5), contact, (i) => P(i, S.tWr).y < P(i, S.tSh).y + 0.5 * (hipY(i) - P(i, S.tSh).y));
    // Motion blur often hides the racket hand at contact. When the model never saw it there,
    // we can't check its height, so we don't hold that against the clip (reach is skipped below).
    const seenWr = (i) => { const f = rawFrames[i]; return !!(f && f.lm && f.lm[S.hWr] && (f.lm[S.hWr].v ?? 1) >= 0.5); };
    let seenN = 0, allN = 0;
    for (let i = Math.max(0, contact - idx(0.1)); i <= Math.min(n - 1, contact + idx(0.1)); i++) { allN++; if (seenWr(i)) seenN++; }
    const contactHidden = seenN < allN * 0.5;
    sc.hitUp = upH >= 0 || upTime(S.hWr, 0, 2) >= 0 || contactHidden || near(contact - idx(0.15), contact + idx(0.15), (i) => P(i, S.hWr).y < P(i, L.nose).y - 0.02 * H);
    // (Speed here ignores visibility: in dim light MediaPipe is unsure of the wrist, but the
    // smoothed path still shows whether the hand moved fast.)
    let peak = 0;
    for (let i = Math.max(1, contact - idx(0.5)); i <= Math.min(n - 2, contact + idx(0.5)); i++) {
      peak = Math.max(peak, dist(P(i - 1, S.hWr), P(i + 1, S.hWr)) / ((frames[i + 1].t - frames[i - 1].t) || 2 * dt) / H);
    }
    sc.speed = peak * slow;
    const after = (frames[n - 1].t - frames[contact].t) / slow;
    sc.comesDown = after < 0.5 || near(contact + 1, contact + idx(1.2), (i) => P(i, S.hWr).y > P(contact, S.hWr).y + 0.1 * H);
    if (!sc.tossUp || !sc.hitUp || sc.speed < 1.8 || !sc.comesDown) {
      // A hand picked by the user that doesn't fit: say so rather than "no serve".
      if (opts.hand === 'left' || opts.hand === 'right') {
        const auto = analyze(rawFrames, { ...opts, hand: 'auto' });
        if (auto.ok && auto.hand !== opts.hand) {
          return { ok: false, reason: 'wrong-hand', suggestHand: auto.hand, gate: sc,
            message: `This looks like a ${auto.hand}-handed serve. Switch the hand setting to Auto or ${auto.hand === 'left' ? 'Left' : 'Right'} to see the results.` };
        }
      }
      return { ...NOT_SERVE, gate: sc };
    }
    const toss = argMax(Math.max(w0, trophy - idx(1.4)), trophy, (i) => P(i, S.tWr).y);           // arm lowest before lifting
    const drop = argMax(trophy + 1, contact - 1, (i) => P(i, S.hWr).y - P(i, S.hSh).y); // racket hand lowest behind
    const finish = argMax(contact + 1, Math.min(n - 1, contact + idx(1.0)), (i) => P(i, S.hWr).y);
    const lowHip = argMax(trophy - idx(0.3), Math.min(contact - 1, trophy + idx(0.3)), hipY);
    const standHip = median(frames.slice(Math.max(w0, toss - idx(0.6)), Math.max(w0, toss) + 1).map((_, k) => hipY(Math.max(w0, toss - idx(0.6)) + k)));

    const phases = [
      { key: 'ready', label: 'Ready', i: Math.max(w0, toss - idx(0.5)) },
      { key: 'toss', label: 'Toss', i: Math.max(0, toss) },
      { key: 'trophy', label: 'Trophy', i: trophy },
      { key: 'drop', label: 'Drop', i: drop > 0 ? drop : Math.round((trophy + contact) / 2) },
      { key: 'contact', label: 'Contact', i: contact },
      { key: 'finish', label: 'Finish', i: finish > 0 ? finish : Math.min(n - 1, contact + idx(0.4)) },
    ].map((p) => ({ ...p, t: frames[p.i].t }));

    // ---- measurements
    const m = {};
    m.hipDrop = (hipY(lowHip) - standHip) / H;
    // A straight leg is taken as (nearly) the longest hip-to-ankle distance during the serve.
    m.legFull = quantile(frames.slice(w0, contact + 1).map((f) => dist(f.lm[S.fHip], f.lm[S.fAn])), 0.9);
    m.kneeAngle = kneeAngle(P(lowHip, S.fHip), P(lowHip, S.fKn), P(lowHip, S.fAn), m.legFull);
    // The toss arm is judged at its highest point (the release), which can come a moment
    // before the deepest knee bend.
    const tossTop = argMin(Math.max(0, toss), Math.max(Math.max(0, toss), contact - 1), (i) => P(i, S.tWr).y);
    // Measure the toss arm at the trophy pose, as coaches do: a toss arm that has already
    // dropped by then is a real beginner habit. Only if the hand is still rising at the trophy
    // frame (the knee bend came early) do we measure at the top of the toss instead.
    const stillRising = tossTop > trophy && P(trophy, S.tWr).y > P(trophy, S.tSh).y;
    const tt = stillRising ? tossTop : trophy;
    m.tossElbow = angle3(P(tt, S.tSh), P(tt, S.tEl), P(tt, S.tWr));
    m.tossLean = fromVertical(P(tt, S.tSh), P(tt, S.tWr));
    m.trophyElbowHeight = (P(trophy, S.hSh).y - P(trophy, S.hEl).y) / H;   // + = elbow above shoulder
    m.trophyElbowAngle = angle3(P(trophy, S.hSh), P(trophy, S.hEl), P(trophy, S.hWr));
    const tsh = P(trophy, S.tSh), hsh = P(trophy, S.hSh);
    // Shoulder tilt = height difference over the real shoulder width. Using the width seen in
    // the trophy frame would exaggerate it when the shoulders point at the camera, so use the
    // widest they get during the serve, kept within normal body proportions.
    const shW = clamp(quantile(frames.slice(w0, Math.min(n, contact + idx(0.6))).map((f) => dist(f.lm[L.lSh], f.lm[L.rSh])), 0.95) / H, 0.16, 0.24) * H;
    m.shoulderTilt = deg(Math.asin(clamp((hsh.y - tsh.y) / Math.max(shW, dist(tsh, hsh)), -1, 1))); // + = toss shoulder higher
    m.reach = (groundY - P(contact, S.hWr).y) / H;                           // wrist height in body heights
    m.contactElbow = angle3(P(contact, S.hSh), P(contact, S.hEl), P(contact, S.hWr));
    // Estimated ball-contact height: wrist + ~0.29 H of racket along the forearm line
    // (a 27" racket meets the ball ~50 cm from the hand ≈ 0.29 × a 1.7 m player).
    {
      // A forearm pointing toward or away from the camera looks short; its real length
      // (~0.146 H) keeps the racket from being drawn straight up in that case.
      const e = P(contact, S.hEl), w = P(contact, S.hWr), d = Math.max(dist(e, w), SEG.fore * H);
      m.impactHeight = (groundY - (w.y + ((w.y - e.y) / d) * 0.29 * H)) / H;
    }
    // Hips at their highest around contact (players often leave the ground just after it)
    const upHip = argMin(Math.max(0, contact - idx(0.1)), Math.min(n - 1, contact + idx(0.15)), hipY);
    m.legDrive = (hipY(lowHip) - hipY(upHip >= 0 ? upHip : contact)) / H;
    const fin = phases[5].i;
    m.finishDrop = (P(fin, S.hWr).y - hipY(fin)) / H;                        // + = racket hand below hips
    m.trophyToContact = frames[contact].t - frames[trophy].t;
    m.tossToContact = frames[contact].t - frames[Math.max(0, toss)].t;
    const facing = tsh.x > hsh.x ? 1 : -1;                                   // +1: hitting toward image right

    // ---- camera angle, read while the player is still side-on to the net
    const swingXs = frames.slice(trophy, phases[5].i + 1).map((f) => f.lm[S.hWr].x);
    m.swingX = (Math.max(...swingXs) - Math.min(...swingXs)) / H;
    const view = cameraView(rawFrames, frames, phases[0].i, Math.max(phases[0].i + 5, trophy - idx(0.1)), hand, H, m.swingX);
    m.endOn = view.endOn;

    // ---- checks (scores 0..100)
    const pct = (v) => Math.round(v * 100);
    const checks = [
      {
        key: 'knees', name: 'Knee bend', phase: 'trophy',
        // Front knee flexion at trophy: all studies pooled 64.5 ± 9.7° (Jacquier-Bret & Gorce 2024),
        // about 115° inside. Trained 9-10 year olds bend 55-61° (Fadier 2022, Touzard 2023), about
        // 119-125° inside, so the 125° "great" end is right for kids too. The 165° end is the 15°
        // of flexion Kovacs & Ellenbecker (2011) give as the minimum for useful leg drive.
        // When the knee points at the camera its 2D angle looks straight even in a deep bend,
        // so a big hip drop alone can earn most of the score.
        score: Math.round(Math.max(0.5 * ramp(m.hipDrop, 0.02, 0.07) + 0.5 * ramp(-m.kneeAngle, -165, -125), 0.9 * ramp(m.hipDrop, 0.03, 0.10))),
        detail: `Front knee ${Math.round(m.kneeAngle)}° · hips dropped ${pct(Math.max(0, m.hipDrop))}% of your height`,
        pro: 'Pros: about 115°. Trained 9 to 10 year olds: about 120° to 125° (180° is a straight leg)',
        tip: "Bend your knees as you toss, like you're getting ready to jump up and touch a basketball hoop.",
        drill: 'Trophy freeze: no ball. Get into your trophy pose with bent knees and hold it for 2 seconds. Then push up and swing. Do 5.',
      },
      {
        key: 'toss', name: 'Toss arm', phase: 'trophy',
        // No study we found gives an average for these two angles; this is standard coaching advice.
        // What is supported: letting the toss arm drop early goes with arm lag and shoulder load
        // (Kovacs & Ellenbecker 2011) and with more serves in the net (PMC12294548, 10 players).
        score: Math.round(0.5 * ramp(m.tossElbow, 125, 160) + 0.5 * ramp(-m.tossLean, -55, -20)),
        detail: `Arm ${Math.round(m.tossElbow)}° straight · ${Math.round(m.tossLean)}° from vertical`,
        pro: 'Coaches look for a nearly straight arm (160°+) pointing up at the ball',
        tip: view.endOn > END_ON || m.tossElbow >= 155
          ? 'Point your tossing arm straight up at the ball and keep it there until you swing, like a flagpole.'
          : 'Lift the ball with a straight arm, like an elevator going straight up. Let go when your hand reaches your eyes.',
        drill: 'Toss target: lay your racket flat on the court, just in front of your front foot. Toss 10 balls and let them drop. How many land on it or right next to it?',
      },
      {
        key: 'trophy', name: 'Trophy pose', phase: 'trophy',
        // Trunk side lean at trophy 25.0 ± 7.1° pooled; trained kids 29-30°, non-experts about 10°
        // (Jacquier-Bret & Gorce 2024). We use the shoulder line as a stand-in for it.
        // Elbow: the upper arm sits in line with the TILTED shoulders or a little under them (shoulder
        // elevation about 57-88° in the studies), not level with the shoulder joint. With a 25° tilt
        // that puts the elbow 0.08-0.13 body heights below the shoulder, so asking for a level elbow
        // marked good poses down. A hanging arm is about -0.18.
        // The elbow's bend is not scored: the racket arm is often still on its way up at the deepest
        // knee bend, and on THETIS that part marked experts below beginners (AUC 0.28).
        score: Math.round(0.5 * ramp(m.trophyElbowHeight, -0.18, -0.11) + 0.5 * ramp(m.shoulderTilt, 5, 22)),
        detail: `Elbow ${m.trophyElbowHeight >= -0.12 ? 'up' : 'hanging low'} · shoulders tilted ${Math.round(m.shoulderTilt)}°`,
        pro: 'Pros and trained kids: body tilted about 25° to 30°, elbow in line with the shoulders',
        tip: 'Tip your shoulders so the tossing side is higher. Keep your hitting elbow in line with them, so your shoulders and elbow make one long ramp.',
        drill: 'Ramp check: do 10 slow shadow serves and stop at the trophy pose each time. Ask a friend: do my shoulders and elbow make one straight ramp?',
      },
      {
        key: 'reach', name: 'Reach at contact', phase: 'contact',
        // Elbow flexion at impact: 30.1 ± 15.9° pooled, about 150° inside. Elite 10 year olds bend it
        // more: 42-44° in three studies, about 137° inside, so "great" ends at 140°, not 150°.
        // Ball contact height: elite 12-13 year olds 1.47-1.54 × height (Connolly 2019), same as adults.
        // The estimate assumes an adult-size racket for the player's height; kids' rackets are
        // relatively longer, so a child reads a little low. The 1.45 end leaves room for that.
        score: Math.round(0.5 * ramp(m.impactHeight, 1.22, 1.45) + 0.5 * ramp(m.contactElbow, 110, 140)),
        detail: `Ball met at about ${m.impactHeight.toFixed(2)}× your height · arm ${Math.round(m.contactElbow)}°`,
        pro: 'Pros: about 1.5× their height, arm about 150°. Elite 10 year olds: arm about 137°',
        tip: 'Hit the ball at the highest point you can reach, with a long arm. It does not have to be locked straight. Think: high-five the sky.',
        drill: 'Fence reach: slowly reach up and touch the highest spot on the fence with your racket. Then step well back and do 10 shadow serves that reach that high.',
      },
      {
        key: 'legs', name: 'Leg drive', phase: 'contact',
        // No study we found reports this number for kids. Advanced 18 year olds have their center of mass
        // about 7% of height up at contact (Applied Sciences 2026, 16(22) 11199), on top of coming
        // out of the bend. Leg drive develops late, after puberty (Whiteside 2013), so the target
        // is a soft one and this check comes late in the coaching order.
        score: ramp(m.legDrive, 0.03, 0.11),
        detail: `Hips rose ${pct(Math.max(0, m.legDrive))}% of your height from the bend to the hit`,
        pro: 'Pros: push up so hard both feet leave the court',
        tip: 'Push the ground away and go up to meet the ball. If your feet leave the court, land softly on your front foot.',
        drill: 'Push and reach: from the trophy pose, push up, reach high with your hitting hand and land softly with bent knees. Do 5, rest, then 5 more.',
      },
      {
        key: 'finish', name: 'Follow-through', phase: 'finish',
        // Coaching convention, with no published average. It did not separate beginners from experts
        // on THETIS either, so it counts half in the overall score (WEIGHT below).
        score: ramp(m.finishDrop, -0.32, 0.02),
        detail: m.finishDrop >= 0 ? 'Racket hand finished below your hips' : `Racket hand stopped ${pct(-m.finishDrop)}% of your height above your hips`,
        pro: 'Coaches look for a smooth swing that slows down low, across the body',
        tip: "Don't stop the racket after you hit. Let it swing out toward the net first, then down across your body until it slows down by itself.",
        drill: 'Swing to the pocket: 10 easy shadow serves. Swing up and out first, then let the racket float down to your opposite pocket.',
      },
    ].map((c) => ({ ...c, status: c.score >= 80 ? 'great' : c.score >= 55 ? 'good' : 'focus' }));

    // ---- benchmark gauges: the measurements behind each score, on the same beginner → pro
    // scale the score uses (the ramp ends). `pro` is the published pro average where the
    // research gives one (Jacquier-Bret & Gorce 2024); otherwise the "great" end is the target.
    // `lowerIsBetter` gauges (a straighter knee is worse) run right to left.
    const G = (label, value, bad, good, unit, extra = {}) => ({ label, value: +(+value).toFixed(unit === '×' ? 2 : 1), bad, good, unit, pro: null, ...extra });
    const GAUGES = {
      knees: [G('Front knee angle', m.kneeAngle, 165, 125, '°', { pro: 115, lowerIsBetter: true }), G('Hip drop', 100 * m.hipDrop, 2, 7, '%')],
      toss: [G('Toss arm straightness', m.tossElbow, 125, 160, '°', { sideOnly: true }), G('Toss arm from vertical', m.tossLean, 55, 20, '°', { lowerIsBetter: true })],
      trophy: [G('Shoulder tilt', m.shoulderTilt, 5, 22, '°', { pro: 25 }), G('Elbow height vs shoulder', 100 * m.trophyElbowHeight, -18, -11, '%', { signed: true, sideOnly: true })],
      reach: [G('Contact height', m.impactHeight, 1.22, 1.45, '×', { pro: 1.5 }), G('Arm at contact', m.contactElbow, 110, 140, '°', { pro: 150, sideOnly: true })],
      legs: [G('Hip rise', 100 * m.legDrive, 3, 11, '%')],
      finish: [G('Hand below hips', 100 * m.finishDrop, -32, 2, '%')],
    };
    for (const c of checks) c.gauges = GAUGES[c.key] || [];

    // ---- what can this clip really show? A check is only scored on what the camera could see;
    // the rest is skipped and says why, so nobody gets a tip that is really about the camera.
    const skip = (key, why, reason) => {
      const c = checks.find((x) => x.key === key);
      if (!c || c.score == null) return;
      c.status = 'unknown'; c.measured = c.score; c.score = null; c.detail = why; c.skipped = reason; c.gauges = [];
    };
    // Re-score a check from the gauges that are still readable (each gauge carries its cutoffs).
    const rescore = (key, keep, detail, partial = true) => {
      const c = checks.find((x) => x.key === key);
      if (!c || c.score == null) return;
      c.gauges = c.gauges.filter(keep);
      const parts = c.gauges.map((g) => (g.lowerIsBetter ? ramp(-g.value, -g.bad, -g.good) : ramp(g.value, g.bad, g.good)));
      c.score = Math.round(parts.reduce((t, v) => t + v, 0) / parts.length);
      c.status = c.score >= 80 ? 'great' : c.score >= 55 ? 'good' : 'focus';
      c.detail = detail; c.partial = partial;
    };

    // Legs. Phone clips often cut off the feet. A knee or ankle the model can't see gets
    // guessed, and the guess is usually a straight leg, so the knee and leg checks would blame
    // the player for the camera. From behind or the net, one leg also hides the other for a
    // while; that is fine as long as the front leg can be seen, or at least the hips drop.
    const t0 = phases[0].t, t1 = phases[5].t;
    let legSeen = 0, frontSeen = 0, legAll = 0;
    for (const f of rawFrames) {
      if (f.t < t0 || f.t > t1) continue;
      legAll++;
      const seen = (j) => !!(f.lm && f.lm[j] && (f.lm[j].v ?? 1) >= 0.5 && f.lm[j].y <= 0.98);
      if (seen(S.fKn) && seen(S.fAn)) frontSeen++;
      if ((seen(L.lKn) && seen(L.lAn)) || (seen(L.rKn) && seen(L.rAn))) legSeen++;
    }
    m.legsInFrame = legAll ? legSeen / legAll : 1;
    const legsHidden = m.legsInFrame < 0.6;
    if (legsHidden) for (const k of ['knees', 'legs']) skip(k, 'Your feet were out of the picture, so this one was skipped', 'feet');
    // How far the hips drop is good evidence of the knee bend by itself, so this still counts in full.
    const kneeHidden = !legsHidden && legAll > 0 && frontSeen / legAll < 0.6;
    if (kneeHidden) rescore('knees', (g) => !/knee/i.test(g.label), `Hips dropped ${pct(Math.max(0, m.hipDrop))}% of your height · front knee hidden from this angle`, false);
    // If the whole player is missing around contact, the top of the jump is missing too.
    let gone = 0, around = 0;
    for (let i = Math.max(0, contact - idx(0.1)); i <= Math.min(n - 1, contact + idx(0.1)); i++) { around++; if (!(rawFrames[i] && rawFrames[i].lm)) gone++; }
    if (gone > around / 2) skip('legs', "We lost sight of you at contact, so this one was skipped", 'blur');
    if (contactHidden) skip('reach', 'Your racket hand was a blur at contact, so this one was skipped', 'blur');

    // Follow-through. From behind, the body hides the racket hand as it swings across the front.
    const finV = [];
    for (let i = Math.round((contact + fin) / 2); i <= fin; i++) { const f = rawFrames[i]; finV.push(f && f.lm && f.lm[S.hWr] ? f.lm[S.hWr].v ?? 1 : 0); }
    m.finishSeen = finV.length ? median(finV) : 1;
    if (view.endOn > END_ON && m.finishSeen < 0.55) skip('finish', "Your body hid your racket hand from this angle, so this one was skipped", 'angle');

    // Camera angle. Heights (how far the hips drop and rise, how high the ball is met) read the
    // same from every side. Whether an elbow is bent does not: from behind or the net, a bent
    // arm looks straight.
    if (view.endOn > END_ON) {
      const flat = (g) => !g.sideOnly;
      rescore('toss', flat, `Arm ${Math.round(m.tossLean)}° from vertical`);
      rescore('reach', flat, `Ball met at about ${m.impactHeight.toFixed(2)}× your height`);
      // Shoulder tilt alone isn't enough to judge the trophy pose: on THETIS, filmed from the
      // net side, it ranked beginners above experts.
      skip('trophy', "This one can't be judged from this angle, so it was skipped", 'angle');
    }
    const scored = checks.filter((c) => c.score != null);

    // Trophy and follow-through don't separate beginners from experts on THETIS clearly (AUC 0.60 and 0.43,
    // docs/coaching-evidence.md), so they count half until side-on clips show they work.
    const WEIGHT = { trophy: 0.5, finish: 0.5 };
    // A partly visible check counts for half of its usual weight: the part that is left (say, how upright the
    // toss arm is) is often the easy part, and at full weight a clip from behind would flatter the player.
    const w = (c) => (WEIGHT[c.key] || 1) * (c.partial ? 0.5 : 1);
    // `evidence` = how much of the full score's weight the camera caught, 0 to 1. At half or less
    // there is no overall number: on THETIS such clips couldn't tell experts from beginners. The
    // checks we could see still show, and still give tips.
    const seenW = scored.reduce((s, c) => s + w(c), 0);
    const evidence = seenW / checks.reduce((s, c) => s + (WEIGHT[c.key] || 1), 0);
    const overall = evidence > 0.5 ? Math.round(scored.reduce((s, c) => s + w(c) * c.score, 0) / seenW) : null;
    const sorted = [...scored].sort((a, b) => a.score - b.score);
    // Coaching order: toss first, then the checks with the best evidence (knees, reach), then trophy,
    // which we can't measure as reliably yet. Leg drive and finish come last.
    const PRIORITY = ['toss', 'knees', 'reach', 'trophy', 'legs', 'finish'];
    const needWork = scored.filter((c) => c.status === 'focus').sort((a, b) => PRIORITY.indexOf(a.key) - PRIORITY.indexOf(b.key));
    const focusList = needWork.length ? needWork : sorted.filter((c) => c.status === 'good');
    const warnings = [];
    if (legsHidden) warnings.push('Your feet were cut off in this video, so knee bend and leg drive were skipped. Next time, step the camera back so the whole body fits, from feet to racket.');
    if (contactHidden) warnings.push("We couldn't see your racket hand at the moment you hit the ball, so reach was skipped. Brighter light or a faster shutter (slow-motion mode) helps.");
    if (vis < 0.6) warnings.push('Parts of the body were hard to see. Better light and the whole body in frame will make results more accurate.');
    const byAngle = checks.filter((c) => c.skipped === 'angle').map((c) => c.name.toLowerCase());
    if (byAngle.length) warnings.push(`This was ${view.label.charAt(0).toLowerCase()}${view.label.slice(1)}. That works for most checks, but ${byAngle.join(' and ')} can't be seen well from there. To get ${byAngle.length > 1 ? 'those' : 'that'} too, film one more serve from the side.`);
    if (dt * slow > 1 / 20) warnings.push('The video has a low frame rate, so fast moments like contact may be missed.');

    // ---- rhythm: time between the key moments, in real-time seconds (slow motion undone)
    const tAt = (k) => phases.find((p) => p.key === k).t;
    const tempo = {
      toss: +((tAt('trophy') - tAt('toss')) / slow).toFixed(2),     // toss → trophy (the load)
      swing: +((tAt('contact') - tAt('trophy')) / slow).toFixed(2),  // trophy → contact (the swing)
      finish: +((tAt('finish') - tAt('contact')) / slow).toFixed(2), // contact → finish
    };

    return {
      ok: true, hand, facing, tempo, view, evidence, kneeHidden, peakSpeed: +(Math.max(...(hand === 'left' ? spL : spR)) / slow).toFixed(2), slowMotion: slow > 1 ? +slow.toFixed(1) : 1, swaps: repaired.swaps, H, groundY, frames, phases, metrics: m, checks, overall,
      focus: focusList.slice(0, 2),
      strength: sorted.length && sorted[sorted.length - 1].score >= 55 ? sorted[sorted.length - 1] : null,
      warnings,
    };
  }

  /* ======================================================================
     Sample serves (demos + tests)
     A 2D body posed by keyframes based on published serve kinematics
     (Kovacs & Ellenbecker 8-stage model; Jacquier-Bret & Gorce 2024 meta-
     analysis: front knee ~115° at trophy, trunk lean ~25°, elbow ~150° and
     ball ~1.5× height at impact). Body segment lengths follow standard
     anthropometric ratios. Filmed from the side, net to the right, 4:3.
     Output uses the same 33-landmark format MediaPipe produces, plus the
     racket angle and ball position for drawing.
     ====================================================================== */
  const ASPECT = 4 / 3;
  const SEG = { thigh: 0.245, shin: 0.246, ankle: 0.039, trunk: 0.288, neck: 0.10, up: 0.186, fore: 0.146,
    shW: 0.095, hipW: 0.05, foot: 0.13, racket: 0.40, sweet: 0.29 };
  const G = 9.81 / 1.7; // gravity in body-heights / s² for a 1.7 m player

  //            t     px    drop  lift  trunk tilt   tU    tF    hU    hF    rk    ffx   bfx  bfLift
  const KF_ADV = [
    [0.00, -0.03, 0.00, 0.00,   0,   0,  165,  95,  178, 100,   80, 0.14, -0.16, 0.00], // start: ball on strings
    [0.35, -0.06, 0.01, 0.00,  -3,   2,  178, 175,  186, 188,  200, 0.14, -0.16, 0.00], // arms down together
    [0.80,  0.00, 0.05, 0.00, -10,  16,   35,  32,  248, 232,  245, 0.14, -0.10, 0.00], // release: toss arm rising
    [1.10,  0.05, 0.09, 0.00, -16,  22,    8,   4,  254, 342,  332, 0.14, -0.05, 0.02], // trophy
    [1.36,  0.08, 0.04, 0.01,  -6,  20,   60, 110,  332, 195,  176, 0.14, -0.04, 0.03], // racket low point
    [1.48,  0.13, 0.00, 0.10,  16, -30,  150, 125,  364, 380,  380, 0.15, -0.02, 0.05], // contact (airborne)
    [1.66,  0.20, 0.00, 0.05,  30, -22,  170, 150,  450, 470,  500, 0.19,  0.00, 0.08], // deceleration
    [1.98,  0.28, 0.06, 0.00,  36, -10,  172, 160,  498, 522,  528, 0.30,  0.04, 0.24], // finish: land on front foot
    [2.60,  0.29, 0.03, 0.00,  24,  -6,  176, 170,  504, 528,  534, 0.30,  0.06, 0.10],
  ];
  const KF_BEG = [
    [0.00, -0.03, 0.00, 0.00,   0,   0,  165,  95,  178, 100,   80, 0.14, -0.16, 0.00],
    [0.35, -0.05, 0.00, 0.00,  -1,   1,  176, 172,  184, 186,  196, 0.14, -0.16, 0.00],
    [0.70, -0.03, 0.01, 0.00,  -2,   4,   75,  40,  220, 250,  262, 0.14, -0.16, 0.00], // bent-arm toss
    [0.95, -0.02, 0.02, 0.00,  -3,   6,   30, -15,  212, 332,  300, 0.14, -0.16, 0.00], // low elbow, "waiter's tray"
    [1.10, -0.01, 0.01, 0.00,  -1,   4,   70, 100,  288, 262,  236, 0.14, -0.16, 0.00], // little racket drop
    [1.25,  0.01, 0.00, 0.00,   3,  -6,  125, 150,  336, 400,  410, 0.14, -0.15, 0.00], // contact: bent arm, low
    [1.42,  0.02, 0.00, 0.00,   8,  -6,  150, 160,  398, 440,  462, 0.14, -0.15, 0.00],
    [1.70,  0.03, 0.00, 0.00,   9,  -5,  165, 165,  418, 462,  472, 0.14, -0.15, 0.00], // stops in front of chest
    [2.20,  0.03, 0.00, 0.00,   6,  -3,  172, 170,  424, 468,  476, 0.14, -0.15, 0.00],
  ];
  function blendKF(a, b, k) { return a.map((row, i) => row.map((v, j) => lerp(v, b[i][j], k))); }

  const SAMPLES = {
    advanced: { label: 'Advanced junior', kf: KF_ADV, tContact: 1.48, apexAbove: 0.10 },
    intermediate: { label: 'Intermediate', kf: blendKF(KF_ADV, KF_BEG, 0.6), tContact: 1.48 * 0.4 + 1.25 * 0.6, apexAbove: 0.07 },
    beginner: { label: 'Beginner', kf: KF_BEG, tContact: 1.25, apexAbove: 0.04 },
  };

  function seeded(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
  function gauss(rnd) { return Math.sqrt(-2 * Math.log(rnd() + 1e-9)) * Math.cos(2 * Math.PI * rnd()); }

  // smooth piecewise interpolation (cubic Hermite with Catmull-Rom tangents)
  function sampleKF(kf, t) {
    let i = 0;
    while (i < kf.length - 2 && t > kf[i + 1][0]) i++;
    const p1 = kf[i], p2 = kf[i + 1], p0 = kf[Math.max(0, i - 1)], p3 = kf[Math.min(kf.length - 1, i + 2)];
    const k = clamp((t - p1[0]) / (p2[0] - p1[0]), 0, 1);
    const h00 = 2 * k ** 3 - 3 * k ** 2 + 1, h10 = k ** 3 - 2 * k ** 2 + k, h01 = -2 * k ** 3 + 3 * k ** 2, h11 = k ** 3 - k ** 2;
    const dt = p2[0] - p1[0];
    return p1.map((v, j) => {
      if (j === 0) return t;
      const m1 = ((p2[j] - p0[j]) / (p2[0] - p0[0] || 1)) * dt * 0.5;
      const m2 = ((p3[j] - p1[j]) / (p3[0] - p1[0] || 1)) * dt * 0.5;
      return h00 * v + h10 * m1 + h01 * p2[j] + h11 * m2;
    });
  }

  // Pose in body-height units: x toward the net, h = height above court
  function poseH(p) {
    const [, px, drop, lift, trunk, tilt, tU, tF, hU, hF, rk, ffx, bfx, bfLift] = p;
    const dirP = (b, len, a) => ({ x: b.x + len * Math.sin(rad(a)), h: b.h + len * Math.cos(rad(a)) });
    const fA = { x: ffx, h: SEG.ankle + lift };
    const bA = { x: bfx, h: SEG.ankle + lift + bfLift };
    const hipC = { x: px, h: SEG.ankle + (SEG.thigh + SEG.shin) * 0.985 - drop + lift };
    const hipF = { x: hipC.x + SEG.hipW, h: hipC.h }, hipB = { x: hipC.x - SEG.hipW, h: hipC.h };
    function knee(hip, ank) { // two-bone IK; knee bends toward the net
      const dx = ank.x - hip.x, dh = ank.h - hip.h, d = Math.min(Math.hypot(dx, dh), SEG.thigh + SEG.shin - 1e-4);
      const a = Math.acos(clamp((SEG.thigh ** 2 + d * d - SEG.shin ** 2) / (2 * SEG.thigh * d), -1, 1));
      const base = Math.atan2(dh, dx), ang = base + a;
      return { x: hip.x + SEG.thigh * Math.cos(ang), h: hip.h + SEG.thigh * Math.sin(ang) };
    }
    const fK = knee(hipF, fA), bK = knee(hipB, bA);
    const shC = dirP(hipC, SEG.trunk, trunk);
    const tr = rad(tilt);
    const shF = { x: shC.x + SEG.shW * Math.cos(tr), h: shC.h + SEG.shW * Math.sin(tr) };
    const shB = { x: shC.x - SEG.shW * Math.cos(tr), h: shC.h - SEG.shW * Math.sin(tr) };
    const tE = dirP(shF, SEG.up, tU), tW = dirP(tE, SEG.fore, tF);
    const hE = dirP(shB, SEG.up, hU), hW = dirP(hE, SEG.fore, hF);
    const nose = dirP(shC, SEG.neck, trunk * 0.6);
    const toe = (a, lifted) => ({ x: a.x + SEG.foot * (lifted ? 0.8 : 1), h: a.h - SEG.ankle + (lifted ? 0.03 : 0.012) });
    const heel = (a) => ({ x: a.x - 0.03, h: a.h - SEG.ankle + 0.012 });
    return { nose, shF, shB, tE, tW, hE, hW, hipF, hipB, fK, bK, fA, bA, fT: toe(fA, lift > 0.02), bT: toe(bA, bfLift + lift > 0.02), fH: heel(fA), bH: heel(bA), rk };
  }

  function makeSample(key, opts = {}) {
    const s = SAMPLES[key];
    const fps = opts.fps || 30, noise = opts.noise ?? 0.002, S = 0.52, ground = 0.94, X0 = ASPECT * 0.42;
    const rnd = seeded(opts.seed || 7);
    const kf = s.kf, dur = kf[kf.length - 1][0];
    const toF = (q) => ({ x: X0 + q.x * S, y: ground - q.h * S });
    const poses = [];
    for (let i = 0; i * (1 / fps) <= dur + 1e-9; i++) poses.push(poseH(sampleKF(kf, i / fps)));
    const n = poses.length;
    // racket sweet spot (body-height units)
    const sweet = (p) => ({ x: p.hW.x + SEG.sweet * Math.sin(rad(p.rk)), h: p.hW.h + SEG.sweet * Math.cos(rad(p.rk)) });
    // ball: a real toss under gravity that peaks above contact and meets the strings at contact
    const iC = Math.round(s.tContact * fps), C = sweet(poses[iC]);
    const hA = C.h + s.apexAbove, tA = s.tContact - Math.sqrt((2 * s.apexAbove) / G);
    const hBall = (t) => hA - 0.5 * G * (t - tA) ** 2;
    let iR = iC;
    for (let i = Math.round(tA * fps); i > 0; i--) { if (poses[i].tW.h + 0.03 >= hBall(i / fps)) { iR = i; break; } }
    const R = { x: poses[iR].tW.x, h: poses[iR].tW.h + 0.03 };
    const ballAt = (i) => {
      const t = i / fps;
      if (i <= iR) return { x: poses[i].tW.x + 0.01, h: poses[i].tW.h + 0.03 };
      if (i <= iC) { const k = (t - iR / fps) / (s.tContact - iR / fps); return { x: lerp(R.x, C.x, k), h: hBall(t) }; }
      const dtc = t - s.tContact; return { x: C.x + 9 * dtc, h: C.h - 2 * dtc - 0.5 * G * dtc * dtc };
    };
    const frames = poses.map((p, i) => {
      const pts = new Array(33).fill(null);
      const put = (j, q) => { const f = toF(q); pts[j] = { x: f.x, y: f.y, v: 1 }; };
      put(L.nose, p.nose); put(L.lSh, p.shF); put(L.rSh, p.shB); put(L.lEl, p.tE); put(L.rEl, p.hE); put(L.lWr, p.tW); put(L.rWr, p.hW);
      put(L.lHip, p.hipF); put(L.rHip, p.hipB); put(L.lKn, p.fK); put(L.rKn, p.bK); put(L.lAn, p.fA); put(L.rAn, p.bA);
      put(29, p.fH); put(30, p.bH); put(31, p.fT); put(32, p.bT);
      for (let j = 1; j <= 10; j++) put(j, { x: p.nose.x + (j % 2 ? -0.012 : 0.012), h: p.nose.h + (j < 9 ? 0.015 : -0.02) });
      [[17, 15], [19, 15], [21, 15], [18, 16], [20, 16], [22, 16]].forEach(([j, w]) => { pts[j] = { ...pts[w] }; });
      const ball = toF(ballAt(i));
      let rk = p.rk;
      if (opts.mirror) { pts.forEach((q) => { q.x = ASPECT - q.x; }); ball.x = ASPECT - ball.x; rk = -rk; }
      pts.forEach((q) => { q.x += gauss(rnd) * noise; q.y += gauss(rnd) * noise; });
      return { t: i / fps, lm: pts, racket: rk, ball };
    });
    return { kind: 'sample', key, label: s.label, aspect: ASPECT, frames, duration: dur, bodyScale: S, ground };
  }

  /* ======================================================================
     Telemetry: per-frame traces of the serve for the motion graph.
     Heights are above the court in body heights (1.0 = the player's standing
     height). Angles are inside angles in degrees (180 = straight). Covers just
     before the ready position to just after the finish.
     ====================================================================== */
  function telemetry(res) {
    if (!res || !res.ok) return null;
    const S = sideMap(res.hand), H = res.H, gy = res.groundY;
    const ph = Object.fromEntries(res.phases.map((p) => [p.key, p.t]));
    const t0 = ph.ready - 0.25, t1 = ph.finish + 0.35;
    const legs = res.checks.find((c) => c.key === 'knees');
    const legsOk = !(res.kneeHidden || (legs && legs.skipped === 'feet')); // front knee out of sight
    const armOk = !(res.view.endOn > END_ON); // a bent arm looks straight from behind or the net
    const out = { t: [], hand: [], toss: [], hip: [], knee: [], elbow: [], t0, t1 };
    for (const f of res.frames) {
      if (f.t < t0 || f.t > t1) continue;
      const lm = f.lm, h = (y) => +((gy - y) / H).toFixed(3);
      out.t.push(f.t);
      out.hand.push(h(lm[S.hWr].y));
      out.toss.push(h(lm[S.tWr].y));
      out.hip.push(h(mid(lm[L.lHip], lm[L.rHip]).y));
      out.knee.push(legsOk ? Math.round(kneeAngle(lm[S.fHip], lm[S.fKn], lm[S.fAn], res.metrics.legFull)) : null);
      out.elbow.push(armOk ? Math.round(angle3(lm[S.hSh], lm[S.hEl], lm[S.hWr])) : null);
    }
    return out;
  }

  const api = { L, analyze, telemetry, kneeAngle, END_ON, sideMap, prepare, makeSample, SAMPLES, angle3, fromVertical, mid, ASPECT, SEG };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FirstServe = api;
})(typeof window !== 'undefined' ? window : globalThis);
