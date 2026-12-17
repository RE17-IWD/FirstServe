// Checks that `node build.js` still produces a working single-file app.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');

test('build inlines all five scripts into first-serve.html and index.html', () => {
  execFileSync(process.execPath, [path.join(ROOT, 'build.js')], { stdio: 'pipe' });
  const html = fs.readFileSync(path.join(ROOT, 'first-serve.html'), 'utf8');
  assert.ok(!html.includes('/*@inline'), 'an inline marker was left in the output');
  assert.ok(html.includes('First Serve — analysis engine'));
  assert.ok(html.includes('First Serve — drawing the analysis on top'));
  assert.ok(html.includes('root.FSDraw'), 'render.js (model serve figure) is missing');
  assert.equal(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8'), html);
  assert.ok(html.includes('First Serve — video → body points'));
  assert.ok(html.includes("const FS = window.FirstServe"));
  // No <script src=...>: the file must work as a single download.
  assert.ok(!/<script[^>]+src=/i.test(html), 'output loads an external script file');

  // Each inline script must at least parse.
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.equal(scripts.length, 5);
  scripts.forEach((code, i) => assert.doesNotThrow(() => new vm.Script(code), `script ${i + 1} has a syntax error`));
});

test('the app never sends the video anywhere: no upload calls in the source', () => {
  // The app may download its own files (model, demo) with a plain GET or HEAD fetch, but it
  // must never send data out: no request bodies, no POST/PUT, no beacons, sockets or forms.
  for (const f of ['engine.js', 'overlay.js', 'pose.js', 'render.js', 'app.js']) {
    const code = fs.readFileSync(path.join(ROOT, 'src', f), 'utf8');
    assert.ok(!/XMLHttpRequest|sendBeacon|WebSocket|FormData|\bbody\s*:|method\s*:\s*['"](POST|PUT|PATCH)/i.test(code), `${f} contains an upload call`);
    for (const m of code.matchAll(/\bfetch\s*\(([^)]*)\)/g)) {
      assert.ok(!/blob|file|frames|landmark/i.test(m[1]), `${f}: fetch(${m[1]}) looks like it sends user data`);
    }
  }
});
