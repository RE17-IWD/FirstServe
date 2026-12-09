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
      const arc = (a, b, c, color, label) => {
        const pa = lm[a], pb = lm[b], pc = lm[c];
        const ang = angleAt(pa, pb, pc);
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
      if (!kneeCheck || kneeCheck.score != null) arc(sj.fHip, sj.fKn, sj.fAn, C.leg, 'Knee');
      arc(sj.hSh, sj.hEl, sj.hWr, C.hit, 'Elbow');
    }

    // ---- contact burst near the estimated ball position
    const dc = t - ph.contact;
    if (dc > -0.06 && dc < 0.45) {
      const cl = poseAt(res.frames, ph.contact);
      const e = cl[sj.hEl], w = cl[sj.hWr], len = Math.hypot(w.x - e.x, w.y - e.y) || 1e-6;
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
