(function () {
  'use strict';
  const FS = window.FirstServe, D = window.FSDraw, L = FS.L;
  const $ = (id) => document.getElementById(id);
  const cv = $('cv'), ctx = cv.getContext('2d');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const FONT = '"Atkinson Hyperlegible", system-ui, sans-serif';

  const state = { clip: null, res: null, t: 0, playing: false, speed: 0.5, hold: 0, last: 0, landmarker: null };
  const REF = { clip: FS.makeSample('advanced', { noise: 0 }) };
  REF.res = FS.analyze(REF.clip.frames);

  /* ------------------------------------------------------------ helpers */
  const fmt = (v) => v.toFixed(2);
  const dtOf = (res) => (res.frames[res.frames.length - 1].t - res.frames[0].t) / (res.frames.length - 1);
  const frameIdx = (res, t) => Math.max(0, Math.min(res.frames.length - 1, Math.round((t - res.frames[0].t) / dtOf(res))));
  const curTime = () => (state.clip && state.clip.kind === 'video' ? state.clip.video.currentTime : state.t);
  const phaseT = (res, k) => res.phases.find((p) => p.key === k).t;
  const side = (res) => res.hand === 'left'
    ? { hSh: L.lSh, hEl: L.lEl, hWr: L.lWr, fHip: L.rHip, fKn: L.rKn, fAn: L.rAn }
    : { hSh: L.rSh, hEl: L.rEl, hWr: L.rWr, fHip: L.lHip, fKn: L.lKn, fAn: L.lAn };
  const mode = () => $('cmp').value;
  // model time that lines up with the user's time (both aligned on contact)
  const refTime = (t) => Math.max(0, Math.min(REF.clip.duration, phaseT(REF.res, 'contact') + (t - phaseT(state.res, 'contact'))));

  /* ------------------------------------------------------------- sizing */
  let W = 0, Hh = 0;
  // side-by-side: two player-centred panels; stacked on narrow screens
  const isSide = () => state.res && state.res.ok && mode() === 'side';
  const stacked = () => $('stage').clientWidth < 560;
  function resize() {
    if (!state.clip) return;
    const box = $('stage').clientWidth;
    const maxH = Math.min(560, window.innerHeight * 0.62);
    let w = box, h;
    if (isSide()) h = stacked() ? Math.min(2 * maxH, 2 * (w / 1.15)) : Math.min(maxH, (w / 2) / 0.82);
    else { h = w / state.clip.aspect; if (h > maxH) { h = maxH; w = h * state.clip.aspect; } }
    const dpr = window.devicePixelRatio || 1;
    cv.style.width = w + 'px'; cv.style.height = h + 'px';
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    W = w; Hh = h;
    draw();
  }
  window.addEventListener('resize', resize);
  // a view that fills the panel height and keeps the player (average hip position) centred
  function centred(rect, clip, res) {
    const xs = res.frames.map((f) => (f.lm[23].x + f.lm[24].x) / 2).sort((p, q) => p - q);
    const cx = xs[xs.length >> 1], s = rect.h;
    return { x: rect.x + rect.w / 2 - cx * s, y: rect.y, s, w: clip.aspect * s, h: s };
  }

  function fit(rect, aspect) {
    let s = rect.h, w = s * aspect;
    if (w > rect.w) { w = rect.w; s = w / aspect; }
    return { x: rect.x + (rect.w - w) / 2, y: rect.y + (rect.h - s) / 2, s, w, h: s };
  }

  /* ------------------------------------------------------------ drawing */
  function scene(clip, res, f, rect, v) {
    if (clip.kind === 'video') {
      ctx.fillStyle = '#0d1b2e'; ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
      ctx.drawImage(clip.video, v.x, v.y, v.w, v.h);
    } else {
      const f0 = clip.frames[0].lm;
      D.court(ctx, rect, { groundPx: v.y + clip.ground * v.s, feetX: v.x + ((f0[27].x + f0[28].x) / 2) * v.s, facing: res.facing, font: FONT });
    }
  }

  function ghostFrame(t) {
    const res = state.res, ref = REF.res;
    const fr = REF.clip.frames[frameIdx(ref, refTime(t))];
    const a0 = (r) => FS.mid(r.frames[0].lm[L.lAn], r.frames[0].lm[L.rAn]);
    const ra = a0(ref), ua = a0(res), k = res.H / ref.H, mir = res.facing !== ref.facing ? -1 : 1;
    return {
      lm: fr.lm.map((p) => ({ x: ua.x + mir * (p.x - ra.x) * k, y: ua.y + (p.y - ra.y) * k, v: 1 })),
      racket: fr.racket * mir, k,
    };
  }

  function drawPlayer(clip, res, i, v, opt) {
    const f = clip.frames[i], fr = res.frames[i];
    const ground = clip.ground ? v.y + clip.ground * v.s : null;
    if (clip.kind === 'sample') {
      D.body(ctx, v, f, { racket: f.racket, bodyScale: clip.bodyScale, groundPx: ground, hand: res.hand });
      D.ball(ctx, v, f.ball, v.s * clip.bodyScale);
      if (opt.bones) D.bones(ctx, v, fr.lm, { hand: res.hand, width: Math.max(1.5, v.s * 0.005), color: 'rgba(214,230,74,0.55)' });
    } else if (opt.bones) {
      D.bones(ctx, v, fr.lm, { hand: res.hand, width: Math.max(2.5, v.s * 0.008), outline: true });
    }
  }

  function angleTags(res, lm, v) {
    const s = side(res);
    const knee = FS.angle3(lm[s.fHip], lm[s.fKn], lm[s.fAn]);
    const elbow = FS.angle3(lm[s.hSh], lm[s.hEl], lm[s.hWr]);
    const size = Math.max(11, v.s * 0.03);
    D.tag(ctx, v.x + lm[s.fKn].x * v.s + 10, v.y + lm[s.fKn].y * v.s, Math.round(knee) + '°', { size, font: FONT });
    D.tag(ctx, v.x + lm[s.hEl].x * v.s + 10, v.y + lm[s.hEl].y * v.s, Math.round(elbow) + '°', { size, font: FONT, color: '#d6e64a' });
    return { knee, elbow };
  }

  function draw() {
    const clip = state.clip, res = state.res;
    if (!clip) return;
    const t = curTime();
    ctx.clearRect(0, 0, W, Hh);
    if (!res || !res.ok) {
      const v = fit({ x: 0, y: 0, w: W, h: Hh }, clip.aspect);
      if (clip.kind === 'video') ctx.drawImage(clip.video, v.x, v.y, v.w, v.h);
      return;
    }
    const m = mode(), i = frameIdx(res, t);
    const st = m === 'side' && stacked();
    const userRect = m !== 'side' ? { x: 0, y: 0, w: W, h: Hh } : st ? { x: 0, y: 0, w: W, h: Hh / 2 } : { x: 0, y: 0, w: W / 2, h: Hh };
    const rRect = st ? { x: 0, y: Hh / 2, w: W, h: Hh / 2 } : { x: W / 2, y: 0, w: W / 2, h: Hh };
    const uv = m === 'side' ? centred(userRect, clip, res) : fit(userRect, clip.aspect);
    ctx.save(); ctx.beginPath(); ctx.rect(userRect.x, userRect.y, userRect.w, userRect.h); ctx.clip();
    scene(clip, res, clip.frames[i], userRect, uv);
    if (m === 'overlay') {
      const g = ghostFrame(t);
      D.body(ctx, uv, { lm: g.lm }, { ghost: true, racket: g.racket, bodyScale: REF.clip.bodyScale * g.k, hand: res.hand });
    }
    drawPlayer(clip, res, i, uv, { bones: $('tSkel').checked });
    let ang = null;
    if ($('tAng').checked) ang = angleTags(res, res.frames[i].lm, uv);
    if (m === 'side') D.tag(ctx, userRect.x + 10, userRect.y + userRect.h - 18, clip.kind === 'video' ? 'YOU' : 'THIS SERVE', { size: 12, font: FONT });
    ctx.restore();

    if (m === 'side') {
      const rv = centred(rRect, REF.clip, REF.res);
      ctx.save(); ctx.beginPath(); ctx.rect(rRect.x, rRect.y, rRect.w, rRect.h); ctx.clip();
      const ri = frameIdx(REF.res, refTime(t));
      scene(REF.clip, REF.res, REF.clip.frames[ri], rRect, rv);
      drawPlayer(REF.clip, REF.res, ri, rv, { bones: $('tSkel').checked });
      if ($('tAng').checked) angleTags(REF.res, REF.res.frames[ri].lm, rv);
      D.tag(ctx, rRect.x + 10, rRect.y + rRect.h - 18, 'MODEL SERVE', { size: 12, font: FONT, color: '#d6e64a' });
      ctx.restore();
      ctx.fillStyle = 'rgba(255,255,255,0.3)'; if (st) ctx.fillRect(0, Hh / 2 - 1, W, 2); else ctx.fillRect(W / 2 - 1, 0, 2, Hh);
    }

    // UI sync
    const dur = clip.duration;
    $('time').textContent = fmt(t) + ' / ' + fmt(dur) + ' s';
    const pct = (t / dur) * 100;
    $('fill').style.width = pct + '%'; $('head').style.left = pct + '%';
    $('timeline').setAttribute('aria-valuenow', String(Math.round(pct)));
    let cur = res.phases[0];
    res.phases.forEach((p) => { if (t >= p.t - 1e-6) cur = p; });
    $('phaseNow').textContent = cur.label;
    document.querySelectorAll('.pm').forEach((el) => el.classList.toggle('on', el.dataset.k === cur.key));
    if (!ang) { const s = side(res), lm = res.frames[i].lm; ang = { knee: FS.angle3(lm[s.fHip], lm[s.fKn], lm[s.fAn]), elbow: FS.angle3(lm[s.hSh], lm[s.hEl], lm[s.hWr]) }; }
    $('readout').innerHTML = `<span>Front knee <b>${Math.round(ang.knee)}°</b></span><span>Hitting elbow <b>${Math.round(ang.elbow)}°</b></span><span>Hitting hand <b>${res.hand}</b></span><span>Pros: knee ~115° at the trophy, elbow ~150° at contact</span>`;
  }

  /* ----------------------------------------------------------- playback */
  function setPlaying(on) {
    state.playing = on;
    $('play').setAttribute('aria-label', on ? 'Pause' : 'Play');
    $('playIco').innerHTML = on ? '<path d="M6 5h4v14H6zM14 5h4v14h-4z"/>' : '<path d="M8 5v14l11-7z"/>';
    const v = state.clip && state.clip.video;
    if (v) { v.playbackRate = state.speed; on ? v.play().catch(() => setPlaying(false)) : v.pause(); }
    state.last = performance.now();
  }
  function seek(t) {
    const clip = state.clip; if (!clip) return;
    t = Math.max(0, Math.min(clip.duration, t));
    if (clip.kind === 'video') clip.video.currentTime = t; else state.t = t;
    draw();
  }
  function tick(now) {
    const dt = Math.min(0.1, (now - state.last) / 1000); state.last = now;
    const clip = state.clip;
    if (state.playing && clip && clip.kind === 'sample') {
      if (state.hold > 0) { state.hold -= dt; if (state.hold <= 0) state.t = 0; }
      else { state.t += dt * state.speed; if (state.t >= clip.duration) { state.t = clip.duration; state.hold = 0.9; } }
    }
    if (clip) draw();
    requestAnimationFrame(tick);
  }

  $('play').onclick = () => setPlaying(!state.playing);
  const step = (d) => { if (!state.res || !state.res.ok) return; setPlaying(false); seek(curTime() + d * dtOf(state.res)); };
  $('back').onclick = () => step(-1);
  $('fwd').onclick = () => step(1);
  $('speed').onchange = (e) => { state.speed = +e.target.value; if (state.clip && state.clip.video) state.clip.video.playbackRate = state.speed; };
  ['tSkel', 'tAng'].forEach((id) => ($(id).onchange = draw));
  $('cmp').onchange = resize;
  const tl = $('timeline');
  function scrub(e) { const r = tl.querySelector('.track').getBoundingClientRect(); seek(((e.clientX - r.left) / r.width) * state.clip.duration); }
  tl.addEventListener('pointerdown', (e) => { if (!state.clip || e.target.closest('.pm')) return; setPlaying(false); scrub(e); tl.setPointerCapture(e.pointerId); tl.onpointermove = scrub; });
  tl.addEventListener('pointerup', () => { tl.onpointermove = null; });
  tl.addEventListener('keydown', (e) => { if (e.key === 'ArrowRight') { step(1); e.preventDefault(); } if (e.key === 'ArrowLeft') { step(-1); e.preventDefault(); } if (e.key === ' ') { setPlaying(!state.playing); e.preventDefault(); } });

  function jumpTo(phaseKey) {
    setPlaying(false); seek(phaseT(state.res, phaseKey));
    if (window.innerWidth < 900) $('stage').scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
  }

  /* ------------------------------------------------------------ results */
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function renderResults() {
    const res = state.res, box = $('results');
    if (!res.ok) {
      box.innerHTML = `<div><p class="sec-t">No result</p><h2 style="font:700 26px/1.1 var(--display);text-transform:uppercase;margin:0 0 8px">We couldn't read this serve</h2><p>${esc(res.message)}</p><p class="note">Check the filming tips below, then try again.</p></div>`;
      $('marks').innerHTML = ''; return;
    }
    const col = (st) => `var(--${st})`;
    const ringC = res.overall >= 80 ? 'great' : res.overall >= 55 ? 'good' : 'focus';
    const title = res.overall >= 80 ? 'Strong serve' : res.overall >= 55 ? 'Solid base' : 'Building blocks';
    const sub = res.overall >= 80 ? 'The main pieces are in place. Keep them consistent.' : res.overall >= 55 ? 'Good shape. A couple of fixes will add power.' : 'Start with the first tip below. One fix at a time.';
    const C = 2 * Math.PI * 40;
    const label = (k) => res.phases.find((p) => p.key === k).label.toLowerCase();
    const focusHTML = res.focus.length
      ? res.focus.map((c, n) => `<div class="focus-card ${c.status === 'good' ? 'good' : ''}">
          <h4>${n + 1}. ${esc(c.name)}</h4><p>${esc(c.tip)}</p>
          <p class="drill"><b>Drill:</b> ${esc(c.drill)}</p>
          <button class="link" data-jump="${c.phase}">Compare at the ${esc(label(c.phase))}</button></div>`).join('')
      : `<div class="allgood">Every check is in the green. Next step: film from behind the baseline to work on where the toss goes.</div>`;
    box.innerHTML = `
      <div class="res-head">
        <div class="score" aria-label="Overall ${res.overall} out of 100">
          <svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="40" fill="none" stroke="var(--rule)" stroke-width="10"/>
          <circle cx="50" cy="50" r="40" fill="none" stroke="${col(ringC)}" stroke-width="10" stroke-linecap="round" stroke-dasharray="${(res.overall / 100) * C} ${C}"/></svg>
          <b>${res.overall}</b>
        </div>
        <div><h2>${title}</h2><p>${sub}</p></div>
      </div>
      ${res.warnings.map((w) => `<div class="warn">${esc(w)}</div>`).join('')}
      <div><p class="sec-t">Work on this next</p>${focusHTML}</div>
      <div><p class="sec-t">All six checks</p>
        <ul class="checks">${res.checks.map((c) => `<li><button data-jump="${c.phase}" aria-label="${esc(c.name)}, ${c.score} out of 100. Jump to ${c.phase}">
          <span class="cn">${esc(c.name)}</span><span class="pill ${c.status}">${c.status === 'focus' ? 'Work on it' : c.status === 'good' ? 'Good' : 'Great'}</span>
          <span class="cbar"><i><span style="width:${c.score}%;background:${col(c.status)}"></span></i><em>${c.score}</em></span>
          <span class="cd">${esc(c.detail)}</span>
          <span class="pro"><b>PRO</b>${esc(c.pro)}</span></button></li>`).join('')}</ul>
      </div>
      <div><p class="sec-t">Numbers</p>
        <div class="stats">
          <div class="stat"><b>${res.metrics.impactHeight.toFixed(2)}×</b><span>Contact height vs. your height (pros ≈ 1.5×)</span></div>
          <div class="stat"><b>${fmt(res.metrics.trophyToContact)}s</b><span>Trophy to contact</span></div>
          <div class="stat"><b>${fmt(res.metrics.tossToContact)}s</b><span>Toss to contact</span></div>
        </div>
      </div>`;
    box.querySelectorAll('[data-jump]').forEach((b) => (b.onclick = () => jumpTo(b.dataset.jump)));
    // keep markers at least 7% apart so each one stays clickable (the jump still uses the true time)
    const pos = res.phases.map((p) => (p.t / state.clip.duration) * 100);
    for (let k = 1; k < pos.length; k++) pos[k] = Math.max(pos[k], pos[k - 1] + 7);
    for (let k = pos.length - 1; k >= 0; k--) { pos[k] = Math.min(pos[k], 100 - (pos.length - 1 - k) * 7); if (k < pos.length - 1) pos[k] = Math.min(pos[k], pos[k + 1] - 7); }
    $('marks').innerHTML = res.phases.map((p, k) => `<button class="pm" data-k="${p.key}" style="left:${Math.max(0, pos[k])}%" aria-label="Jump to ${p.label}"><span>${p.label}</span></button>`).join('');
    document.querySelectorAll('.pm').forEach((b) => (b.onclick = () => jumpTo(b.dataset.k)));
  }

  function load(clip) {
    if (state.clip && state.clip.video && state.clip !== clip) { state.clip.video.pause(); URL.revokeObjectURL(state.clip.video.src); }
    state.clip = clip;
    state.res = FS.analyze(clip.frames, { hand: $('hand').value });
    state.t = 0; state.hold = 0;
    $('badge').textContent = clip.kind === 'sample' ? `Sample serve · ${clip.label}` : clip.label;
    document.querySelectorAll('.chip').forEach((c) => c.setAttribute('aria-pressed', String(clip.kind === 'sample' && c.dataset.sample === clip.key)));
    resize(); renderResults();
    if (state.res.ok && reduceMotion) { seek(phaseT(state.res, 'trophy')); setPlaying(false); }
    else setPlaying(state.res.ok);
  }

  /* ---------------------------------------------------- samples & hand */
  document.querySelectorAll('.chip').forEach((c) => (c.onclick = () => { hideOverlay(); load(FS.makeSample(c.dataset.sample)); }));
  $('hand').onchange = () => { if (state.clip) { const t = curTime(); load(state.clip); seek(t); } };

  /* ------------------------------------------------- video → landmarks */
  const MP = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
  const MODEL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task';
  const timeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

  async function getLandmarker() {
    if (state.landmarker) return state.landmarker;
    const vision = await timeout(import(MP + '/vision_bundle.mjs'), 15000);
    const files = await timeout(vision.FilesetResolver.forVisionTasks(MP + '/wasm'), 20000);
    const make = (delegate) => vision.PoseLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetPath: MODEL, delegate }, runningMode: 'VIDEO', numPoses: 1,
      minPoseDetectionConfidence: 0.5, minTrackingConfidence: 0.5,
    });
    try { state.landmarker = await timeout(make('GPU'), 30000); }
    catch (e) { state.landmarker = await timeout(make('CPU'), 30000); }
    return state.landmarker;
  }

  function overlay(title, text, progress, actions) {
    $('overlay').classList.add('show');
    $('ovTitle').textContent = title; $('ovText').textContent = text;
    $('ovBar').style.display = progress == null ? 'none' : 'block';
    if (progress != null) $('ovFill').style.width = Math.round(progress * 100) + '%';
    const a = $('ovActions'); a.innerHTML = '';
    (actions || []).forEach(([label, fn]) => { const b = document.createElement('button'); b.className = 'btn'; b.textContent = label; b.onclick = fn; a.appendChild(b); });
  }
  function hideOverlay() { $('overlay').classList.remove('show'); }

  const seekVideo = (v, t) => new Promise((res) => { const h = () => { v.removeEventListener('seeked', h); res(); }; v.addEventListener('seeked', h); v.currentTime = t; });

  async function processVideo(file) {
    setPlaying(false);
    overlay('Loading the pose model', 'This runs on your device. Your video is not uploaded anywhere.', 0.02);
    let lmk;
    try { lmk = await getLandmarker(); }
    catch (e) {
      overlay("Video analysis couldn't start",
        'This preview window blocks the pose model download. Open First Serve from its own web address to analyze real videos. You can still explore the sample serves.',
        null, [['Show a sample serve', () => { hideOverlay(); load(FS.makeSample('beginner')); }]]);
      return;
    }
    const v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.preload = 'auto'; v.loop = true;
    v.src = URL.createObjectURL(file);
    await new Promise((res, rej) => { v.onloadeddata = res; v.onerror = rej; }).catch(() => null);
    if (!v.videoWidth) { overlay("That video didn't open", 'Try an .mp4 or .mov file recorded on a phone.', null, [['OK', hideOverlay]]); return; }
    const aspect = v.videoWidth / v.videoHeight, dur = Math.min(v.duration, 12), fps = 30;
    const frames = [];
    for (let t = 0; t < dur; t += 1 / fps) {
      await seekVideo(v, t);
      const r = lmk.detectForVideo(v, Math.round(t * 1000) + 1);
      const p = r.landmarks && r.landmarks[0];
      frames.push({ t, lm: p ? p.map((q) => ({ x: q.x * aspect, y: q.y, v: q.visibility ?? 1 })) : null });
      if (frames.length % 5 === 0) overlay('Finding body points', `Frame ${frames.length} of ${Math.ceil(dur * fps)}. This runs on your device.`, t / dur);
    }
    hideOverlay();
    await seekVideo(v, 0);
    load({ kind: 'video', label: file.name, aspect, frames, duration: dur, video: v });
  }

  $('file').onchange = (e) => { const f = e.target.files[0]; if (f) processVideo(f); e.target.value = ''; };
  const st = $('stage');
  st.addEventListener('dragover', (e) => { e.preventDefault(); st.classList.add('drag'); });
  st.addEventListener('dragleave', () => st.classList.remove('drag'));
  st.addEventListener('drop', (e) => { e.preventDefault(); st.classList.remove('drag'); const f = e.dataTransfer.files[0]; if (f && f.type.startsWith('video')) processVideo(f); });

  /* --------------------------------------------------------------- boot */
  load(FS.makeSample('beginner'));
  requestAnimationFrame((n) => { state.last = n; tick(n); });
})();
