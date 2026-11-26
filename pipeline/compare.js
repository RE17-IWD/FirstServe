#!/usr/bin/env node
// Compare two landmark JSON files of the same video (e.g. browser vs. extract.py).
//   node pipeline/compare.js a.json b.json
// Reports how often the pose was found in each, how far the body points differ
// (in % of frame height), and how much the scores differ.
'use strict';
const fs = require('fs');
const { scoreDoc } = require('./score.js');

const KEY = [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28]; // the points the engine uses

function compare(a, b) {
  const n = Math.min(a.frames.length, b.frames.length);
  let both = 0, onlyA = 0, onlyB = 0, sum = 0, cnt = 0, max = 0, tMismatch = 0;
  const perJoint = Object.fromEntries(KEY.map((j) => [j, { s: 0, c: 0 }]));
  for (let i = 0; i < n; i++) {
    const fa = a.frames[i], fb = b.frames[i];
    if (Math.abs(fa.t - fb.t) > 1e-4) tMismatch++;
    if (fa.lm && fb.lm) {
      both++;
      for (const j of KEY) {
        const d = Math.hypot(fa.lm[j].x - fb.lm[j].x, fa.lm[j].y - fb.lm[j].y);
        sum += d; cnt++; max = Math.max(max, d);
        perJoint[j].s += d; perJoint[j].c++;
      }
    } else if (fa.lm) onlyA++;
    else if (fb.lm) onlyB++;
  }
  const sa = scoreDoc(a, 'a', 'auto'), sb = scoreDoc(b, 'b', 'auto');
  const checks = ['overall', 'score_knees', 'score_toss', 'score_trophy', 'score_reach', 'score_legs', 'score_finish'];
  return {
    frames: [a.frames.length, b.frames.length], timeMismatches: tMismatch,
    poseFound: { both, onlyA, onlyB },
    meanDistPct: cnt ? +(100 * sum / cnt).toFixed(3) : null,
    maxDistPct: +(100 * max).toFixed(3),
    perJointPct: Object.fromEntries(KEY.map((j) => [j, perJoint[j].c ? +(100 * perJoint[j].s / perJoint[j].c).toFixed(3) : null])),
    scores: Object.fromEntries(checks.map((k) => [k, [sa[k], sb[k]]])),
    maxScoreDiff: Math.max(...checks.map((k) => (sa[k] === '' || sb[k] === '' ? Infinity : Math.abs(sa[k] - sb[k])))),
    phases: { a: ['i_toss', 'i_trophy', 'i_drop', 'i_contact', 'i_finish'].map((k) => sa[k]), b: ['i_toss', 'i_trophy', 'i_drop', 'i_contact', 'i_finish'].map((k) => sb[k]) },
  };
}

if (require.main === module) {
  const [fa, fb] = process.argv.slice(2);
  if (!fa || !fb) { console.error('Usage: node pipeline/compare.js a.json b.json'); process.exit(2); }
  const r = compare(JSON.parse(fs.readFileSync(fa, 'utf8')), JSON.parse(fs.readFileSync(fb, 'utf8')));
  console.log(JSON.stringify(r, null, 2));
}
module.exports = { compare };
