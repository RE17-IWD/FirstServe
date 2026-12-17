/* ==========================================================================
   First Serve — app: video player with the analysis drawn on top, results.
   Depends on window.FirstServe (engine), FSPose (MediaPipe), FSOverlay (drawing).
   ========================================================================== */
(function () {
  'use strict';
  const FS = window.FirstServe, Pose = window.FSPose, OV = window.FSOverlay;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  const els = {
    stage: $('stage'), video: $('video'), cv: $('cv'), phaseTag: $('phaseTag'), srcText: $('srcText'),
    busy: $('busy'), busyTitle: $('busyTitle'), busyText: $('busyText'), busyFill: $('busyFill'), busyActs: $('busyActs'),
    play: $('play'), back: $('back'), fwd: $('fwd'), speed: $('speed'), time: $('time'),
    tSkel: $('tSkel'), tAng: $('tAng'), tPath: $('tPath'),
    timeline: $('timeline'), fill: $('fill'), head: $('head'), marks: $('marks'), serveSpan: $('serveSpan'),
    strip: $('strip'), side: $('side'), file: $('file'), demoBtn: $('demoBtn'), credit: $('credit'), drop: $('drop'),
  };
  const ctx = els.cv.getContext('2d');

  const state = {
    res: null, frames: null, source: 'demo', name: '', hand: 'auto', speed: 0.5,
    show: { skeleton: true, angles: true, path: true }, focus: null, lastPhase: null, loop: null, url: null,
    run: 0, // bumped by every new video/demo (and Cancel); older runs see the change and stop
  };

  /* ------------------------------------------------------------ busy panel */
  function busy(title, text, pct, actions) {
    els.busy.classList.add('on');
    els.busyTitle.textContent = title;
    els.busyText.textContent = text || '';
    els.busyFill.parentElement.style.display = pct == null ? 'none' : '';
    els.busyFill.style.width = `${Math.round((pct || 0) * 100)}%`;
    // Progress updates repeat the same buttons; keep them so a tap on Cancel isn't lost mid-rebuild.
    if (actions && actions === busy.lastActs) return;
    busy.lastActs = actions;
    els.busyActs.innerHTML = '';
    for (const a of actions || []) {
      const b = document.createElement(a.href ? 'a' : 'button');
      b.className = 'btn ' + (a.primary ? 'ball' : 'ghost');
      b.textContent = a.label;
      if (a.href) b.href = a.href;
      b.addEventListener('click', a.onClick || (() => idle()));
      els.busyActs.appendChild(b);
    }
  }
  const idle = () => els.busy.classList.remove('on');

  /* ------------------------------------------------------------ canvas size */
  function fitCanvas() {
    const r = els.stage.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1);
    els.cv.width = Math.round(r.width * dpr); els.cv.height = Math.round(r.height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    state.box = { w: r.width, h: r.height };
  }
  window.addEventListener('resize', () => { fitCanvas(); paint(); });

  /* ------------------------------------------------------------ video loading */
  function loadVideo(src) {
    return new Promise((resolve, reject) => {
      const v = els.video;
      const ok = () => { cleanup(); resolve(); };
      const bad = () => { cleanup(); reject(new Error('video')); };
      const cleanup = () => { v.removeEventListener('loadeddata', ok); v.removeEventListener('error', bad); };
      v.addEventListener('loadeddata', ok); v.addEventListener('error', bad);
      v.src = src; v.load();
    });
  }
  function setStageShape() {
    const v = els.video;
    els.stage.classList.toggle('portrait', v.videoHeight > v.videoWidth);
    fitCanvas();
  }

  /* ------------------------------------------------------------ demo */
  async function loadDemo() {
    const run = ++state.run;
    state.source = 'demo';
    if (state.url) { URL.revokeObjectURL(state.url); state.url = null; }
    busy('Loading the demo serve', 'A real player, analysed with the same code that runs on your video.', null);
    try {
      const meta = await (await fetch('demo/demo.json')).json();
      if (run !== state.run) return;
      await loadVideo(meta.video);
      if (run !== state.run) return;
      setStageShape();
      state.frames = meta.frames; state.hand = 'auto'; state.name = meta.title || 'Demo serve';
      els.srcText.textContent = meta.label || 'Demo serve · real player';
      els.credit.textContent = meta.credit ? `Demo video: ${meta.credit}` : '';
      analyzeAndShow();
    } catch (e) {
      if (run !== state.run) return;
      busy('Pick a serve video to start', 'The demo could not load here (you may be offline, or the page was opened as a file). You can still analyse your own clip.', null,
        [{ label: 'Choose a video', primary: true, onClick: () => els.file.click() }]);
    }
  }

  /* ------------------------------------------------------------ your video */
  async function analyzeFile(file) {
    if (!file) return;
    if (!/^video\//.test(file.type) && !/\.(mp4|mov|m4v|webm|3gp|avi|mkv)$/i.test(file.name)) {
      busy("That doesn't look like a video", 'Pick a video file of one serve.', null, [{ label: 'Choose another', primary: true, onClick: () => els.file.click() }]);
      return;
    }
    const run = ++state.run;
    const stale = () => run !== state.run;
    pause();
    if (state.url) URL.revokeObjectURL(state.url);
    state.url = URL.createObjectURL(file);
    state.source = 'yours'; state.name = file.name; state.hand = 'auto'; state.res = null;
    els.srcText.textContent = 'Your video · stays on this device';
    els.credit.textContent = '';
    clearResults();
    busy('Opening your video', 'Your video stays on this device. Nothing is uploaded.', 0);
    try { await loadVideo(state.url); } catch (e) {
      if (stale()) return;
      busy("This video won't open in your browser", 'Try a different clip, or record it again with the normal camera app (MP4 or MOV).', null,
        [{ label: 'Choose another', primary: true, onClick: () => els.file.click() }]);
      return;
    }
    if (stale()) return;
    setStageShape();
    // Long clips: we analyse the first 12 s. Say so in every progress message so it isn't lost.
    const longNote = els.video.duration > Pose.MAX_SECONDS + 0.5
      ? ` Your clip is ${Math.round(els.video.duration)} s long, so we'll look at the first ${Pose.MAX_SECONDS} s.` : '';
    const cancel = [{ label: 'Cancel', onClick: () => {
      state.run++;
      busy('Cancelled', 'Pick another video, or watch the demo serve.', null, [{ label: 'Choose a video', primary: true, onClick: () => els.file.click() }]);
    } }];
    busy('Loading the pose model', 'The first time this downloads about 21 MB, so Wi-Fi is best. After that it is saved on this device.' + longNote, 0.02, cancel);
    let lmk;
    try { lmk = await Pose.getLandmarker(); } catch (e) {
      if (stale()) return;
      busy("Couldn't load the pose model", 'Check your internet connection and try again. (The model downloads once; your video is never sent anywhere.)', null,
        [{ label: 'Try again', primary: true, onClick: () => analyzeFile(file) }]);
      return;
    }
    if (stale()) { if (lmk.close) lmk.close(); return; }
    try {
      const t0 = performance.now();
      const out = await Pose.extractFrames(els.video, lmk, (k, total, p) => {
        if (stale()) return;
        const left = p > 0.05 ? Math.max(1, Math.round(((performance.now() - t0) / p) * (1 - p) / 1000)) : null;
        busy('Finding body points', `Frame ${k} of ${total}${left ? ` · about ${left} s left` : ''}. This all happens on your device.` + longNote, 0.05 + 0.9 * p, cancel);
      }, stale);
      if (stale()) return;
      state.frames = out.frames;
    } catch (e) {
      if (stale()) return;
      busy('Something went wrong reading the video', 'Try the clip again, or record it with the normal camera app (MP4 or MOV).', null, [{ label: 'Choose another', primary: true, onClick: () => els.file.click() }]);
      return;
    } finally {
      // Free the model's memory (several MB, plus GPU buffers) whether we finished, failed or were cancelled.
      if (lmk.close) { try { lmk.close(); } catch (e) { /* already closed */ } }
    }
    analyzeAndShow();
  }

  /* ------------------------------------------------------------ analysis */
  function analyzeAndShow() {
    const res = FS.analyze(state.frames, { hand: state.hand });
    state.res = res;
    if (!res.ok) {
      clearResults();
      if (res.reason === 'wrong-hand') {
        const h = res.suggestHand === 'left' ? 'Left' : 'Right';
        busy(`This looks like a ${h.toLowerCase()}-handed serve`, res.message, null, [
          { label: `Use ${h}-handed`, primary: true, onClick: () => { state.hand = 'auto'; analyzeAndShow(); } },
          { label: 'Try another video', onClick: () => els.file.click() },
        ]);
        return;
      }
      const acts = [{ label: 'Try another video', primary: true, onClick: () => els.file.click() }, { label: 'How to film', href: '#film', onClick: () => idle() }];
      busy(res.reason === 'no-body' ? 'We need to see the whole body' : "We couldn't find a serve", res.message, null, acts);
      return;
    }
    idle();
    renderSide();
    renderTimeline();
    renderStrip();
    const ph = phaseMap();
    seek(Math.max(0, ph.ready - 0.3));
    state.loop = [Math.max(0, ph.ready - 0.5), Math.min(els.video.duration || 1e9, ph.finish + 0.7)];
    if (state.source === 'demo') play();
  }
  const phaseMap = () => Object.fromEntries(state.res.phases.map((p) => [p.key, p.t]));

  /* ------------------------------------------------------------ results panel */
  const LEVEL = (s) => (s >= 80 ? ['Strong serve', 'Your serve has the shape of a strong player\'s. Keep it up.'] : s >= 60 ? ['Solid base', 'The main pieces are there. One fix will make a big difference.'] : s >= 40 ? ['Getting there', 'Some parts are working. Work on one fix at a time.'] : ['Just starting', 'Everyone starts here. Begin with the first fix below.']);
  const COLOR = { great: 'var(--great)', good: 'var(--good)', focus: 'var(--focus)' };
  const PHASE_OF = { knees: 'trophy', toss: 'trophy', trophy: 'trophy', reach: 'contact', legs: 'contact', finish: 'finish' };

  function ring(score) {
    const r = 46, c = 2 * Math.PI * r, k = Math.max(0, Math.min(100, score)) / 100;
    const col = score >= 80 ? COLOR.great : score >= 55 ? COLOR.good : COLOR.focus;
    return `<div class="ring"><svg viewBox="0 0 112 112"><circle cx="56" cy="56" r="${r}" fill="none" stroke="#e9edf2" stroke-width="11"/><circle cx="56" cy="56" r="${r}" fill="none" stroke="${col}" stroke-width="11" stroke-linecap="round" stroke-dasharray="${(c * k).toFixed(1)} ${c.toFixed(1)}"/></svg><div class="num"><div><b>${score}</b><small>out of 100</small></div></div></div>`;
  }

  function renderSide() {
    const res = state.res;
    const [lvl, blurb] = LEVEL(res.overall);
    const top = res.focus[0], second = res.focus[1];
    const handSel = `<select id="handSel" aria-label="Racket hand"><option value="auto"${state.hand === 'auto' ? ' selected' : ''}>${res.hand === 'left' ? 'Left' : 'Right'}-handed (auto)</option><option value="right"${state.hand === 'right' ? ' selected' : ''}>Right-handed</option><option value="left"${state.hand === 'left' ? ' selected' : ''}>Left-handed</option></select>`;
    let html = `<div class="card score-card">${ring(res.overall)}<div><h2>${lvl}</h2><p>${blurb}</p><div class="meta"><span>${handSel}</span>${res.view && res.view.label ? `<span>${esc(res.view.label)}</span>` : ''}</div></div></div>`;

    if (top) {
      const good = top.status !== 'focus';
      html += `<div class="card fix${good ? ' good' : ''}"><div class="kicker">${good ? 'Next step' : 'Fix this first'} · ${esc(top.name)}</div>
        <h3>${esc(top.tip)}</h3>
        <div class="drill"><b>Drill:</b> ${esc(top.drill)}</div>
        <div class="row"><button class="btn" data-show="${top.key}">Show me on the video</button>${second ? `<button class="btn ghost" data-next="${second.key}">Then: ${esc(second.name)}</button>` : ''}</div></div>`;
    }
    if (res.strength) html += `<div class="card note info"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2l3 6.5 7 .9-5.1 4.8 1.3 7-6.2-3.5-6.2 3.5 1.3-7L2 9.4l7-.9z"/></svg><div><b>What's working:</b> ${esc(res.strength.name)} (${res.strength.score}/100). ${esc(res.strength.detail)}.</div></div>`;

    html += `<div class="card checks"><h3>Six checks</h3>` + res.checks.map((c) => `
      <button class="check" data-check="${c.key}">
        <span class="name">${esc(c.name)}</span><span class="val s-${c.status}">${c.score == null ? 'n/a' : c.score}</span>
        <span class="bar"><span class="bg-${c.status}" style="width:${c.score == null ? 0 : Math.max(3, c.score)}%"></span></span>
        <span class="detail">${esc(c.detail)}</span>
        <span class="pro">${esc(c.pro)}</span>
      </button>`).join('') + `</div>`;
    for (const w of res.warnings) html += `<div class="card note"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18h.01"/></svg><div>${esc(w)}</div></div>`;
    els.side.innerHTML = html;

    els.side.querySelectorAll('[data-check]').forEach((b) => b.addEventListener('click', () => focusCheck(b.dataset.check)));
    els.side.querySelectorAll('[data-show]').forEach((b) => b.addEventListener('click', () => { focusCheck(b.dataset.show); els.stage.scrollIntoView({ behavior: 'smooth', block: 'center' }); }));
    els.side.querySelectorAll('[data-next]').forEach((b) => b.addEventListener('click', () => focusCheck(b.dataset.next)));
    const hs = $('handSel');
    hs && hs.addEventListener('change', () => { state.hand = hs.value; pause(); analyzeAndShow(); });
  }

  function focusCheck(key) {
    const c = state.res.checks.find((x) => x.key === key);
    if (!c) return;
    state.focus = key;
    els.side.querySelectorAll('.check').forEach((b) => b.classList.toggle('cur', b.dataset.check === key));
    pause();
    seek(phaseMap()[c.phase || PHASE_OF[key]]);
  }

  function clearResults() {
    els.side.innerHTML = `<div class="card note info"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16h.01"/></svg><div>Results will show up here.</div></div>`;
    els.marks.innerHTML = ''; els.strip.innerHTML = ''; els.serveSpan.style.width = '0';
    ctx.clearRect(0, 0, els.cv.width, els.cv.height);
  }

  /* ------------------------------------------------------------ timeline */
  const dur = () => els.video.duration || (state.frames ? state.frames[state.frames.length - 1].t : 1);
  function renderTimeline() {
    const d = dur(), ph = phaseMap();
    els.marks.innerHTML = state.res.phases.filter((p) => p.key !== 'ready').map((p) =>
      `<button class="mk" data-t="${p.t}" data-k="${p.key}" style="left:${(p.t / d) * 100}%">${p.label}</button>`).join('');
    // Spread labels that are too close
    const mk = [...els.marks.children], W = els.timeline.clientWidth || 600;
    for (let i = 1; i < mk.length; i++) {
      const a = parseFloat(mk[i - 1].style.left), b = parseFloat(mk[i].style.left);
      const minGap = (58 / W) * 100;
      if (b - a < minGap) mk[i].style.left = `${a + minGap}%`;
    }
    // keep the last labels inside the bar, pushing earlier ones left if needed
    const maxL = 100 - (30 / W) * 100;
    for (let i = mk.length - 1; i >= 0; i--) {
      const lim = i === mk.length - 1 ? maxL : parseFloat(mk[i + 1].style.left) - (58 / W) * 100;
      if (parseFloat(mk[i].style.left) > lim) mk[i].style.left = `${lim}%`;
    }
    mk.forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); pause(); seek(parseFloat(b.dataset.t)); }));
    els.serveSpan.style.left = `${(ph.ready / d) * 100}%`;
    els.serveSpan.style.width = `${((ph.finish - ph.ready) / d) * 100}%`;
  }
  function scrubTo(clientX) {
    const r = els.timeline.getBoundingClientRect();
    seek(Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * dur());
  }
  let dragging = false;
  els.timeline.addEventListener('pointerdown', (e) => { if (!state.res) return; dragging = true; pause(); els.timeline.setPointerCapture(e.pointerId); scrubTo(e.clientX); });
  els.timeline.addEventListener('pointermove', (e) => { if (dragging) scrubTo(e.clientX); });
  els.timeline.addEventListener('pointerup', () => { dragging = false; });
  els.timeline.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight') { step(1); e.preventDefault(); }
    if (e.key === 'ArrowLeft') { step(-1); e.preventDefault(); }
  });

  /* ------------------------------------------------------------ key-frame strip */
  async function renderStrip() {
    const res = state.res, v = els.video;
    els.strip.innerHTML = res.phases.map((p) => `<button class="kf" data-k="${p.key}" data-t="${p.t}" aria-label="Jump to ${p.label}"><canvas width="240" height="180"></canvas><span>${p.label}</span></button>`).join('');
    els.strip.querySelectorAll('.kf').forEach((b) => b.addEventListener('click', () => { pause(); seek(parseFloat(b.dataset.t)); }));
    // Grab each key frame with a hidden copy of the video so the main player isn't disturbed.
    const tmp = document.createElement('video');
    tmp.muted = true; tmp.playsInline = true; tmp.preload = 'auto';
    tmp.style.cssText = 'position:fixed;left:-9999px;top:0;width:320px;height:240px;opacity:0;pointer-events:none';
    document.body.appendChild(tmp);
    tmp.src = v.currentSrc || v.src;
    try {
      await new Promise((ok, bad) => { tmp.addEventListener('loadeddata', ok, { once: true }); tmp.addEventListener('error', bad, { once: true }); });
    } catch (e) { tmp.remove(); return; }
    const myRes = res;
    for (const b of els.strip.querySelectorAll('.kf')) {
      if (state.res !== myRes) { tmp.remove(); return; }
      const t = parseFloat(b.dataset.t);
      try { await Pose.seekVideo(tmp, Math.min(t, (tmp.duration || t) - 0.001)); } catch (e) { break; }
      await Promise.race([new Promise((r) => (tmp.requestVideoFrameCallback ? tmp.requestVideoFrameCallback(() => r()) : r())), new Promise((r) => setTimeout(r, 250))]);
      const cv = b.querySelector('canvas'), c2 = cv.getContext('2d');
      // crop around the player
      const lm = OV.poseAt(res.frames, t), asp = tmp.videoWidth / tmp.videoHeight;
      const xs = lm.map((q) => q.x / asp), ys = lm.map((q) => q.y);
      const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
      const hFrac = Math.min(1, Math.max(0.45, (Math.max(...ys) - Math.min(...ys)) * 1.5));
      const sh = hFrac * tmp.videoHeight, sw = Math.min(tmp.videoWidth, sh * 4 / 3);
      const sx = Math.max(0, Math.min(tmp.videoWidth - sw, cx * tmp.videoWidth - sw / 2));
      const sy = Math.max(0, Math.min(tmp.videoHeight - sh, cy * tmp.videoHeight - sh / 2));
      c2.drawImage(tmp, sx, sy, sw, sh, 0, 0, cv.width, cv.height);
      // overlay in the cropped coordinates
      c2.save();
      const scale = cv.height / sh;
      c2.translate(-sx * scale, -sy * scale);
      const fullW = tmp.videoWidth * scale, fullH = tmp.videoHeight * scale;
      OV.draw(c2, { w: fullW, h: fullH }, { w: tmp.videoWidth, h: tmp.videoHeight }, res, t, { skeleton: true, angles: false, path: false, keep: true });
      c2.restore();
    }
    tmp.removeAttribute('src'); tmp.load(); tmp.remove();
  }

  /* ------------------------------------------------------------ playback */
  function seek(t) {
    if (!Number.isFinite(t)) return;
    els.video.currentTime = Math.max(0, Math.min(dur() - 0.001, t));
    paint();
  }
  function step(dir) { pause(); seek(els.video.currentTime + dir / 30); }
  function play() {
    if (!state.res) return;
    const v = els.video;
    if (state.loop && (v.currentTime < state.loop[0] || v.currentTime >= state.loop[1] - 0.02)) v.currentTime = state.loop[0];
    v.playbackRate = state.speed;
    const p = v.play(); if (p && p.catch) p.catch(() => {});
    els.play.classList.add('playing');
    els.play.setAttribute('aria-label', 'Pause');
  }
  function pause() {
    els.video.pause();
    els.play.classList.remove('playing');
    els.play.setAttribute('aria-label', 'Play');
  }
  els.play.addEventListener('click', () => (els.video.paused ? play() : pause()));
  els.back.addEventListener('click', () => step(-1));
  els.fwd.addEventListener('click', () => step(1));
  els.speed.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    state.speed = parseFloat(b.dataset.v); els.video.playbackRate = state.speed;
    els.speed.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  });
  for (const [btn, key] of [[els.tSkel, 'skeleton'], [els.tAng, 'angles'], [els.tPath, 'path']]) {
    btn.addEventListener('click', () => { state.show[key] = !state.show[key]; btn.setAttribute('aria-pressed', String(state.show[key])); paint(); });
  }
  document.addEventListener('keydown', (e) => {
    if (e.target.closest && e.target.closest('input, select, textarea')) return;
    if (e.key === ' ' && state.res) { e.preventDefault(); els.video.paused ? play() : pause(); }
    if (e.key === '.' || e.key === 'ArrowRight' && e.target === document.body) step(1);
    if (e.key === ',' || e.key === 'ArrowLeft' && e.target === document.body) step(-1);
  });

  /* ------------------------------------------------------------ paint loop */
  function paint() {
    if (!state.box) fitCanvas();
    const v = els.video, t = v.currentTime || 0, d = dur();
    els.fill.style.width = `${(t / d) * 100}%`;
    els.head.style.left = `${(t / d) * 100}%`;
    els.timeline.setAttribute('aria-valuenow', String(Math.round((t / d) * 100)));
    els.time.textContent = `${t.toFixed(2)} s`;
    if (!state.res || !state.res.ok) return;
    OV.draw(ctx, state.box, { w: v.videoWidth || 16, h: v.videoHeight || 9 }, state.res, t, state.show);
    const p = OV.phaseAt(state.res, t);
    if (p.key !== state.lastPhase) {
      els.phaseTag.textContent = p.label;
      els.phaseTag.classList.add('flash');
      setTimeout(() => els.phaseTag.classList.remove('flash'), 380);
      state.lastPhase = p.key;
      els.marks.querySelectorAll('.mk').forEach((m) => m.classList.toggle('cur', m.dataset.k === p.key));
      els.strip.querySelectorAll('.kf').forEach((m) => m.classList.toggle('cur', m.dataset.k === p.key));
    }
    if (!v.paused && state.loop && t >= state.loop[1]) { v.currentTime = state.loop[0]; }
  }
  (function frameLoop() {
    if (!els.video.paused || dragging) paint();
    requestAnimationFrame(frameLoop);
  })();
  els.video.addEventListener('seeked', paint);

  /* ------------------------------------------------------------ inputs */
  els.file.addEventListener('change', () => { const f = els.file.files[0]; els.file.value = ''; analyzeFile(f); });
  els.demoBtn.addEventListener('click', () => { pause(); loadDemo(); });
  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) { dragDepth++; els.drop.classList.add('on'); } });
  window.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) els.drop.classList.remove('on'); });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => { e.preventDefault(); dragDepth = 0; els.drop.classList.remove('on'); const f = e.dataTransfer.files[0]; if (f) analyzeFile(f); });

  // Test hook: tools and automated checks can feed landmarks straight in.
  window.FirstServeApp = { state, analyzeAndShow, loadDemo, analyzeFile, seek, play, pause };

  // Offline support: the service worker (site/sw.js) keeps the app and model on this device
  // after the first analysis. It only exists on the built website, so a failure is ignored.
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }

  fitCanvas();
  clearResults();
  loadDemo();
})();
