/* ==========================================================================
   First Serve — drawing
   view = { x, y, s }  → screen = (view.x + p.x * s, view.y + p.y * s)
   ========================================================================== */
(function (root) {
  'use strict';
  const L = { nose: 0, lSh: 11, rSh: 12, lEl: 13, rEl: 14, lWr: 15, rWr: 16, lHip: 23, rHip: 24, lKn: 25, rKn: 26, lAn: 27, rAn: 28 };
  const BONES = [[11, 12], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28], [11, 13], [13, 15], [12, 14], [14, 16]];
  const C = {
    limb: '#dde3ea', limbFar: '#b3bfcc', shirt: '#f8fafc', shirtShade: '#dfe6ee', shorts: '#22324a',
    shoe: '#ffffff', sole: '#2b3442', line: 'rgba(12,22,38,0.38)', racket: '#1c2230', racketAccent: '#d6e64a',
    ball: '#d6e64a', bones: 'rgba(214,230,74,0.95)', joint: '#ffffff',
  };

  const sx = (v, p) => v.x + p.x * v.s, sy = (v, p) => v.y + p.y * v.s;
  const P = (v, p) => ({ x: sx(v, p), y: sy(v, p) });
  const midp = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

  // tapered capsule between two screen points
  function capsule(ctx, a, b, ra, rb, fill, stroke) {
    const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1e-6;
    const ang = Math.atan2(dy, dx);
    ctx.beginPath();
    ctx.arc(a.x, a.y, ra, ang + Math.PI / 2, ang - Math.PI / 2);
    ctx.arc(b.x, b.y, rb, ang - Math.PI / 2, ang + Math.PI / 2);
    ctx.closePath();
    ctx.fillStyle = fill; ctx.fill();
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1.2; ctx.stroke(); }
  }

  /* ------------------------------------------------------------- court */
  function court(ctx, rect, opt) {
    const { x, y, w, h } = rect;
    const hz = y + h * 0.5, groundPx = opt.groundPx, feetX = opt.feetX, dir = opt.facing || 1;
    // stadium + windscreen
    let g = ctx.createLinearGradient(0, y, 0, hz);
    g.addColorStop(0, '#0d1b2e'); g.addColorStop(1, '#132a45');
    ctx.fillStyle = g; ctx.fillRect(x, y, w, hz - y);
    ctx.fillStyle = '#173f33'; ctx.fillRect(x, hz - h * 0.14, w, h * 0.14);
    ctx.strokeStyle = 'rgba(255,255,255,0.05)'; ctx.lineWidth = 1;
    for (let k = x; k < x + w; k += Math.max(10, h * 0.03)) { ctx.beginPath(); ctx.moveTo(k, y); ctx.lineTo(k, hz - h * 0.14); ctx.stroke(); }
    ctx.fillStyle = 'rgba(255,255,255,0.08)'; ctx.fillRect(x, hz - h * 0.14, w, 2);
    // ground: run-off (behind baseline) and court (toward the net), split by the baseline in perspective
    const vp = { x: x + w * 0.5, y: hz };
    const bottomX = vp.x + (feetX - vp.x) * ((y + h - vp.y) / (groundPx - vp.y || 1));
    ctx.fillStyle = '#2d6a4f'; ctx.fillRect(x, hz, w, y + h - hz);
    ctx.beginPath();
    ctx.moveTo(vp.x, vp.y);
    ctx.lineTo(dir > 0 ? x + w : x, hz); ctx.lineTo(dir > 0 ? x + w : x, y + h); ctx.lineTo(bottomX, y + h);
    ctx.closePath(); ctx.fillStyle = '#2a5d9a'; ctx.fill();
    // court texture fade toward horizon
    g = ctx.createLinearGradient(0, hz, 0, y + h);
    g.addColorStop(0, 'rgba(8,18,32,0.45)'); g.addColorStop(1, 'rgba(8,18,32,0)');
    ctx.fillStyle = g; ctx.fillRect(x, hz, w, y + h - hz);
    // baseline (wider near the camera)
    const off = (yy) => (yy - hz) / (y + h - hz);
    ctx.beginPath();
    ctx.moveTo(vp.x, vp.y);
    ctx.lineTo(bottomX - dir * 0.5 - 9 * off(y + h) * dir * 0, y + h);
    ctx.lineTo(bottomX + dir * Math.max(4, h * 0.022), y + h);
    ctx.closePath(); ctx.fillStyle = 'rgba(255,255,255,0.92)'; ctx.fill();
    // label
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.font = '700 ' + Math.max(11, h * 0.028) + 'px ' + (opt.font || 'sans-serif');
    ctx.textAlign = dir > 0 ? 'right' : 'left';
    ctx.fillText(dir > 0 ? 'NET →' : '← NET', dir > 0 ? x + w - 12 : x + 12, hz + h * 0.06);
  }

  /* ---------------------------------------------------------- mannequin */
  function body(ctx, v, f, opt) {
    const lm = f.lm, U = v.s * (opt.bodyScale || 0.52); // pixels per body-height
    const p = (j) => P(v, lm[j]);
    const hit = opt.hand === 'left'
      ? { sh: 11, el: 13, wr: 15, tSh: 12, tEl: 14, tWr: 16, fHip: 24, fKn: 26, fAn: 28, bHip: 23, bKn: 25, bAn: 27, fT: 32, bT: 31 }
      : { sh: 12, el: 14, wr: 16, tSh: 11, tEl: 13, tWr: 15, fHip: 23, fKn: 25, fAn: 27, bHip: 24, bKn: 26, bAn: 28, fT: 31, bT: 32 };
    const ghost = opt.ghost;
    const A = (c) => (ghost ? 'rgba(255,255,255,0.22)' : c);
    const line = ghost ? null : C.line;
    ctx.save();
    if (ghost) ctx.globalAlpha = 1;
    // ground shadow
    if (!ghost && opt.groundPx) {
      const fx = (p(hit.fAn).x + p(hit.bAn).x) / 2, lift = Math.max(0, opt.groundPx - Math.max(p(hit.fAn).y, p(hit.bAn).y));
      ctx.fillStyle = `rgba(0,0,0,${0.28 * Math.max(0.3, 1 - lift / (U * 0.3))})`;
      ctx.beginPath(); ctx.ellipse(fx, opt.groundPx + U * 0.01, U * 0.2, U * 0.025, 0, 0, Math.PI * 2); ctx.fill();
    }
    const shoe = (an, toe) => {
      const a = p(an), t = lm[toe] ? p(toe) : { x: a.x + U * 0.12, y: a.y + U * 0.03 };
      capsule(ctx, { x: a.x - (t.x - a.x) * 0.25, y: a.y + U * 0.012 }, t, U * 0.028, U * 0.022, A(C.shoe), line);
      if (!ghost) { ctx.strokeStyle = C.sole; ctx.lineWidth = Math.max(1.5, U * 0.008); ctx.beginPath(); ctx.moveTo(a.x - (t.x - a.x) * 0.25, a.y + U * 0.035); ctx.lineTo(t.x, t.y + U * 0.018); ctx.stroke(); }
    };
    // far (back) leg
    capsule(ctx, p(hit.bHip), p(hit.bKn), U * 0.042, U * 0.033, A(C.limbFar), line);
    capsule(ctx, p(hit.bKn), p(hit.bAn), U * 0.031, U * 0.021, A(C.limbFar), line);
    shoe(hit.bAn, hit.bT);
    // near (front) leg
    capsule(ctx, p(hit.fHip), p(hit.fKn), U * 0.044, U * 0.034, A(C.limb), line);
    capsule(ctx, p(hit.fKn), p(hit.fAn), U * 0.032, U * 0.022, A(C.limb), line);
    shoe(hit.fAn, hit.fT);
    // shorts
    const hb = p(hit.bHip), hf = p(hit.fHip);
    capsule(ctx, hb, { x: hb.x + (p(hit.bKn).x - hb.x) * 0.42, y: hb.y + (p(hit.bKn).y - hb.y) * 0.42 }, U * 0.05, U * 0.045, A(C.shorts), line);
    capsule(ctx, hf, { x: hf.x + (p(hit.fKn).x - hf.x) * 0.42, y: hf.y + (p(hit.fKn).y - hf.y) * 0.42 }, U * 0.052, U * 0.047, A(C.shorts), line);
    // torso
    const sb = p(hit.sh), sf = p(hit.tSh);
    const out = (q, c, k) => ({ x: q.x + (q.x - c.x) * k, y: q.y + (q.y - c.y) * k });
    const sc = midp(sb, sf), hc = midp(hb, hf);
    ctx.beginPath();
    const a1 = out(sb, sc, 0.18), a2 = out(sf, sc, 0.18), b1 = out(hf, hc, 0.35), b2 = out(hb, hc, 0.35);
    ctx.moveTo(a1.x, a1.y); ctx.quadraticCurveTo(sc.x + (sc.x - hc.x) * 0.08, sc.y + (sc.y - hc.y) * 0.08, a2.x, a2.y);
    ctx.quadraticCurveTo((a2.x + b1.x) / 2 + (a2.x - a1.x) * 0.06, (a2.y + b1.y) / 2, b1.x, b1.y);
    ctx.lineTo(b2.x, b2.y);
    ctx.quadraticCurveTo((a1.x + b2.x) / 2 - (a2.x - a1.x) * 0.06, (a1.y + b2.y) / 2, a1.x, a1.y);
    ctx.closePath();
    if (!ghost) {
      const g = ctx.createLinearGradient(a1.x, a1.y, a2.x, a2.y);
      g.addColorStop(0, C.shirtShade); g.addColorStop(0.5, C.shirt); g.addColorStop(1, C.shirtShade);
      ctx.fillStyle = g;
    } else ctx.fillStyle = A(C.shirt);
    ctx.fill(); if (line) { ctx.strokeStyle = line; ctx.lineWidth = 1.2; ctx.stroke(); }
    // toss arm (behind the head in drawing order)
    capsule(ctx, sf, p(hit.tEl), U * 0.03, U * 0.025, A(C.limb), line);
    capsule(ctx, p(hit.tEl), p(hit.tWr), U * 0.025, U * 0.019, A(C.limb), line);
    capsule(ctx, p(hit.tWr), p(hit.tWr), U * 0.024, U * 0.024, A(C.limb), line);
    // neck + head
    const nose = p(0);
    capsule(ctx, sc, { x: (sc.x * 0.4 + nose.x * 0.6), y: (sc.y * 0.4 + nose.y * 0.6) }, U * 0.026, U * 0.024, A(C.limb), line);
    ctx.beginPath(); ctx.ellipse(nose.x, nose.y - U * 0.012, U * 0.058, U * 0.066, Math.atan2(nose.x - sc.x, sc.y - nose.y), 0, Math.PI * 2);
    ctx.fillStyle = A(C.limb); ctx.fill(); if (line) { ctx.strokeStyle = line; ctx.stroke(); }
    if (!ghost) { // cap
      ctx.beginPath(); ctx.ellipse(nose.x, nose.y - U * 0.04, U * 0.06, U * 0.035, Math.atan2(nose.x - sc.x, sc.y - nose.y), Math.PI, 0);
      ctx.fillStyle = C.shorts; ctx.fill();
    }
    // racket (drawn before the hitting arm so the hand covers the grip)
    if (opt.racket != null) racket(ctx, p(hit.wr), opt.racket, U, ghost);
    // hitting arm
    capsule(ctx, sb, p(hit.el), U * 0.031, U * 0.026, A(C.limb), line);
    capsule(ctx, p(hit.el), p(hit.wr), U * 0.026, U * 0.02, A(C.limb), line);
    capsule(ctx, p(hit.wr), p(hit.wr), U * 0.026, U * 0.026, A(C.limb), line);
    ctx.restore();
  }

  function racket(ctx, hand, angDeg, U, ghost) {
    const a = (angDeg * Math.PI) / 180, ux = Math.sin(a), uy = -Math.cos(a);
    const at = (d) => ({ x: hand.x + ux * d * U, y: hand.y + uy * d * U });
    const butt = at(-0.035), throat = at(0.17), head = at(0.29);
    ctx.save();
    ctx.lineCap = 'round';
    ctx.strokeStyle = ghost ? 'rgba(255,255,255,0.22)' : C.racket; ctx.lineWidth = Math.max(2.5, U * 0.02);
    ctx.beginPath(); ctx.moveTo(butt.x, butt.y); ctx.lineTo(throat.x, throat.y); ctx.stroke();
    ctx.translate(head.x, head.y); ctx.rotate(Math.atan2(uy, ux));
    ctx.beginPath(); ctx.ellipse(0, 0, U * 0.125, U * 0.085, 0, 0, Math.PI * 2);
    if (!ghost) {
      ctx.fillStyle = 'rgba(255,255,255,0.16)'; ctx.fill();
      ctx.save(); ctx.clip(); ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 1;
      for (let k = -4; k <= 4; k++) { ctx.beginPath(); ctx.moveTo(-U * 0.13, k * U * 0.018); ctx.lineTo(U * 0.13, k * U * 0.018); ctx.stroke(); }
      for (let k = -6; k <= 6; k++) { ctx.beginPath(); ctx.moveTo(k * U * 0.018, -U * 0.09); ctx.lineTo(k * U * 0.018, U * 0.09); ctx.stroke(); }
      ctx.restore();
    }
    ctx.lineWidth = Math.max(2.5, U * 0.018); ctx.strokeStyle = ghost ? 'rgba(255,255,255,0.22)' : C.racket; ctx.stroke();
    if (!ghost) { ctx.beginPath(); ctx.ellipse(0, 0, U * 0.125, U * 0.085, 0, -0.5, 0.5); ctx.strokeStyle = C.racketAccent; ctx.lineWidth = Math.max(1.5, U * 0.008); ctx.stroke(); }
    ctx.restore();
  }

  function ball(ctx, v, b, U) {
    const c = P(v, b), r = Math.max(3.5, U * 0.02);
    ctx.beginPath(); ctx.arc(c.x, c.y, r, 0, Math.PI * 2); ctx.fillStyle = C.ball; ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = Math.max(1, r * 0.22);
    ctx.beginPath(); ctx.arc(c.x - r * 0.9, c.y, r * 0.75, -0.9, 0.9); ctx.stroke();
    ctx.beginPath(); ctx.arc(c.x + r * 0.9, c.y, r * 0.75, Math.PI - 0.9, Math.PI + 0.9); ctx.stroke();
  }

  // "what the pose model sees": thin lines + joint dots
  function bones(ctx, v, lm, opt) {
    const w = opt.width || 2.5;
    ctx.save(); ctx.lineCap = 'round';
    const seg = (a, b, col, lw) => { ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.beginPath(); ctx.moveTo(sx(v, lm[a]), sy(v, lm[a])); ctx.lineTo(sx(v, lm[b]), sy(v, lm[b])); ctx.stroke(); };
    if (opt.outline) BONES.forEach(([a, b]) => seg(a, b, 'rgba(8,16,30,0.6)', w + 3));
    const hitSet = opt.hand === 'left' ? ['11-13', '13-15'] : ['12-14', '14-16'];
    BONES.forEach(([a, b]) => seg(a, b, hitSet.includes(a + '-' + b) ? C.ball : (opt.color || 'rgba(255,255,255,0.95)'), w));
    const sh = midp(lm[11], lm[12]); seg2(ctx, v, sh, lm[0], opt.color || 'rgba(255,255,255,0.95)', w);
    [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28].forEach((j) => {
      ctx.beginPath(); ctx.arc(sx(v, lm[j]), sy(v, lm[j]), w * 1.15, 0, Math.PI * 2);
      ctx.fillStyle = '#0e1d33'; ctx.fill(); ctx.strokeStyle = C.joint; ctx.lineWidth = 1.4; ctx.stroke();
    });
    ctx.restore();
  }
  function seg2(ctx, v, a, b, col, lw) { ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.beginPath(); ctx.moveTo(sx(v, a), sy(v, a)); ctx.lineTo(sx(v, b), sy(v, b)); ctx.stroke(); }

  function tag(ctx, x, y, text, opt) {
    const fs = opt.size || 13;
    ctx.save();
    ctx.font = '700 ' + fs + 'px ' + (opt.font || 'sans-serif');
    const w = ctx.measureText(text).width + fs * 0.9, h = fs * 1.6;
    ctx.fillStyle = opt.bg || 'rgba(8,16,30,0.8)';
    ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(x, y - h / 2, w, h, h / 2); else ctx.rect(x, y - h / 2, w, h); ctx.fill();
    ctx.fillStyle = opt.color || '#fff'; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    ctx.fillText(text, x + fs * 0.45, y + 1);
    ctx.restore();
  }

  const api = { court, body, racket, ball, bones, tag, P, BONES, COLORS: C };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FSDraw = api;
})(typeof window !== 'undefined' ? window : globalThis);
