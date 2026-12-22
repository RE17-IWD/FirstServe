/* ==========================================================================
   First Serve — drawing the analysis on top of the player's own video
   The canvas sits exactly over the <video>. Landmarks come from the engine in
   frame-height units (x already multiplied by width/height), so a point maps to
   the canvas with  px = ox + x * s,  py = oy + y * s  where s is the displayed
   video height and (ox, oy) is the top-left corner of the picture inside the
   element (letterboxing from object-fit: contain).
   ========================================================================== */
(function (root) {
  'use strict';

  const C = {
    bone: 'rgba(255,255,255,0.92)',
    shadow: 'rgba(8,16,28,0.55)',
    hit: '#d9f24a',     // racket arm: tennis-ball yellow
    toss: '#5fd4ff',    // toss arm: sky blue
    leg: '#ff9f5a',     // front leg: warm orange
    good: '#3ddc97', ok: '#ffc24b', bad: '#ff6b5e',
  };

  const BODY = [[11, 12], [11, 23], [12, 24], [23, 24]];
  const LIMBS = {
    lArm: [[11, 13], [13, 15]], rArm: [[12, 14], [14, 16]],
    lLeg: [[23, 25], [25, 27], [27, 31]], rLeg: [[24, 26], [26, 28], [28, 32]],
  };

  const lerp = (a, b, k) => a + (b - a) * k;

  // Landmarks at any time t, linearly interpolated between analysed frames.
  function poseAt(frames, t) {
    if (!frames || !frames.length) return null;
    if (t <= frames[0].t) return frames[0].lm;
    const n = frames.length;
    if (t >= frames[n - 1].t) return frames[n - 1].lm;
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (frames[m].t <= t) lo = m; else hi = m; }
    const a = frames[lo], b = frames[hi], k = (t - a.t) / ((b.t - a.t) || 1);
    return a.lm.map((p, j) => ({ x: lerp(p.x, b.lm[j].x, k), y: lerp(p.y, b.lm[j].y, k), v: lerp(p.v ?? 1, b.lm[j].v ?? 1, k) }));
  }

  // Where the picture actually sits inside a box of size (bw, bh) with object-fit: contain.
  function fitRect(vw, vh, bw, bh) {
    const s = Math.min(bw / vw, bh / vh);
    const w = vw * s, h = vh * s;
    return { ox: (bw - w) / 2, oy: (bh - h) / 2, w, h, s: h }; // s = displayed height (frame-height units → px)
  }

  function angleAt(a, b, c) {
    const v1x = a.x - b.x, v1y = a.y - b.y, v2x = c.x - b.x, v2y = c.y - b.y;
    const d = Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y) || 1e-9;
    return (Math.acos(Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / d))) * 180) / Math.PI;
  }

  // Same knee angle the score uses (engine.js kneeAngle), so the picture and the results agree.
  const engine = () => (typeof module !== 'undefined' && module.exports ? require('./engine.js') : root.FirstServe);
  const kneeAt = (lm, sj, res) => (res.metrics && res.metrics.legFull ? engine().kneeAngle(lm[sj.fHip], lm[sj.fKn], lm[sj.fAn], res.metrics.legFull) : undefined);
  const endOn = (res) => !!(res.view && res.view.endOn > engine().END_ON);

  function sideJoints(hand) {
    return hand === 'left'
      ? { hit: 'lArm', toss: 'rArm', front: 'rLeg', hSh: 11, hEl: 13, hWr: 15, fHip: 24, fKn: 26, fAn: 28 }
      : { hit: 'rArm', toss: 'lArm', front: 'lLeg', hSh: 12, hEl: 14, hWr: 16, fHip: 23, fKn: 25, fAn: 27 };
  }

  /**
   * Draw one overlay frame.
   * ctx      2D context of a canvas sized in CSS px × devicePixelRatio (ctx already scaled)
   * box      { w, h } canvas size in CSS px
   * video    { w, h } intrinsic video size
   * res      engine result (ok: true)
   * t        current video time (s)
   * opt      { skeleton, angles, path, keep: don't clear the canvas first }
   */
  function draw(ctx, box, video, res, t, opt = {}) {
    if (!opt.keep) ctx.clearRect(0, 0, box.w, box.h);
    if (!res || !res.ok) return;
    const R = fitRect(video.w, video.h, box.w, box.h);
    const X = (p) => R.ox + p.x * R.s, Y = (p) => R.oy + p.y * R.s;
    const lm = poseAt(res.frames, t);
    if (!lm) return;
    const sj = sideJoints(res.hand);
    const unit = Math.max(1.5, R.h / 260);     // line width scales with picture size

    // Fade the overlay outside the serve so walking in/out doesn't get a skeleton
    const ph = Object.fromEntries(res.phases.map((p) => [p.key, p.t]));
    const t0 = ph.ready - 0.6, t1 = ph.finish + 0.8;
    const alpha = t < t0 ? Math.max(0, 1 - (t0 - t) / 0.5) : t > t1 ? Math.max(0, 1 - (t - t1) / 0.5) : 1;
    if (alpha <= 0) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';

    // ---- racket-hand path (last 0.6 s), fading tail
    if (opt.path !== false) {
      const pts = [];
      for (let k = 0; k <= 24; k++) {
        const tt = t - 0.6 + (0.6 * k) / 24;
        if (tt < ph.ready - 0.2) continue;
        const q = poseAt(res.frames, tt);
        if (q) pts.push(q[sj.hWr]);
      }
      for (let k = 1; k < pts.length; k++) {
        ctx.strokeStyle = C.hit;
        ctx.globalAlpha = alpha * (k / pts.length) * 0.85;
        ctx.lineWidth = unit * (1 + 2.2 * (k / pts.length));
        ctx.beginPath(); ctx.moveTo(X(pts[k - 1]), Y(pts[k - 1])); ctx.lineTo(X(pts[k]), Y(pts[k])); ctx.stroke();
      }
      ctx.globalAlpha = alpha;
    }

    // ---- skeleton
    if (opt.skeleton !== false) {
      const seg = (a, b, color, w) => {
        const p = lm[a], q = lm[b];
        ctx.strokeStyle = C.shadow; ctx.lineWidth = w + unit * 2;
        ctx.beginPath(); ctx.moveTo(X(p), Y(p)); ctx.lineTo(X(q), Y(q)); ctx.stroke();
        ctx.strokeStyle = color; ctx.lineWidth = w;
        ctx.beginPath(); ctx.moveTo(X(p), Y(p)); ctx.lineTo(X(q), Y(q)); ctx.stroke();
      };
      const back = sj.front === 'lLeg' ? 'rLeg' : 'lLeg';
      for (const [a, b] of LIMBS[back]) seg(a, b, C.bone, unit * 2.2);
      for (const [a, b] of BODY) seg(a, b, C.bone, unit * 2.2);
      for (const [a, b] of LIMBS[sj.front]) seg(a, b, C.leg, unit * 2.6);
      for (const [a, b] of LIMBS[sj.toss]) seg(a, b, C.toss, unit * 2.6);
      for (const [a, b] of LIMBS[sj.hit]) seg(a, b, C.hit, unit * 2.8);
      // neck → head
      const sh = { x: (lm[11].x + lm[12].x) / 2, y: (lm[11].y + lm[12].y) / 2 };
      const head = lm[0];
      ctx.strokeStyle = C.shadow; ctx.lineWidth = unit * 4.2;
      ctx.beginPath(); ctx.moveTo(X(sh), Y(sh)); ctx.lineTo(X(head), Y(head)); ctx.stroke();
      ctx.strokeStyle = C.bone; ctx.lineWidth = unit * 2.2;
      ctx.beginPath(); ctx.moveTo(X(sh), Y(sh)); ctx.lineTo(X(head), Y(head)); ctx.stroke();
      ctx.fillStyle = C.bone; ctx.strokeStyle = C.shadow; ctx.lineWidth = unit;
      ctx.beginPath(); ctx.arc(X(head), Y(head), unit * 3.4, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      // joints
      for (const j of [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28]) {
        const p = lm[j];
        ctx.fillStyle = '#fff'; ctx.strokeStyle = C.shadow; ctx.lineWidth = unit;
        ctx.beginPath(); ctx.arc(X(p), Y(p), unit * 2.3, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }
    }

    // ---- live angles at the front knee and the racket elbow
    if (opt.angles !== false) {
      const arc = (a, b, c, color, label, value) => {
        const pa = lm[a], pb = lm[b], pc = lm[c];
        const ang = value ?? angleAt(pa, pb, pc);
        const r = unit * 11;
        const a1 = Math.atan2(Y(pa) - Y(pb), X(pa) - X(pb)), a2 = Math.atan2(Y(pc) - Y(pb), X(pc) - X(pb));
        let d = a2 - a1; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
        ctx.fillStyle = color + '40'; ctx.strokeStyle = color; ctx.lineWidth = unit * 1.4;
        ctx.beginPath(); ctx.moveTo(X(pb), Y(pb)); ctx.arc(X(pb), Y(pb), r, a1, a1 + d, d < 0); ctx.closePath(); ctx.fill();
        ctx.beginPath(); ctx.arc(X(pb), Y(pb), r, a1, a1 + d, d < 0); ctx.stroke();
        // label pill, pushed away from the bend
        const mid = a1 + d / 2 + Math.PI;
        const lx = X(pb) + Math.cos(mid) * r * 2.1, ly = Y(pb) + Math.sin(mid) * r * 2.1;
        pill(ctx, lx, ly, `${label} ${Math.round(ang)}°`, color, unit);
      };
      const kneeCheck = res.checks && res.checks.find((c) => c.key === 'knees');
      if (!res.kneeHidden && (!kneeCheck || kneeCheck.score != null)) arc(sj.fHip, sj.fKn, sj.fAn, C.leg, 'Knee', kneeAt(lm, sj, res));
      // From behind or the net a bent arm looks straight, so the number would be wrong.
      if (!endOn(res)) arc(sj.hSh, sj.hEl, sj.hWr, C.hit, 'Elbow');
    }

    // ---- coach's markings around the key moments (part of the Angles layer)
    if (opt.angles !== false && res.metrics) {
      const fade = (c, before, after) => { const d = t - c; return d < -before || d > after ? 0 : d < 0 ? 1 + d / before : 1 - Math.max(0, d - after * 0.6) / (after * 0.4); };
      // Trophy: the shoulder line against level, and the toss arm against straight up.
      const trophyCheck = res.checks && res.checks.find((c) => c.key === 'trophy');
      const kTr = !trophyCheck || trophyCheck.score != null ? fade(ph.trophy, 0.18, 0.32) : 0;
      if (kTr > 0) {
        const q = poseAt(res.frames, ph.trophy);
        const tSh = q[sj.hSh === 12 ? 11 : 12], hSh = q[sj.hSh];
        const dx = tSh.x - hSh.x, dy = tSh.y - hSh.y, len = Math.hypot(dx, dy) || 1e-6, ext = 0.16 * res.H;
        const a = { x: hSh.x - (dx / len) * ext, y: hSh.y - (dy / len) * ext }, b = { x: tSh.x + (dx / len) * ext, y: tSh.y + (dy / len) * ext };
        ctx.globalAlpha = alpha * kTr;
        ctx.setLineDash([unit * 3, unit * 3]); ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = unit;
        ctx.beginPath(); ctx.moveTo(X(a), Y(a)); ctx.lineTo(X(a) + (X(b) - X(a)), Y(a)); ctx.stroke();       // level reference
        ctx.beginPath(); ctx.moveTo(X(tSh), Y(tSh)); ctx.lineTo(X(tSh), Y(tSh) - 0.42 * res.H * R.s); ctx.strokeStyle = C.toss + 'aa'; ctx.stroke(); // straight up
        ctx.setLineDash([]);
        ctx.strokeStyle = C.toss; ctx.lineWidth = unit * 2;
        ctx.beginPath(); ctx.moveTo(X(a), Y(a)); ctx.lineTo(X(b), Y(b)); ctx.stroke();
        pill(ctx, X(b) + (dx >= 0 ? 1 : -1) * unit * 22, Y(b) - unit * 6, `Tilt ${Math.round(res.metrics.shoulderTilt)}°`, C.toss, unit);
        ctx.globalAlpha = alpha;
      }
      // Contact: how high the ball was met, against the pro average (1.5 × height).
      const reach = res.checks && res.checks.find((c) => c.key === 'reach');
      const kC = reach && reach.score != null ? fade(ph.contact, 0.06, 0.55) : 0;
      if (kC > 0) {
        const cl = poseAt(res.frames, ph.contact);
        const e = cl[sj.hEl], w = cl[sj.hWr], len = Math.max(Math.hypot(w.x - e.x, w.y - e.y), 0.146 * res.H); // same rule as impactHeight in engine.js
        const ball = { x: w.x + ((w.x - e.x) / len) * 0.29 * res.H, y: w.y + ((w.y - e.y) / len) * 0.29 * res.H };
        const gy = res.groundY, proY = gy - 1.5 * res.H, half = 0.32 * res.H;
        ctx.globalAlpha = alpha * kC;
        ctx.setLineDash([unit * 4, unit * 3]); ctx.lineWidth = unit * 1.2;
        ctx.strokeStyle = C.good;
        ctx.beginPath(); ctx.moveTo(X({ x: ball.x - half }), Y({ y: proY })); ctx.lineTo(X({ x: ball.x + half }), Y({ y: proY })); ctx.stroke();
        ctx.strokeStyle = C.hit;
        ctx.beginPath(); ctx.moveTo(X({ x: ball.x - half }), Y(ball)); ctx.lineTo(X({ x: ball.x + half }), Y(ball)); ctx.stroke();
        // ruler from the court up to the ball
        ctx.setLineDash([]); ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = unit;
        const rx = X({ x: ball.x + half });
        ctx.beginPath(); ctx.moveTo(rx, Y({ y: gy })); ctx.lineTo(rx, Y(ball)); ctx.stroke();
        for (let k = 0.5; k <= 1.5001; k += 0.5) { const yy = Y({ y: gy - k * res.H }); ctx.beginPath(); ctx.moveTo(rx - unit * 3, yy); ctx.lineTo(rx + unit * 3, yy); ctx.stroke(); }
        const right = (res.facing || 1) > 0;
        const lx = X({ x: ball.x + (right ? -1 : 1) * half }) + (right ? -1 : 1) * unit * 26;
        pill(ctx, lx, Y(ball), `${res.metrics.impactHeight.toFixed(2)}× height`, C.hit, unit);
        pill(ctx, lx, Y({ y: proY }) + (Math.abs(Y({ y: proY }) - Y(ball)) < unit * 10 ? (proY < ball.y ? -1 : 1) * unit * 10 : 0), 'Pro 1.50×', C.good, unit);
        ctx.globalAlpha = alpha;
      }
    }

    // ---- contact burst near the estimated ball position
    const dc = t - ph.contact;
    if (dc > -0.06 && dc < 0.45) {
      const cl = poseAt(res.frames, ph.contact);
      const e = cl[sj.hEl], w = cl[sj.hWr], len = Math.max(Math.hypot(w.x - e.x, w.y - e.y), 0.146 * res.H); // same rule as impactHeight in engine.js
      const k = 0.29 * res.H;
      const ball = { x: w.x + ((w.x - e.x) / len) * k, y: w.y + ((w.y - e.y) / len) * k };
      const life = Math.max(0, Math.min(1, (dc + 0.06) / 0.5));
      ctx.globalAlpha = alpha * (1 - life);
      ctx.strokeStyle = C.hit; ctx.lineWidth = unit * 1.6;
      ctx.beginPath(); ctx.arc(X(ball), Y(ball), unit * (5 + 18 * life), 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = C.hit;
      ctx.beginPath(); ctx.arc(X(ball), Y(ball), unit * 3.2, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = alpha;
    }
    ctx.restore();
  }

  function pill(ctx, x, y, text, color, unit) {
    const fs = Math.max(11, Math.round(unit * 6.2));
    ctx.font = `700 ${fs}px Inter, system-ui, -apple-system, "Segoe UI", sans-serif`;
    const w = ctx.measureText(text).width + fs * 0.9, h = fs * 1.55;
    const rx = x - w / 2, ry = y - h / 2, r = h / 2;
    ctx.fillStyle = 'rgba(10,18,30,0.78)';
    ctx.beginPath();
    ctx.moveTo(rx + r, ry); ctx.arcTo(rx + w, ry, rx + w, ry + h, r); ctx.arcTo(rx + w, ry + h, rx, ry + h, r);
    ctx.arcTo(rx, ry + h, rx, ry, r); ctx.arcTo(rx, ry, rx + w, ry, r); ctx.closePath(); ctx.fill();
    ctx.fillStyle = color; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(text, x, y + 0.5);
  }

  // Which phase is "current" at time t (the last one that has started).
  function phaseAt(res, t) {
    let cur = res.phases[0];
    for (const p of res.phases) if (t >= p.t - 1e-3) cur = p;
    return cur;
  }

  const api = { draw, poseAt, fitRect, phaseAt, sideJoints, COLORS: C };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FSOverlay = api;
})(typeof window !== 'undefined' ? window : globalThis);
