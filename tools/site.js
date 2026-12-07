#!/usr/bin/env node
// Assembles the website in site/ for GitHub Pages:
//   site/index.html                     the built app (node build.js)
//   site/vendor/tasks-vision/...        MediaPipe Tasks Vision library + wasm (from node_modules)
//   site/models/pose_landmarker_full.task
//   site/demo/demo.mp4 + demo.json      the demo serve (from demo/)
// Usage: npm install && npm run site     then publish site/ (see README "Hosting").
'use strict';
const fs = require('fs');
const path = require('path');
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

if (!fs.existsSync(MODEL)) throw new Error('models/pose_landmarker_full.task is missing. Run: python pipeline/extract.py --help  (it downloads the model), or download it from the URL in src/pose.js.');
copy(MODEL, path.join(OUT, 'models/pose_landmarker_full.task'));

const demo = path.join(ROOT, 'demo');
if (fs.existsSync(demo)) for (const f of fs.readdirSync(demo)) copy(path.join(demo, f), path.join(OUT, 'demo', f));

let total = 0;
(function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); e.isDirectory() ? walk(p) : (total += fs.statSync(p).size); } })(OUT);
console.log(`site/ ready (${(total / 1e6).toFixed(1)} MB)`);
