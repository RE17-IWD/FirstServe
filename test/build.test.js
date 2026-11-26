// Checks that `node build.js` still produces a working single-file app.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');

test('build inlines all four scripts into first-serve.html', () => {
  execFileSync(process.execPath, [path.join(ROOT, 'build.js')], { stdio: 'pipe' });
  const html = fs.readFileSync(path.join(ROOT, 'first-serve.html'), 'utf8');
  assert.ok(!html.includes('/*@inline'), 'an inline marker was left in the output');
  assert.ok(html.includes('First Serve — analysis engine'));
  assert.ok(html.includes('First Serve — drawing'));
  assert.ok(html.includes('First Serve — video → body points'));
  assert.ok(html.includes("const FS = window.FirstServe"));
  // No <script src=...>: the file must work as a single download.
  assert.ok(!/<script[^>]+src=/i.test(html), 'output loads an external script file');

  // Each inline script must at least parse.
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.equal(scripts.length, 4);
  scripts.forEach((code, i) => assert.doesNotThrow(() => new vm.Script(code), `script ${i + 1} has a syntax error`));
});

test('the app never sends the video anywhere: no upload calls in the source', () => {
  for (const f of ['engine.js', 'render.js', 'pose.js', 'app.js']) {
    const code = fs.readFileSync(path.join(ROOT, 'src', f), 'utf8');
    assert.ok(!/\bfetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket|FormData/.test(code), `${f} contains a network call`);
  }
});
