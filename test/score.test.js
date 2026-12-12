// Tests for pipeline/score.js (landmark JSON → CSV).
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const FS = require('../src/engine.js');
const { HEADER } = require('../pipeline/score.js');

const SCRIPT = path.join(__dirname, '..', 'pipeline', 'score.js');

// Same shape extract.py writes.
const asDoc = (key, frames) => ({ format: 'first-serve-landmarks/1', source: key + '.mp4', aspect: 4 / 3, sample_fps: 30,
  frames: frames.map((f) => ({ t: f.t, lm: f.lm && f.lm.map(({ x, y, v }) => ({ x, y, v })) })) });

// Minimal CSV reader that handles quoted cells.
function parseCSV(text) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  const [head, ...body] = rows;
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}

test('score.js writes one CSV row per JSON with the same scores as the app', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-score-'));
  const sub = path.join(dir, 'expert'); fs.mkdirSync(sub);
  const expected = {};
  for (const key of ['advanced', 'intermediate', 'beginner']) {
    const frames = FS.makeSample(key).frames;
    expected[key + '.mp4'] = FS.analyze(frames);
    fs.writeFileSync(path.join(key === 'advanced' ? sub : dir, key + '.json'), JSON.stringify(asDoc(key, frames)));
  }
  // A clip with nobody in it, and a file that is not landmark JSON.
  fs.writeFileSync(path.join(dir, 'empty.json'), JSON.stringify({ source: 'empty.mp4', frames: Array.from({ length: 40 }, (_, i) => ({ t: i / 30, lm: null })) }));
  fs.writeFileSync(path.join(dir, 'other.json'), JSON.stringify({ hello: 1 }));

  const out = path.join(dir, 'out', 'scores.csv');
  execFileSync(process.execPath, [SCRIPT, dir, '-o', out], { stdio: 'pipe' });
  const rows = parseCSV(fs.readFileSync(out, 'utf8'));
  assert.equal(rows.length, 4, 'expected 3 serves + 1 empty clip (other.json skipped)');
  assert.deepEqual(Object.keys(rows[0]), HEADER);

  for (const [src, res] of Object.entries(expected)) {
    const r = rows.find((x) => x.file === src);
    assert.ok(r, `no row for ${src}`);
    assert.equal(r.ok, '1');
    assert.equal(+r.overall, res.overall);
    for (const c of res.checks) assert.equal(+r['score_' + c.key], c.score, `${src} ${c.key}`);
    assert.equal(+r.i_contact, res.phases.find((p) => p.key === 'contact').i);
    assert.equal(r.hand, 'right');
    assert.ok(Math.abs(+r.impactHeight - res.metrics.impactHeight) < 1e-3);
  }
  const empty = rows.find((x) => x.file === 'empty.mp4');
  assert.equal(empty.ok, '0');
  assert.equal(empty.reason, 'too-short');
  assert.equal(empty.pose_frames, '0');
});

test('score.js --hand overrides detection', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-score-'));
  fs.writeFileSync(path.join(dir, 'a.json'), JSON.stringify(asDoc('a', FS.makeSample('intermediate').frames)));
  const csv = execFileSync(process.execPath, [SCRIPT, dir, '--hand', 'right'], { encoding: 'utf8' });
  assert.equal(parseCSV(csv)[0].hand, 'right');
  // A forced hand that doesn't fit the clip is reported, not scored.
  const wrong = parseCSV(execFileSync(process.execPath, [SCRIPT, dir, '--hand', 'left'], { encoding: 'utf8' }))[0];
  assert.equal(wrong.ok, '0');
  assert.equal(wrong.reason, 'wrong-hand');
});
