#!/usr/bin/env node
// Inlines src/engine.js, src/render.js, src/pose.js and src/app.js into src/app.html
// and writes the single-file app to first-serve.html.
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

for (const need of ['engine.js', 'render.js', 'pose.js', 'app.js']) {
  if (!used.includes(need)) throw new Error(`app.html has no /*@inline ${need}*/ marker`);
}

fs.writeFileSync(OUT, html);
console.log(`Built ${path.basename(OUT)} (${(Buffer.byteLength(html) / 1024).toFixed(1)} KB) from ${used.join(', ')}`);
