/* ==========================================================================
   First Serve — app: video player with the analysis drawn on top, results.
   Depends on window.FirstServe (engine), FSPose (MediaPipe), FSOverlay (drawing).
   ========================================================================== */
(function () {
  'use strict';
  const FS = window.FirstServe, Pose = window.FSPose, OV = window.FSOverlay, DRAW = window.FSDraw;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  const els = {
    stage: $('stage'), video: $('video'), cv: $('cv'), phaseTag: $('phaseTag'), srcText: $('srcText'),
    busy: $('busy'), busyTitle: $('busyTitle'), busyText: $('busyText'), busyFill: $('busyFill'), busyActs: $('busyActs'),
    play: $('play'), back: $('back'), fwd: $('fwd'), speed: $('speed'), time: $('time'),
    tSkel: $('tSkel'), tAng: $('tAng'), tPath: $('tPath'),
    timeline: $('timeline'), fill: $('fill'), head: $('head'), marks: $('marks'), serveSpan: $('serveSpan'),
    strip: $('strip'), side: $('side'), tPro: $('tPro'),
    hud: $('hud'), hudHand: $('hudHand'), hudElbow: $('hudElbow'), hudKnee: $('hudKnee'), pip: $('pip'), pipCv: $('pipCv'),
    graphCard: $('graphCard'), graph: $('graph'), graphCv: $('graphCv'), readout: $('readout'), rhythm: $('rhythm'), file: $('file'), demoBtn: $('demoBtn'), credit: $('credit'), drop: $('drop'),
  };
  const ctx = els.cv.getContext('2d');

  const state = {
    res: null, frames: null, source: 'demo', name: '', hand: 'auto', speed: 0.5,
    show: { skeleton: true, angles: true, path: true, pro: false }, tab: 'coach', tel: null, focus: null, lastPhase: null, loop: null, url: null,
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
    state.tel = FS.telemetry(res);
    state.lastPhase = null;
    renderSide();
    renderTimeline();
    renderStrip();
    renderGraph();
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
    if (score == null) return `<div class="ring"><svg viewBox="0 0 112 112"><circle cx="56" cy="56" r="46" fill="none" stroke="#e9edf2" stroke-width="11"/></svg><div class="num"><div><b>–</b><small>no score</small></div></div></div>`;
    const r = 46, c = 2 * Math.PI * r, k = Math.max(0, Math.min(100, score)) / 100;
    const col = score >= 80 ? COLOR.great : score >= 55 ? COLOR.good : COLOR.focus;
    return `<div class="ring"><svg viewBox="0 0 112 112"><circle cx="56" cy="56" r="${r}" fill="none" stroke="#e9edf2" stroke-width="11"/><circle cx="56" cy="56" r="${r}" fill="none" stroke="${col}" stroke-width="11" stroke-linecap="round" stroke-dasharray="${(c * k).toFixed(1)} ${c.toFixed(1)}"/></svg><div class="num"><div><b>${score}</b><small>out of 100</small></div></div></div>`;
  }

  function renderSide() {
    const res = state.res;
    // No overall number when the camera caught less than half of what the score needs.
    const [lvl, blurb] = res.overall == null ? ['Not enough in view to score', 'We could only see part of this serve. The checks we could see are below.'] : LEVEL(res.overall);
    const scored = res.checks.filter((c) => c.score != null), goodN = scored.filter((c) => c.status !== 'focus').length;
    const handSel = `<select id="handSel" aria-label="Racket hand"><option value="auto"${state.hand === 'auto' ? ' selected' : ''}>${res.hand === 'left' ? 'Left' : 'Right'}-handed (auto)</option><option value="right"${state.hand === 'right' ? ' selected' : ''}>Right-handed</option><option value="left"${state.hand === 'left' ? ' selected' : ''}>Left-handed</option></select>`;
    let html = `<div class="card score-card">${ring(res.overall)}<div><h2>${lvl}</h2><p>${blurb}</p><div class="summary-line">${goodN} of ${scored.length} checks look good${scored.length < 6 ? ` · ${6 - scored.length} skipped` : ''}</div><div class="meta"><span>${handSel}</span>${res.view && res.view.label ? `<span>${esc(res.view.label)}</span>` : ''}</div></div></div>`;
    html += `<div class="tabs" role="tablist" aria-label="Results view"><button role="tab" id="tabCoach" aria-selected="${state.tab === 'coach'}" aria-controls="tabPanel">Your fix</button><button role="tab" id="tabData" aria-selected="${state.tab === 'data'}" aria-controls="tabPanel">Full breakdown</button></div>`;
    html += `<div id="tabPanel" role="tabpanel" style="display:grid;gap:16px">${state.tab === 'data' ? breakdownHTML(res) : coachHTML(res)}</div>`;
    for (const w of res.warnings) html += `<div class="card note"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18h.01"/></svg><div>${esc(w)}</div></div>`;
    html += `<div class="card note info"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16h.01"/></svg><div>Guidance from a camera, not a coach. Targets come from motion-capture studies of trained players from age 9 to adult, plus common coaching advice. The app itself hasn't been tested on kids' videos yet.</div></div>`;
    els.side.innerHTML = html;

    els.side.querySelectorAll('[data-check]').forEach((b) => b.addEventListener('click', () => focusCheck(b.dataset.check)));
    els.side.querySelectorAll('[data-show]').forEach((b) => b.addEventListener('click', () => { focusCheck(b.dataset.show); els.stage.scrollIntoView({ behavior: 'smooth', block: 'center' }); }));
    els.side.querySelectorAll('[data-next]').forEach((b) => b.addEventListener('click', () => focusCheck(b.dataset.next)));
    for (const [id, tab] of [['tabCoach', 'coach'], ['tabData', 'data']]) {
      const b = $(id);
      b.addEventListener('click', () => { if (state.tab !== tab) { state.tab = tab; renderSide(); $(id).focus(); } });
    }
    const hs = $('handSel');
    hs && hs.addEventListener('change', () => { state.hand = hs.value; pause(); analyzeAndShow(); });
  }

  // Shown under every drill. Sources in docs/coaching-evidence.md.
  const SAFETY = 'Warm up first and make sure nobody is near your swing. If your shoulder, elbow, back or anything else hurts, stop and tell a grown-up.';
  // The kid view: one fix, one drill, one thing that's working, then the six checks.
  function coachHTML(res) {
    const top = res.focus[0], second = res.focus[1];
    let html = '';
    if (top) {
      const good = top.status !== 'focus';
      html += `<div class="card fix${good ? ' good' : ''}"><div class="kicker">${good ? 'Next step' : 'Fix this first'} · ${esc(top.name)}</div>
        <h3>${esc(top.tip)}</h3>
        <div class="drill"><b>Drill:</b> ${esc(top.drill)}</div>
        <div class="safe"><b>Stay safe:</b> ${esc(SAFETY)}</div>
        <div class="row"><button class="btn" data-show="${top.key}">Show me on the video</button>${second ? `<button class="btn ghost" data-next="${second.key}">Then: ${esc(second.name)}</button>` : ''}</div></div>`;
    }
    if (res.strength) html += `<div class="card note info"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2l3 6.5 7 .9-5.1 4.8 1.3 7-6.2-3.5-6.2 3.5 1.3-7L2 9.4l7-.9z"/></svg><div><b>What's working:</b> ${esc(res.strength.name)} (${res.strength.score}/100). ${esc(res.strength.detail)}.</div></div>`;
    html += `<div class="card checks"><h3>Six checks</h3>` + res.checks.map((c) => `
      <button class="check" data-check="${c.key}">
        <span class="name">${esc(c.name)}</span><span class="val s-${c.status}">${c.score == null ? 'n/a' : c.score}</span>
        <span class="bar"><span class="bg-${c.status}" style="width:${c.score == null ? 0 : Math.max(3, c.score)}%"></span></span>
        <span class="detail">${esc(c.detail)}${c.partial ? ' · part of this check was hidden, so it counts half' : ''}</span>
        <span class="pro">${esc(c.pro)}</span>
      </button>`).join('') + `</div>`;
    return html;
  }

  // The coach view: a six-way shape of the serve, then every measurement on a beginner → pro scale.
  const SHORT = { knees: 'Knees', toss: 'Toss', trophy: 'Trophy', reach: 'Reach', legs: 'Legs', finish: 'Finish' };
  const STATUS_WORD = { great: 'Great', good: 'Good', focus: 'Fix', unknown: 'Skipped' };
  function radarSVG(res) {
    const W = 340, Hh = 270, cx = W / 2, cy = Hh / 2 + 4, R = 92, n = res.checks.length;
    const pt = (i, k) => { const a = -Math.PI / 2 + (i * 2 * Math.PI) / n; return [cx + Math.cos(a) * R * k, cy + Math.sin(a) * R * k]; };
    const poly = (k) => res.checks.map((_, i) => pt(i, k).map((v) => v.toFixed(1)).join(',')).join(' ');
    let g = '';
    for (const k of [0.25, 0.5, 0.75]) g += `<polygon points="${poly(k)}" fill="none" stroke="#e3e8ef"/>`;
    g += `<polygon points="${poly(0.8)}" fill="rgba(16,163,107,.06)" stroke="none"/>`;
    g += `<polygon points="${poly(1)}" fill="none" stroke="#10a36b" stroke-width="2" stroke-dasharray="5 4"/>`;
    res.checks.forEach((_, i) => { const [x, y] = pt(i, 1); g += `<line x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="#e3e8ef"/>`; });
    // Skipped checks are left out of the shape rather than drawn as zero.
    const you = res.checks.map((c, i) => pt(i, c.score == null ? 0 : Math.max(0.04, c.score / 100)));
    g += `<polygon points="${you.filter((_, i) => res.checks[i].score != null).map((p) => p.map((v) => v.toFixed(1)).join(',')).join(' ')}" fill="rgba(217,242,74,.45)" stroke="#0b1726" stroke-width="2.5" stroke-linejoin="round"/>`;
    res.checks.forEach((c, i) => {
      if (c.score != null) g += `<circle cx="${you[i][0].toFixed(1)}" cy="${you[i][1].toFixed(1)}" r="4.5" fill="#0b1726" stroke="#fff" stroke-width="2"/>`;
      const [x, y] = pt(i, 1.24), anchor = Math.abs(x - cx) < 8 ? 'middle' : x > cx ? 'start' : 'end';
      const col = c.score == null ? '#8a94a3' : c.status === 'great' ? '#10a36b' : c.status === 'good' ? '#b07400' : '#e0483b';
      g += `<text x="${x.toFixed(1)}" y="${(y - 2).toFixed(1)}" text-anchor="${anchor}" font-size="12.5" font-weight="700" fill="#33445a">${SHORT[c.key] || esc(c.name)}</text>`;
      g += `<text x="${x.toFixed(1)}" y="${(y + 13).toFixed(1)}" text-anchor="${anchor}" font-size="13" font-weight="800" fill="${col}">${c.score == null ? 'n/a' : c.score}</text>`;
    });
    return `<svg viewBox="0 0 ${W} ${Hh}" role="img" aria-label="Shape of your serve across six checks compared with a pro">${g}</svg>`;
  }
  function gaugeHTML(gv) {
    const lo0 = Math.min(gv.bad, gv.good), hi0 = Math.max(gv.bad, gv.good), span = hi0 - lo0;
    let lo = lo0 - span * 0.45, hi = hi0 + span * 0.45;
    if (gv.pro != null) { lo = Math.min(lo, gv.pro - span * 0.1); hi = Math.max(hi, gv.pro + span * 0.1); }
    const rev = !!gv.lowerIsBetter;                       // draw "better" on the right, always
    const pos = (v) => { const k = (Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo); return (rev ? 1 - k : k) * 100; };
    const a = pos(gv.bad), b = pos(gv.good);
    const fmt = (v) => gv.unit === '×' ? `${v.toFixed(2)}×` : gv.unit === '%' ? `${gv.signed && v > 0 ? '+' : ''}${Math.round(v)}%` : `${Math.round(v)}°`;
    const off = gv.value < lo || gv.value > hi;
    return `<div class="gauge"><div class="gl"><span>${esc(gv.label)}</span><b>${fmt(gv.value)}${off ? (((gv.value > hi) !== rev) ? ' ›' : ' ‹') : ''}</b></div>
      <div class="gb${rev ? ' rev' : ''}"><span class="z z1" style="left:0;width:${a}%"></span><span class="z z2" style="left:${a}%;width:${b - a}%"></span><span class="z z3" style="left:${b}%;right:0"></span>
      ${gv.pro != null ? `<span class="pro" data-l="PRO ${fmt(gv.pro)}" style="left:${pos(gv.pro)}%"></span>` : ''}<span class="you" style="left:${pos(gv.value)}%"></span></div>
      <div class="ends"><span>Starting out</span><span>${gv.pro != null ? '' : `Target ${fmt(gv.good)}+`}</span><span>Strong serve</span></div></div>`;
  }
  function breakdownHTML(res) {
    let html = `<div class="card radar-card"><div class="card-h"><h3>Serve shape</h3></div>${radarSVG(res)}<div class="radar-key"><span><i style="border-color:#0b1726"></i>You</span><span><i style="border-color:#10a36b;border-top-style:dashed"></i>Strong serve (100)</span></div></div>`;
    html += `<div class="card">` + res.checks.map((c) => `<section class="gcheck">
      <header><b>${esc(c.name)}</b><span class="lvl s-${c.status}">${STATUS_WORD[c.status]}</span><span class="grow"></span><span class="val s-${c.status}">${c.score == null ? 'n/a' : `${c.score}<small style="color:var(--muted);font-weight:600">/100</small>`}</span></header>
      ${c.gauges && c.gauges.length ? c.gauges.map(gaugeHTML).join('') : `<div class="skip">${esc(c.detail)}</div>`}
    </section>`).join('') + `</div>`;
    return html;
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
    els.graphCard.hidden = true; els.pip.hidden = true; state.tel = null;
    for (const e of [els.hudHand, els.hudElbow, els.hudKnee]) e.textContent = '–';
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
    const m = res.metrics, ck = Object.fromEntries(res.checks.map((c) => [c.key, c]));
    const cap = {
      toss: ck.toss.partial || ck.toss.score == null ? '' : `${Math.round(m.tossElbow)}°`,
      trophy: ck.knees.score != null && !res.kneeHidden ? `Knee ${Math.round(m.kneeAngle)}°` : ck.trophy.score != null ? `Tilt ${Math.round(m.shoulderTilt)}°` : '',
      contact: ck.reach.score != null ? `${m.impactHeight.toFixed(2)}×` : '',
      finish: ck.finish.score != null ? (m.finishDrop >= 0 ? 'Low' : 'High') : '',
    };
    els.strip.innerHTML = res.phases.map((p) => `<button class="kf" data-k="${p.key}" data-t="${p.t}" aria-label="Jump to ${p.label}"><canvas width="240" height="180"></canvas><span>${p.label}</span>${cap[p.key] ? `<small>${cap[p.key]}</small>` : ''}</button>`).join('');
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

  /* ------------------------------------------------------------ motion graph
     Two stacked panels, like a broadcast telemetry trace: heights (racket hand, toss
     hand, hips, in body heights) on top, angles (front knee, racket elbow) below.
     The traces are drawn once to an offscreen canvas; each frame only copies it and
     draws the playhead, so it stays cheap on slow phones. */
  const GC = { bg: '#0b1726', grid: 'rgba(255,255,255,0.08)', text: '#a9b6c7', hand: '#d9f24a', toss: '#5fd4ff', hip: '#ffffff', knee: '#ff9f5a', elbow: '#d9f24a', pro: '#3ddc97' };
  const graph = { layer: null, w: 0, h: 0, x0: 0, x1: 0, top: null, bot: null };
  function interp(arr, t) {
    const T = state.tel.t, n = T.length;
    if (!n) return null;
    if (t <= T[0]) return arr[0];
    if (t >= T[n - 1]) return arr[n - 1];
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (T[m] <= t) lo = m; else hi = m; }
    const a = arr[lo], b = arr[hi];
    if (a == null || b == null) return null;
    return a + (b - a) * ((t - T[lo]) / ((T[hi] - T[lo]) || 1));
  }
  function renderGraph() {
    const tel = state.tel;
    if (!tel || tel.t.length < 3) { els.graphCard.hidden = true; return; }
    els.graphCard.hidden = false;
    const r = els.graph.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(280, r.width), h = Math.max(180, r.height);
    els.graphCv.width = Math.round(w * dpr); els.graphCv.height = Math.round(h * dpr);
    const layer = document.createElement('canvas');
    layer.width = els.graphCv.width; layer.height = els.graphCv.height;
    const g = layer.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const padL = 44, padR = 12, padT = 22, gap = 18;
    const x0 = padL, x1 = w - padR, plotH = h - padT - 18 - gap;
    const top = { y0: padT, y1: padT + plotH * 0.58 }, bot = { y0: top.y1 + gap, y1: h - 18 };
    const legsOk = tel.knee.some((v) => v != null);
    const maxH = Math.max(1.8, ...tel.hand, ...tel.toss) + 0.05;
    top.lo = 0.3; top.hi = maxH;
    const angs = tel.elbow.concat(tel.knee).filter((v) => v != null);
    if (!angs.length) angs.push(90);
    bot.lo = Math.min(60, Math.floor((Math.min(...angs) - 8) / 10) * 10); bot.hi = 188;
    Object.assign(graph, { layer, w, h, x0, x1, top, bot, dpr });
    const X = (t) => x0 + ((t - tel.t0) / (tel.t1 - tel.t0)) * (x1 - x0);
    const Y = (p, v) => p.y1 - ((v - p.lo) / (p.hi - p.lo)) * (p.y1 - p.y0);
    graph.X = X; graph.Y = Y;

    g.fillStyle = GC.bg;
    if (g.roundRect) { g.beginPath(); g.roundRect(0, 0, w, h, 12); g.fill(); } else g.fillRect(0, 0, w, h);
    g.font = '600 10.5px system-ui, -apple-system, "Segoe UI", sans-serif';
    // phase bands + lines
    const ph = state.res.phases;
    const labels = [];
    ph.forEach((p, i) => {
      if (p.key === 'ready') return;
      const x = X(p.t);
      if (i % 2 === 0 && ph[i + 1]) { g.fillStyle = 'rgba(255,255,255,0.025)'; g.fillRect(x, top.y0, X(ph[i + 1].t) - x, bot.y1 - top.y0); }
      g.strokeStyle = p.key === 'contact' ? 'rgba(217,242,74,0.55)' : 'rgba(255,255,255,0.18)'; g.lineWidth = 1;
      g.beginPath(); g.moveTo(x, top.y0 - 4); g.lineTo(x, bot.y1); g.stroke();
      labels.push({ p, x, w: g.measureText(p.label.toUpperCase()).width + 8 });
    });
    // Close phases (trophy and drop are often a few frames apart): nudge labels apart, keep them inside.
    for (let i = 1; i < labels.length; i++) labels[i].x = Math.max(labels[i].x, labels[i - 1].x + (labels[i - 1].w + labels[i].w) / 2);
    for (let i = labels.length - 1; i >= 0; i--) {
      const lim = i === labels.length - 1 ? x1 - labels[i].w / 2 : labels[i + 1].x - (labels[i + 1].w + labels[i].w) / 2;
      labels[i].x = Math.max(x0 + labels[i].w / 2, Math.min(labels[i].x, lim));
    }
    g.textAlign = 'center';
    for (const l of labels) { g.fillStyle = l.p.key === 'contact' ? GC.hand : GC.text; g.fillText(l.p.label.toUpperCase(), l.x, 13); }
    // grids + axis labels
    g.textAlign = 'right';
    for (const v of [0.5, 1, 1.5]) if (v > top.lo && v < top.hi) {
      g.strokeStyle = GC.grid; g.beginPath(); g.moveTo(x0, Y(top, v)); g.lineTo(x1, Y(top, v)); g.stroke();
      g.fillStyle = GC.text; g.fillText(`${v.toFixed(1)}×`, x0 - 6, Y(top, v) + 3.5);
    }
    for (const v of [90, 135, 180]) {
      g.strokeStyle = GC.grid; g.beginPath(); g.moveTo(x0, Y(bot, v)); g.lineTo(x1, Y(bot, v)); g.stroke();
      g.fillStyle = GC.text; g.fillText(`${v}°`, x0 - 6, Y(bot, v) + 3.5);
    }
    g.save(); g.translate(11, (top.y0 + top.y1) / 2); g.rotate(-Math.PI / 2); g.textAlign = 'center'; g.fillText('HEIGHT', 0, 0); g.restore();
    g.save(); g.translate(11, (bot.y0 + bot.y1) / 2); g.rotate(-Math.PI / 2); g.textAlign = 'center'; g.fillText('ANGLE', 0, 0); g.restore();
    // pro references
    const ref = (p, v, label) => {
      g.setLineDash([5, 4]); g.strokeStyle = GC.pro; g.globalAlpha = 0.7; g.lineWidth = 1.2;
      g.beginPath(); g.moveTo(x0, Y(p, v)); g.lineTo(x1, Y(p, v)); g.stroke(); g.setLineDash([]); g.globalAlpha = 1;
      g.fillStyle = GC.pro; g.textAlign = 'left'; g.fillText(label, x0 + 4, Y(p, v) - 4);
    };
    const ck = Object.fromEntries(state.res.checks.map((c) => [c.key, c]));
    if (ck.reach.score != null) ref(top, 1.5, 'PRO CONTACT 1.5×');
    if (legsOk) ref(bot, 115, 'PRO KNEE AT TROPHY 115°');
    // traces
    const line = (p, arr, col, wdt, dash) => {
      g.strokeStyle = col; g.lineWidth = wdt; g.setLineDash(dash || []); g.lineJoin = 'round'; g.beginPath();
      let pen = false;
      arr.forEach((v, i) => { if (v == null) { pen = false; return; } const x = X(tel.t[i]), y = Y(p, v); if (pen) g.lineTo(x, y); else { g.moveTo(x, y); pen = true; } });
      g.stroke(); g.setLineDash([]);
    };
    line(top, tel.hip, GC.hip, 2, [2, 3]);
    line(top, tel.toss, GC.toss, 2.2);
    line(top, tel.hand, GC.hand, 3);
    if (legsOk) line(bot, tel.knee, GC.knee, 2.6);
    line(bot, tel.elbow, GC.elbow, 2, [6, 4]);
    // contact marker: the estimated ball height
    if (ck.reach.score != null) {
      const tc = state.res.phases.find((p) => p.key === 'contact').t, y = Y(top, state.res.metrics.impactHeight);
      g.fillStyle = GC.hand; g.beginPath(); g.arc(X(tc), y, 5, 0, Math.PI * 2); g.fill();
      g.strokeStyle = GC.bg; g.lineWidth = 2; g.stroke();
      g.fillStyle = '#fff'; g.textAlign = X(tc) > x1 - 90 ? 'right' : 'left'; g.font = '800 11px system-ui, -apple-system, "Segoe UI", sans-serif';
      g.fillText(`BALL ${state.res.metrics.impactHeight.toFixed(2)}×`, X(tc) + (g.textAlign === 'left' ? 9 : -9), y - 7);
    }
    renderRhythm();
    drawGraph(els.video.currentTime || 0);
  }
  function drawGraph(t) {
    if (!graph.layer || !state.tel || els.graphCard.hidden) return;
    const c = els.graphCv.getContext('2d');
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, els.graphCv.width, els.graphCv.height);
    c.drawImage(graph.layer, 0, 0);
    c.setTransform(graph.dpr, 0, 0, graph.dpr, 0, 0);
    const tel = state.tel, tt = Math.max(tel.t0, Math.min(tel.t1, t)), x = graph.X(tt);
    c.strokeStyle = 'rgba(255,255,255,0.85)'; c.lineWidth = 1.5;
    c.beginPath(); c.moveTo(x, graph.top.y0 - 4); c.lineTo(x, graph.bot.y1); c.stroke();
    const dot = (p, arr, col) => { const v = interp(arr, tt); if (v == null) return; c.fillStyle = col; c.strokeStyle = GC.bg; c.lineWidth = 2; c.beginPath(); c.arc(x, graph.Y(p, v), 4.5, 0, Math.PI * 2); c.fill(); c.stroke(); };
    dot(graph.top, tel.hand, GC.hand); dot(graph.top, tel.toss, GC.toss); dot(graph.top, tel.hip, GC.hip);
    dot(graph.bot, tel.knee, GC.knee); dot(graph.bot, tel.elbow, GC.elbow);
  }
  function graphSeek(clientX) {
    if (!state.tel) return;
    const r = els.graph.getBoundingClientRect(), k = (clientX - r.left - graph.x0) / (graph.x1 - graph.x0);
    seek(state.tel.t0 + Math.max(0, Math.min(1, k)) * (state.tel.t1 - state.tel.t0));
  }
  let gDrag = false;
  els.graph.addEventListener('pointerdown', (e) => { if (!state.res) return; gDrag = true; pause(); els.graph.setPointerCapture(e.pointerId); graphSeek(e.clientX); });
  els.graph.addEventListener('pointermove', (e) => { if (gDrag) graphSeek(e.clientX); });
  els.graph.addEventListener('pointerup', () => { gDrag = false; });
  window.addEventListener('resize', () => { if (state.res && state.res.ok) renderGraph(); });

  // Rhythm: how long each part took, next to the model serve's timing.
  function renderRhythm() {
    const you = state.res.tempo, mod = modelServe() && modelServe().res.tempo;
    if (!you) { els.rhythm.innerHTML = ''; return; }
    const tot = (x) => x.toss + x.swing + x.finish, max = Math.max(tot(you), mod ? tot(mod) : 0) || 1;
    const bar = (x) => `<div class="rbar" style="width:${(tot(x) / max) * 100}%">${[['r1', x.toss], ['r2', x.swing], ['r3', x.finish]].map(([c, v]) => `<span class="${c}" style="width:${(v / tot(x)) * 100}%" title="${v.toFixed(2)} s">${v / max >= 0.16 ? `${v.toFixed(2)} s` : ''}</span>`).join('')}</div>`;
    els.rhythm.innerHTML = `<h4>Rhythm</h4>
      <div class="rrow"><span>Your serve</span>${bar(you)}</div>
      ${mod ? `<div class="rrow"><span>Model serve</span>${bar(mod)}</div>` : ''}
      <p><span style="color:#3aa6d8;font-weight:800">■</span> Toss to trophy &nbsp; <span style="color:#0b1726;font-weight:800">■</span> Trophy to contact (the swing) &nbsp; <span style="color:#7a8aa0;font-weight:800">■</span> Contact to finish. Your swing took ${you.swing.toFixed(2)} s.</p>`;
  }

  /* ------------------------------------------------------------ live stats on the video */
  function paintLive(t) {
    const tel = state.tel;
    if (tel) {
      const hand = interp(tel.hand, t), elbow = interp(tel.elbow, t), knee = interp(tel.knee, t), toss = interp(tel.toss, t), hip = interp(tel.hip, t);
      const f2 = (v) => (v == null ? '–' : v.toFixed(2)), f0 = (v) => (v == null ? '–' : Math.round(v));
      els.hudHand.innerHTML = `${f2(hand)}<i>× height</i>`;
      els.hudElbow.innerHTML = elbow == null ? `n/a<i>wrong angle</i>` : `${f0(elbow)}<i>°</i>`;
      els.hudKnee.innerHTML = knee == null ? `n/a<i>leg hidden</i>` : `${f0(knee)}<i>°</i>`;
      els.readout.innerHTML = [
        ['Racket hand', GC.hand, `${f2(hand)}×`], ['Toss hand', GC.toss, `${f2(toss)}×`], ['Hips', '#8a94a3', `${f2(hip)}×`],
        ['Front knee', GC.knee, knee == null ? 'n/a' : `${f0(knee)}°`], ['Racket elbow', '#9bb000', elbow == null ? 'n/a' : `${f0(elbow)}°`],
      ].map(([n, c, v]) => `<span><i style="background:${c}"></i>${n} <b>${v}</b></span>`).join('');
      drawGraph(t);
    }
    paintModel(t);
  }

  /* ------------------------------------------------------------ model serve inset
     The research-based advanced sample (engine makeSample), played in step with the
     player: each of its phases lines up with the same phase in the player's clip, so
     the trophy shows next to the trophy and contact next to contact, whatever the speed. */
  let model = null;
  function modelServe() {
    if (model) return model;
    try {
      const smp = FS.makeSample('advanced');
      const res = FS.analyze(smp.frames, { hand: 'right' });
      if (res.ok) model = { smp, res, ph: Object.fromEntries(res.phases.map((p) => [p.key, p.t])) };
    } catch (e) { model = null; }
    return model;
  }
  function modelTime(t) {
    const m = modelServe(), keys = ['ready', 'toss', 'trophy', 'drop', 'contact', 'finish'];
    const you = phaseMap(), a = keys.map((k) => you[k]), b = keys.map((k) => m.ph[k]);
    const slow = state.res.slowMotion || 1;
    if (t <= a[0]) return b[0] - (a[0] - t) / slow;
    for (let i = 1; i < keys.length; i++) if (t <= a[i]) return b[i - 1] + ((t - a[i - 1]) / ((a[i] - a[i - 1]) || 1)) * (b[i] - b[i - 1]);
    return b[5] + (t - a[5]) / slow;
  }
  function paintModel(t) {
    const on = state.show.pro && state.res && state.res.ok && modelServe() && DRAW;
    els.pip.hidden = !on;
    if (!on) return;
    const cv = els.pipCv, r = els.pip.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = Math.round(r.width * dpr), Hh = Math.round(r.height * dpr);
    if (cv.width !== W || cv.height !== Hh) { cv.width = W; cv.height = Hh; }
    const c = cv.getContext('2d');
    c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, W, Hh);
    const m = model, fr = m.smp.frames, mt = Math.max(fr[0].t, Math.min(fr[fr.length - 1].t, modelTime(t)));
    const i = Math.min(fr.length - 1, Math.max(0, Math.round(mt / (fr[1].t - fr[0].t))));
    const f = fr[i];
    // fit: the body (1 body height) takes half the inset's height, feet near the bottom
    const s = (Hh * 0.54) / m.res.H, groundPx = Hh * 0.94;
    const midX = (fr[0].lm[27].x + fr[fr.length - 1].lm[27].x) / 2;
    const v = { x: W * 0.5 - midX * s, y: groundPx - m.res.groundY * s, s };
    c.save();
    if ((state.res.facing || 1) !== (m.res.facing || 1)) { c.translate(W, 0); c.scale(-1, 1); }
    c.strokeStyle = 'rgba(255,255,255,0.25)'; c.lineWidth = Math.max(1, dpr);
    c.beginPath(); c.moveTo(0, groundPx + 2 * dpr); c.lineTo(W, groundPx + 2 * dpr); c.stroke();
    DRAW.body(c, v, f, { hand: 'right', racket: f.racket, groundPx, bodyScale: m.res.H });
    if (f.ball) DRAW.ball(c, v, f.ball, s * m.res.H);
    c.restore();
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
  for (const [btn, key] of [[els.tSkel, 'skeleton'], [els.tAng, 'angles'], [els.tPath, 'path'], [els.tPro, 'pro']]) {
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
    paintLive(t);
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
