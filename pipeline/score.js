#!/usr/bin/env node
// Score landmark JSON from extract.py with the same engine the app uses, and write a CSV.
//
//   node pipeline/score.js data/landmarks -o results/scores.csv
//   node pipeline/score.js clip.json                      (CSV to the screen)
//   node pipeline/score.js data/landmarks --hand right    (skip handedness detection)
//
// One row per clip: phases (times and frame numbers), every raw metric, the six check
// scores, the overall score, the two tips the app would show, and any warnings.
'use strict';
const fs = require('fs');
const path = require('path');
const FS = require('../src/engine.js');

const CHECKS = ['knees', 'toss', 'trophy', 'reach', 'legs', 'finish'];
const PHASES = ['toss', 'trophy', 'drop', 'contact', 'finish'];
// Metric names in the engine's own order, taken from a sample so failed clips get the same columns.
const METRICS = Object.keys(FS.analyze(FS.makeSample('advanced').frames).metrics);

function usage(code) {
  console.error('Usage: node pipeline/score.js <json files or folders...> [-o out.csv] [--hand auto|right|left]');
  process.exit(code);
}

function parseArgs(argv) {
  const a = { inputs: [], out: null, hand: 'auto' };
  for (let i = 0; i < argv.length; i++) {
    const s = argv[i];
    if (s === '-o' || s === '--out') a.out = argv[++i];
    else if (s === '--hand') a.hand = argv[++i];
    else if (s === '-h' || s === '--help') usage(0);
    else if (s.startsWith('-')) { console.error(`Unknown option ${s}`); usage(2); }
    else a.inputs.push(s);
  }
  if (!a.inputs.length) usage(2);
  if (!['auto', 'right', 'left'].includes(a.hand)) { console.error('--hand must be auto, right or left'); usage(2); }
  return a;
}

function findJson(inputs) {
  const out = [];
  const walk = (dir, root) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((p, q) => p.name.localeCompare(q.name))) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p, root);
      else if (e.name.endsWith('.json')) out.push({ file: p, rel: path.relative(root, p).split(path.sep).join('/') });
    }
  };
  for (const s of inputs) {
    if (!fs.existsSync(s)) { console.error(`Skipping ${s}: not found`); continue; }
    if (fs.statSync(s).isDirectory()) walk(s, s);
    else out.push({ file: s, rel: path.basename(s) });
  }
  return out;
}

const r4 = (v) => (Number.isFinite(v) ? +v.toFixed(4) : '');
function csvCell(v) {
  if (v === null || v === undefined) return '';
  const s = String(v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

const HEADER = [
  'file', 'ok', 'reason', 'hand', 'facing', 'overall',
  ...CHECKS.map((k) => 'score_' + k),
  ...PHASES.map((k) => 't_' + k), ...PHASES.map((k) => 'i_' + k),
  ...METRICS,
  'focus_1', 'focus_2', 'n_frames', 'pose_frames', 'duration', 'video_fps', 'aspect', 'warnings',
];

function scoreDoc(doc, rel, hand) {
  const frames = doc.frames || [];
  const res = FS.analyze(frames, { hand });
  const row = Object.fromEntries(HEADER.map((h) => [h, '']));
  Object.assign(row, {
    file: doc.source || rel, ok: res.ok ? 1 : 0, reason: res.ok ? '' : res.reason,
    n_frames: frames.length, pose_frames: frames.filter((f) => f.lm).length,
    duration: frames.length ? r4(frames[frames.length - 1].t) : '',
    video_fps: doc.video ? doc.video.fps : '', aspect: doc.aspect ?? '',
  });
  if (!res.ok) return row;
  Object.assign(row, { hand: res.hand, facing: res.facing, overall: res.overall });
  for (const c of res.checks) row['score_' + c.key] = c.score;
  for (const p of res.phases) if (PHASES.includes(p.key)) { row['t_' + p.key] = r4(p.t); row['i_' + p.key] = p.i; }
  for (const k of METRICS) row[k] = r4(res.metrics[k]);
  row.focus_1 = res.focus[0] ? res.focus[0].key : '';
  row.focus_2 = res.focus[1] ? res.focus[1].key : '';
  row.warnings = res.warnings.join(' | ');
  return row;
}

function main() {
  const a = parseArgs(process.argv.slice(2));
  const files = findJson(a.inputs);
  if (!files.length) { console.error('No .json files found.'); process.exit(1); }
  const lines = [HEADER.join(',')];
  let ok = 0, bad = 0;
  for (const { file, rel } of files) {
    let doc;
    try { doc = JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch (e) { console.error(`${rel}: unreadable JSON (${e.message})`); bad++; continue; }
    if (!Array.isArray(doc.frames)) { console.error(`${rel}: no "frames" array, skipping`); bad++; continue; }
    const row = scoreDoc(doc, rel, a.hand);
    row.ok ? ok++ : bad++;
    lines.push(HEADER.map((h) => csvCell(row[h])).join(','));
  }
  const csv = lines.join('\n') + '\n';
  if (a.out) {
    fs.mkdirSync(path.dirname(path.resolve(a.out)), { recursive: true });
    fs.writeFileSync(a.out, csv);
    console.error(`Wrote ${lines.length - 1} rows to ${a.out} (${ok} scored, ${bad} could not be scored)`);
  } else process.stdout.write(csv);
}

if (require.main === module) main();
module.exports = { scoreDoc, HEADER, METRICS };
