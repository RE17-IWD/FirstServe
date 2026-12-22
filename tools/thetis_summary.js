// THETIS validation summary.
//   node tools/thetis_summary.js <engine.js> <landmark dir> [out.json]
// Groups: p1-p31 beginners, p32-p55 experts. AUC = chance a random expert outscores a random
// beginner (0.5 = no separation). Skipped checks (n/a) are left out, not counted as 0.
// Per-clip AUC counts ~9 clips per player as independent; the per-player AUC (each player's
// mean score) and its bootstrap 95% interval (resampling players) are the honest numbers.
'use strict';
const fs = require('fs'), path = require('path');
const FS = require(path.resolve(process.argv[2]));
const dir = process.argv[3];
const rows = [];
for (const sub of fs.readdirSync(dir)) {
  for (const f of fs.readdirSync(path.join(dir, sub))) {
    if (!f.endsWith('.json')) continue;
    const j = JSON.parse(fs.readFileSync(path.join(dir, sub, f)));
    const p = +f.match(/^p(\d+)/)[1];
    let r;
    try { r = FS.analyze(j.frames, {}); } catch (e) { r = { ok: false, reason: 'crash:' + e.message }; }
    rows.push({ f, sub, p, grp: p >= 32 ? 'expert' : 'beginner', r });
  }
}
const ok = rows.filter((x) => x.r.ok);
const reasons = rows.filter((x) => !x.r.ok).reduce((a, x) => ((a[x.r.reason] = (a[x.r.reason] || 0) + 1), a), {});
console.log(`clips ${rows.length}, analysed ${ok.length}, failed ${JSON.stringify(reasons)}`);

const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
const sd = (a) => { const m = mean(a); return Math.sqrt(mean(a.map((v) => (v - m) ** 2))); };
function auc(a, b) { let s = 0; for (const x of a) for (const y of b) s += x > y ? 1 : x === y ? 0.5 : 0; return s / (a.length * b.length); }
let seed = 12345; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
const pick = (a) => a.map(() => a[Math.floor(rnd() * a.length)]);
const score = (x, k) => (k === 'overall' ? x.r.overall : x.r.checks.find((c) => c.key === k).score);

const keys = ['overall', ...ok[0].r.checks.map((c) => c.key)];
console.log('check     n(b/e)    beginners      experts     AUC/clip  AUC/player [95% CI]');
for (const k of keys) {
  const g = {}, players = {};
  for (const grp of ['beginner', 'expert']) {
    const xs = ok.filter((x) => x.grp === grp && score(x, k) != null);
    g[grp] = xs.map((x) => score(x, k));
    const byP = {};
    for (const x of xs) (byP[x.p] = byP[x.p] || []).push(score(x, k));
    players[grp] = Object.values(byP).map(mean);
  }
  const pa = auc(players.expert, players.beginner), boots = [];
  for (let i = 0; i < 2000; i++) boots.push(auc(pick(players.expert), pick(players.beginner)));
  boots.sort((a, b) => a - b);
  console.log(`${k.padEnd(8)} ${String(g.beginner.length).padStart(4)}/${String(g.expert.length).padEnd(4)} ${mean(g.beginner).toFixed(1).padStart(5)} ± ${sd(g.beginner).toFixed(1).padStart(4)}  ${mean(g.expert).toFixed(1).padStart(5)} ± ${sd(g.expert).toFixed(1).padStart(4)}   ${auc(g.expert, g.beginner).toFixed(2)}      ${pa.toFixed(2)} [${boots[50].toFixed(2)}, ${boots[1949].toFixed(2)}]`);
}
console.log('hand', JSON.stringify(ok.reduce((a, x) => ((a[x.r.hand] = (a[x.r.hand] || 0) + 1), a), {})));
if (process.argv[4]) {
  fs.writeFileSync(process.argv[4], JSON.stringify(rows.map((x) => ({ f: x.f, grp: x.grp, ok: x.r.ok, reason: x.r.reason, overall: x.r.overall, hand: x.r.hand, m: x.r.metrics,
    checks: x.r.ok ? Object.fromEntries(x.r.checks.map((c) => [c.key, c.score])) : null, phases: x.r.ok ? x.r.phases.map((p) => p.t) : null }))));
}
