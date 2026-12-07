#!/usr/bin/env node
// Local dev server for the test tools. Listens on 127.0.0.1 only.
//   node tools/devserver.js [port]
// GET  /<path>          serves files from the repo
// POST /save/<path>     writes the request body to data/tmp/<path> (used by tools/*.html)
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SAVE_ROOT = path.join(ROOT, 'data', 'tmp');
const PORT = +process.argv[2] || 8000;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json',
  '.css': 'text/css', '.png': 'image/png', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.task': 'application/octet-stream', '.wasm': 'application/wasm' };

// Resolve a URL path inside base, refusing anything that escapes it (../ etc).
function inside(base, urlPath) {
  const p = path.resolve(base, '.' + path.posix.normalize('/' + decodeURIComponent(urlPath)));
  return p === base || p.startsWith(base + path.sep) ? p : null;
}

function serveFile(req, res, file) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404); return res.end('not found'); }
    const type = TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
    // Range support so <video> can seek.
    const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
    if (m) {
      const start = m[1] ? +m[1] : 0, end = m[2] ? +m[2] : st.size - 1;
      res.writeHead(206, { 'Content-Type': type, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1 });
      return fs.createReadStream(file, { start, end }).pipe(res);
    }
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': st.size, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' });
    fs.createReadStream(file).pipe(res);
  });
}

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'POST' && url.pathname.startsWith('/save/')) {
    const out = inside(SAVE_ROOT, url.pathname.slice('/save'.length));
    if (!out) { res.writeHead(400); return res.end('bad path'); }
    fs.mkdirSync(path.dirname(out), { recursive: true });
    const ws = fs.createWriteStream(out);
    req.pipe(ws);
    ws.on('finish', () => { res.writeHead(200); res.end('ok'); });
    ws.on('error', (e) => { res.writeHead(500); res.end(String(e)); });
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
  let file = inside(ROOT, url.pathname);
  if (!file) { res.writeHead(400); return res.end('bad path'); }
  if (url.pathname === '/') file = path.join(ROOT, 'first-serve.html');
  serveFile(req, res, file);
}).listen(PORT, '127.0.0.1', () => console.log(`First Serve dev server: http://localhost:${PORT}/  (saves go to data/tmp/)`));
