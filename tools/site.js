#!/usr/bin/env node
// Assembles the website in site/ for GitHub Pages:
//   site/index.html                     the built app (node build.js)
//   site/vendor/tasks-vision/...        MediaPipe Tasks Vision library + wasm (from node_modules)
//   site/models/pose_landmarker_full.task
//   site/demo/demo.mp4 + demo.json      the demo serve (from demo/)
//   site/sw.js                          offline cache (from tools/sw.js)
// Usage: npm install && npm run site     then publish site/ (see README "Hosting").
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'site');
const TV = path.join(ROOT, 'node_modules', '@mediapipe', 'tasks-vision');
const MODEL = path.join(ROOT, 'models', 'pose_landmarker_full.task');

function copy(src, dst) { fs.mkdirSync(path.dirname(dst), { recursive: true }); fs.copyFileSync(src, dst); }

execFileSync(process.execPath, [path.join(ROOT, 'build.js')], { stdio: 'inherit' });
fs.rmSync(OUT, { recursive: true, force: true });
copy(path.join(ROOT, 'index.html'), path.join(OUT, 'index.html'));
fs.writeFileSync(path.join(OUT, '.nojekyll'), '');

if (!fs.existsSync(TV)) throw new Error('Run `npm install` first (needs @mediapipe/tasks-vision).');
copy(path.join(TV, 'vision_bundle.mjs'), path.join(OUT, 'vendor/tasks-vision/vision_bundle.mjs'));
for (const f of fs.readdirSync(path.join(TV, 'wasm'))) copy(path.join(TV, 'wasm', f), path.join(OUT, 'vendor/tasks-vision/wasm', f));

if (!fs.existsSync(MODEL)) throw new Error('models/pose_landmarker_full.task is missing. Run: python pipeline/extract.py --help  (it downloads the model and checks its hash).');
// Only ship the exact model the app was tested with (same hash as pipeline/extract.py checks).
const MODEL_SHA256 = '5134a3aad27a58b93da0088d431f366da362b44e3ccfbe3462b3827a839011b1';
const got = crypto.createHash('sha256').update(fs.readFileSync(MODEL)).digest('hex');
if (got !== MODEL_SHA256) throw new Error(`models/pose_landmarker_full.task has the wrong sha256 (${got}). Delete it and download it again.`);
copy(MODEL, path.join(OUT, 'models/pose_landmarker_full.task'));

// Only the named demo files: anything else in demo/ (a private test clip, say) is never published.
for (const f of ['demo.mp4', 'demo.json']) copy(path.join(ROOT, 'demo', f), path.join(OUT, 'demo', f));

// Service worker: keeps the app, library, wasm and model on the device after the first
// analysis, so it works with no internet. The cache name changes with every build, so a new
// deploy replaces the old files instead of mixing with them.
const buildId = crypto.createHash('sha256').update(fs.readFileSync(path.join(OUT, 'index.html'))).update(MODEL_SHA256).digest('hex').slice(0, 12);
fs.writeFileSync(path.join(OUT, 'sw.js'), fs.readFileSync(path.join(__dirname, 'sw.js'), 'utf8').replaceAll('__BUILD__', buildId));

let total = 0;
(function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); e.isDirectory() ? walk(p) : (total += fs.statSync(p).size); } })(OUT);
console.log(`site/ ready (${(total / 1e6).toFixed(1)} MB)`);
