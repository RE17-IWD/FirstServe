#!/usr/bin/env node
// Inlines src/engine.js, src/pose.js, src/render.js, src/overlay.js and src/app.js into src/app.html
// and writes the single-file app to first-serve.html (and index.html for the website).
//   node build.js
'use strict';
const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, 'src');
const OUT = path.join(__dirname, 'first-serve.html');

let html = fs.readFileSync(path.join(SRC, 'app.html'), 'utf8');
const used = [];

// A function replacement (not a string) so "$&" or "$1" inside the JS is copied as-is.
html = html.replace(/\/\*@inline ([\w.-]+)\*\//g, (_, name) => {
  const code = fs.readFileSync(path.join(SRC, name), 'utf8');
  // "</script" inside the JS would end the <script> tag early and break the page.
  if (/<\/script/i.test(code)) throw new Error(`${name} contains "</script" and cannot be inlined`);
  used.push(name);
  return code.replace(/\s+$/, '');
});

for (const need of ['engine.js', 'pose.js', 'render.js', 'overlay.js', 'app.js']) {
  if (!used.includes(need)) throw new Error(`app.html has no /*@inline ${need}*/ marker`);
}

// Content-Security-Policy: allow exactly these inline scripts (by hash) and nothing else, so a
// script injected into the page, or loaded from another site, can't run and read the video.
const crypto = require('crypto');
const hashes = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
  .map((m) => `'sha256-${crypto.createHash('sha256').update(m[1], 'utf8').digest('base64')}'`);
if (!html.includes('/*@script-hashes*/')) throw new Error('app.html has no /*@script-hashes*/ marker in its CSP');
html = html.replace('/*@script-hashes*/', hashes.join(' '));

fs.writeFileSync(OUT, html);
fs.writeFileSync(path.join(__dirname, 'index.html'), html);
console.log(`Built ${path.basename(OUT)} (${(Buffer.byteLength(html) / 1024).toFixed(1)} KB) from ${used.join(', ')}`);
