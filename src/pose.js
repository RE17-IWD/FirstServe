/* ==========================================================================
   First Serve — video → body points (browser, MediaPipe Tasks Vision)
   Shared by the app and tools/parity.html. pipeline/extract.py copies these
   settings so offline results match; change both together.
   ========================================================================== */
(function (root) {
  'use strict';
  // The hosted site serves its own copy of the library, wasm and model (see tools/site.js), so
  // it keeps working if a CDN is blocked (school networks often block them). The CDN is the fallback.
  const VERSION = '0.10.32';
  const MP_LOCAL = 'vendor/tasks-vision';
  const MP_CDN = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.32';
  const MODEL_LOCAL = 'models/pose_landmarker_full.task';
  const MODEL_CDN = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task';
  let MP = MP_CDN, MODEL = MODEL_CDN;
  const abs = (p) => new URL(p, (typeof document !== 'undefined' && document.baseURI) || 'http://localhost/').href;
  async function exists(url) {
    try { const r = await fetch(url, { method: 'HEAD' }); return r.ok; } catch (e) { return false; }
  }
  const SAMPLE_FPS = 30, MAX_SECONDS = 12, MIN_CONFIDENCE = 0.5;
  const timeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

  // The library and wasm files are loaded once. The landmarker itself is made fresh for every
  // video: in VIDEO mode MediaPipe needs timestamps that only go up and it tracks the pose from
  // frame to frame, so reusing one across clips would break on the second clip.
  let lib = null, delegateOk = null;
  async function getLandmarker(opts = {}) {
    if (!lib) {
      if (await exists(abs(MP_LOCAL + '/vision_bundle.mjs'))) MP = abs(MP_LOCAL);
      if (await exists(abs(MODEL_LOCAL))) MODEL = abs(MODEL_LOCAL);
      const vision = await timeout(import(MP + '/vision_bundle.mjs'), 20000);
      const files = await timeout(vision.FilesetResolver.forVisionTasks(MP + '/wasm'), 20000);
      lib = { vision, files };
    }
    const make = (delegate) => lib.vision.PoseLandmarker.createFromOptions(lib.files, {
      baseOptions: { modelAssetPath: opts.model || MODEL, delegate }, runningMode: 'VIDEO', numPoses: 1,
      minPoseDetectionConfidence: MIN_CONFIDENCE, minTrackingConfidence: MIN_CONFIDENCE,
    });
    const want = opts.delegate || delegateOk;
    if (want) return timeout(make(want), 30000);
    try { const l = await timeout(make('GPU'), 30000); delegateOk = 'GPU'; return l; }
    catch (e) { const l = await timeout(make('CPU'), 30000); delegateOk = 'CPU'; return l; }
  }

  const seekVideo = (v, t) => new Promise((res) => { const h = () => { v.removeEventListener('seeked', h); res(); }; v.addEventListener('seeked', h); v.currentTime = t; });

  // Samples the video on a fixed 30 fps grid by seeking, and runs the pose model on each frame.
  // Returns { aspect, duration, frames: [{ t, lm: [{x, y, v}] | null }] } with x scaled by width/height.
  async function extractFrames(video, lmk, onProgress) {
    const aspect = video.videoWidth / video.videoHeight, dur = Math.min(video.duration, MAX_SECONDS);
    const frames = [];
    for (let t = 0; t < dur; t += 1 / SAMPLE_FPS) {
      await seekVideo(video, t);
      const r = lmk.detectForVideo(video, Math.round(t * 1000) + 1);
      const p = r.landmarks && r.landmarks[0];
      frames.push({ t, lm: p ? p.map((q) => ({ x: q.x * aspect, y: q.y, v: q.visibility ?? 1 })) : null });
      if (onProgress && frames.length % 5 === 0) onProgress(frames.length, Math.ceil(dur * SAMPLE_FPS), t / dur);
    }
    return { aspect, duration: dur, frames };
  }

  const api = { VERSION, get MP() { return MP; }, get MODEL() { return MODEL; }, SAMPLE_FPS, MAX_SECONDS, getLandmarker, extractFrames, seekVideo };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FSPose = api;
})(typeof window !== 'undefined' ? window : globalThis);
