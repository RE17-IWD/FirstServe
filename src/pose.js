/* ==========================================================================
   First Serve — video → body points (browser, MediaPipe Tasks Vision)
   Shared by the app and tools/parity.html. pipeline/extract.py copies these
   settings so offline results match; change both together.
   ========================================================================== */
(function (root) {
  'use strict';
  // The library, wasm and model are always loaded from this site (tools/site.js copies them in),
  // never from a CDN. Two reasons: the page holds a child's video, so we don't run code from a
  // third party next to it (the page's Content-Security-Policy blocks other hosts anyway), and
  // school networks often block CDNs. Pages served from somewhere else (dev tools) can point
  // window.FS_ASSET_BASE at the folder that holds vendor/ and models/.
  const VERSION = '0.10.32';
  const BASE = (typeof root.FS_ASSET_BASE === 'string' && root.FS_ASSET_BASE) || '';
  const abs = (p) => new URL(BASE + p, (typeof document !== 'undefined' && document.baseURI) || 'http://localhost/').href;
  const MP = abs('vendor/tasks-vision');
  const MODEL = abs('models/pose_landmarker_full.task');
  const SAMPLE_FPS = 30, MAX_SECONDS = 12, MIN_CONFIDENCE = 0.5;
  const timeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

  // The library and wasm files are loaded once. The landmarker itself is made fresh for every
  // video: in VIDEO mode MediaPipe needs timestamps that only go up and it tracks the pose from
  // frame to frame, so reusing one across clips would break on the second clip.
  let lib = null, delegateOk = null;
  async function getLandmarker(opts = {}) {
    if (!lib) {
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

  // Seeks and waits for the frame. Gives up after a few seconds (a broken file or a swapped
  // video src can mean 'seeked' never fires), so the app can't hang on the progress screen.
  const seekVideo = (v, t, ms = 5000) => new Promise((res, rej) => {
    const done = (ok) => { clearTimeout(timer); v.removeEventListener('seeked', h); ok ? res() : rej(new Error('The video stopped responding while we read it.')); };
    const h = () => done(true);
    const timer = setTimeout(() => done(false), ms);
    v.addEventListener('seeked', h);
    v.currentTime = t;
  });

  // Samples the video on a fixed 30 fps grid by seeking, and runs the pose model on each frame.
  // Returns { aspect, duration, frames: [{ t, lm: [{x, y, v}] | null, w: [{x, y, z}] }] } with x scaled
  // by width/height. w is MediaPipe's 3D guess in metres; the engine reads the camera angle from it.
  // isCancelled (optional): checked before every frame; when it returns true we stop early.
  async function extractFrames(video, lmk, onProgress, isCancelled) {
    const aspect = video.videoWidth / video.videoHeight, dur = Math.min(video.duration, MAX_SECONDS);
    const frames = [];
    for (let t = 0; t < dur; t += 1 / SAMPLE_FPS) {
      if (isCancelled && isCancelled()) break;
      await seekVideo(video, t);
      if (isCancelled && isCancelled()) break;
      const r = lmk.detectForVideo(video, Math.round(t * 1000) + 1);
      const p = r.landmarks && r.landmarks[0], w = p && r.worldLandmarks && r.worldLandmarks[0];
      frames.push({ t, lm: p ? p.map((q) => ({ x: q.x * aspect, y: q.y, v: q.visibility ?? 1 })) : null,
        ...(w ? { w: w.map((q) => ({ x: q.x, y: q.y, z: q.z })) } : {}) });
      if (onProgress && frames.length % 5 === 0) onProgress(frames.length, Math.ceil(dur * SAMPLE_FPS), t / dur);
    }
    return { aspect, duration: dur, frames };
  }

  const api = { VERSION, MP, MODEL, SAMPLE_FPS, MAX_SECONDS, getLandmarker, extractFrames, seekVideo };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FSPose = api;
})(typeof window !== 'undefined' ? window : globalThis);
