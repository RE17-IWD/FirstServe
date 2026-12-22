// Tests for src/engine.js. Run with: npm test   (uses Node's built-in test runner, no installs)
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const FS = require('../src/engine.js');

const KEYS = ['advanced', 'intermediate', 'beginner'];
// Overall score bands for the synthetic samples. Current values: 100 / 75 / 29.
// (98 / 63 / 24 before the December 2026 evidence review moved the targets; docs/coaching-evidence.md.)
const BANDS = { advanced: [90, 100], intermediate: [62, 85], beginner: [15, 42] };

// ---------------------------------------------------------------- helpers
const run = (frames, opts) => FS.analyze(frames, opts);
const sample = (key, opts) => FS.makeSample(key, opts).frames;
const byKey = (res) => Object.fromEntries(res.checks.map((c) => [c.key, c.score]));
const phaseIdx = (res) => Object.fromEntries(res.phases.map((p) => [p.key, p.i]));

// MediaPipe names points by body side (left wrist = 15). Swapping every left/right
// pair turns a right-hander into a left-hander with the same 2D picture.
const LR_PAIRS = [[1, 4], [2, 5], [3, 6], [7, 8], [9, 10], [11, 12], [13, 14], [15, 16], [17, 18],
  [19, 20], [21, 22], [23, 24], [25, 26], [27, 28], [29, 30], [31, 32]];
function toLefty(frames) {
  return frames.map((f) => {
    const lm = f.lm.slice();
    for (const [a, b] of LR_PAIRS) { lm[a] = f.lm[b]; lm[b] = f.lm[a]; }
    return { ...f, lm };
  });
}
const dropFrames = (frames, isDropped) => frames.map((f, i) => (isDropped(i) ? { t: f.t, lm: null } : f));

function assertClose(actual, expected, tol, what) {
  assert.ok(Math.abs(actual - expected) <= tol, `${what}: got ${actual}, expected ${expected} ± ${tol}`);
}
function assertPhaseOrder(res) {
  const p = phaseIdx(res);
  assert.ok(p.ready <= p.toss, `toss (${p.toss}) before ready`);
  assert.ok(p.toss < p.trophy, `trophy (${p.trophy}) not after toss (${p.toss})`);
  assert.ok(p.trophy < p.drop, `drop (${p.drop}) not after trophy (${p.trophy})`);
  assert.ok(p.drop < p.contact, `contact (${p.contact}) not after drop (${p.drop})`);
  assert.ok(p.contact < p.finish, `finish (${p.finish}) not after contact (${p.contact})`);
}
function assertWellFormed(res) {
  assert.equal(res.ok, true, `analysis failed: ${res.message}`);
  assert.equal(res.checks.length, 6);
  for (const c of res.checks) {
    assert.ok(Number.isInteger(c.score) && c.score >= 0 && c.score <= 100, `${c.key} score ${c.score} out of 0..100`);
    assert.ok(['great', 'good', 'focus'].includes(c.status));
  }
  assert.ok(res.overall >= 0 && res.overall <= 100);
  assert.ok(res.focus.length <= 2, 'more than two tips');
  for (const v of Object.values(res.metrics)) assert.ok(Number.isFinite(v), 'a metric is NaN or infinite');
  assertPhaseOrder(res);
}

const clean = Object.fromEntries(KEYS.map((k) => [k, run(sample(k))]));

// ---------------------------------------------------------------- samples
test('sample serves score inside their bands', () => {
  for (const k of KEYS) {
    assertWellFormed(clean[k]);
    const [lo, hi] = BANDS[k];
    assert.ok(clean[k].overall >= lo && clean[k].overall <= hi, `${k}: overall ${clean[k].overall} not in ${lo}..${hi}`);
  }
});

test('samples are ordered advanced > intermediate > beginner, with clear gaps', () => {
  assert.ok(clean.advanced.overall - clean.intermediate.overall >= 20);
  assert.ok(clean.intermediate.overall - clean.beginner.overall >= 20);
});

test('knee, reach and leg-drive checks each rank the samples correctly', () => {
  for (const key of ['knees', 'reach', 'legs']) {
    const [a, i, b] = KEYS.map((k) => byKey(clean[k])[key]);
    assert.ok(a > i && i > b, `${key}: advanced ${a}, intermediate ${i}, beginner ${b}`);
  }
});

test('advanced sample gets no "work on it" tips; beginner gets two, in coaching order', () => {
  assert.ok(clean.advanced.checks.every((c) => c.status !== 'focus'));
  const tips = clean.beginner.focus.map((c) => c.key);
  assert.equal(tips.length, 2);
  // Coaching order is toss → knees → reach → trophy → legs → finish, among "focus" checks.
  const order = ['toss', 'knees', 'reach', 'trophy', 'legs', 'finish'];
  assert.ok(order.indexOf(tips[0]) < order.indexOf(tips[1]), `tips out of order: ${tips}`);
});

test('every tip and drill is short enough to read on a phone', () => {
  for (const c of clean.beginner.checks) {
    assert.ok(c.tip.split(/\s+/).length <= 30, `${c.key} tip is ${c.tip.split(/\s+/).length} words`);
    assert.ok(c.drill.split(/\s+/).length <= 35, `${c.key} drill is ${c.drill.split(/\s+/).length} words`);
  }
});

test('sample generator is deterministic for a given seed', () => {
  assert.deepEqual(sample('intermediate', { seed: 11 }), sample('intermediate', { seed: 11 }));
});

// ---------------------------------------------------------------- handedness & direction
for (const k of KEYS) {
  test(`${k}: mirrored clip (facing the other way) scores the same`, () => {
    const res = run(sample(k, { mirror: true }));
    assertWellFormed(res);
    assert.equal(res.hand, 'right');
    assert.equal(res.facing, -clean[k].facing);
    assertClose(res.overall, clean[k].overall, 3, 'overall');
  });

  test(`${k}: left-handed clip is detected and scores the same`, () => {
    for (const mirror of [false, true]) {
      const res = run(toLefty(sample(k, { mirror })));
      assertWellFormed(res);
      assert.equal(res.hand, 'left', `mirror=${mirror}`);
      assertClose(res.overall, clean[k].overall, 3, `overall (mirror=${mirror})`);
    }
  });
}

test('hand override is respected', () => {
  assert.equal(run(sample('intermediate'), { hand: 'right' }).hand, 'right');
  assert.equal(run(toLefty(sample('intermediate')), { hand: 'left' }).hand, 'left');
  assert.equal(run(toLefty(sample('intermediate')), { hand: 'auto' }).hand, 'left');
});

test('a wrong hand override says which hand it looks like instead of scoring nonsense', () => {
  const res = FS.analyze(sample('advanced'), { hand: 'left' });
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'wrong-hand');
  assert.equal(res.suggestHand, 'right');
});

// ---------------------------------------------------------------- not a serve
// Standing still, waving or stretching used to get a score and tips.
test('clips that are not a serve are refused', () => {
  const base = sample('advanced')[0].lm;
  const still = Array.from({ length: 90 }, (_, i) => ({ t: i / 30, lm: base.map((p) => ({ ...p })) }));
  let s = 1; const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296 - 0.5);
  const jitter = still.map((f) => ({ ...f, lm: f.lm.map((p) => ({ ...p, x: p.x + rnd() * 0.02, y: p.y + rnd() * 0.02 })) }));
  const wave = still.map((f, i) => {
    const lm = f.lm.map((p) => ({ ...p })), ph = Math.max(0, Math.sin((i / 90) * 4 * Math.PI)), sh = lm[12];
    lm[14] = { x: sh.x, y: sh.y - 0.09 * ph, v: 1 }; lm[16] = { x: sh.x + 0.02, y: sh.y - 0.25 * ph + 0.1 * (1 - ph), v: 1 };
    return { ...f, lm };
  });
  const stretch = still.map((f, i) => {
    const lm = f.lm.map((p) => ({ ...p })), ph = Math.max(0, Math.sin((i / 90) * 2 * Math.PI));
    for (const [sI, e, w] of [[11, 13, 15], [12, 14, 16]]) { const sh = lm[sI]; lm[e] = { x: sh.x, y: sh.y - 0.09 * ph + 0.09 * (1 - ph), v: 1 }; lm[w] = { x: sh.x, y: sh.y - 0.18 * ph + 0.17 * (1 - ph), v: 1 }; }
    return { ...f, lm };
  });
  const walk = Array.from({ length: 120 }, (_, i) => {
    const lm = base.map((p) => ({ ...p, x: p.x + i * 0.006 })), ph = Math.sin(i / 8);
    lm[27].x += 0.05 * ph; lm[28].x -= 0.05 * ph; lm[15].x += 0.05 * ph; lm[16].x -= 0.05 * ph;
    return { t: i / 30, lm };
  });
  for (const [name, fr] of Object.entries({ still, jitter, wave, stretch, walk })) {
    const res = FS.analyze(fr);
    assert.equal(res.ok, false, name);
    assert.equal(res.reason, 'no-serve', name);
  }
});

// ---------------------------------------------------------------- contact hidden by blur
for (const k of KEYS) {
  test(`${k}: losing the racket hand at contact keeps handedness and skips reach`, () => {
    const s = sample(k), c = clean[k].phases.find((p) => p.key === 'contact').i;
    for (const w of [2, 4]) {
      const res = run(s.map((f, i) => (Math.abs(i - c) <= w ? { t: f.t, lm: null } : f)));
      assert.equal(res.hand, 'right', `±${w}`);
      // Skipping reach takes one of the better checks out of the average, so this can move more than noise does.
      assertClose(res.overall, clean[k].overall, 12, `overall ±${w}`);
    }
  });
}

// ---------------------------------------------------------------- dropped frames
for (const k of KEYS) {
  test(`${k}: survives every 5th frame missing`, () => {
    const res = run(dropFrames(sample(k), (i) => i % 5 === 2));
    assertWellFormed(res);
    assertClose(res.overall, clean[k].overall, 6, 'overall');
  });

  test(`${k}: survives a 0.2 s gap right at the trophy`, () => {
    const tr = phaseIdx(clean[k]).trophy;
    const res = run(dropFrames(sample(k), (i) => i >= tr - 3 && i < tr + 3));
    assertWellFormed(res);
    assertClose(res.overall, clean[k].overall, 8, 'overall');
  });

  test(`${k}: survives missing frames at the start and end`, () => {
    const n = sample(k).length;
    const res = run(dropFrames(sample(k), (i) => i < 4 || i >= n - 4));
    assertWellFormed(res);
    assertClose(res.overall, clean[k].overall, 6, 'overall');
  });
}

// ---------------------------------------------------------------- noise
// Default sample noise is 0.002 frame heights. 0.006 is about 6 px of jitter on a 1080p frame.
for (const k of KEYS) {
  test(`${k}: noisy landmarks move the score by less than 10 points`, () => {
    for (let seed = 1; seed <= 6; seed++) {
      const res = run(sample(k, { noise: 0.006, seed }));
      assertWellFormed(res);
      assertClose(res.overall, clean[k].overall, 10, `overall (seed ${seed})`);
    }
  });
}

test('noise never reorders the three samples', () => {
  for (let seed = 1; seed <= 6; seed++) {
    const [a, i, b] = KEYS.map((k) => run(sample(k, { noise: 0.008, seed })).overall);
    assert.ok(a > i && i > b, `seed ${seed}: ${a} / ${i} / ${b}`);
  }
});

// ---------------------------------------------------------------- frame rate
for (const k of KEYS) {
  test(`${k}: 60 fps scores within 10 points of 30 fps`, () => {
    const res = run(sample(k, { fps: 60 }));
    assertWellFormed(res);
    assertClose(res.overall, clean[k].overall, 10, 'overall');
  });
}

test('low frame rate and poor visibility add a warning', () => {
  assert.equal(clean.intermediate.warnings.length, 0);
  assert.ok(run(sample('intermediate', { fps: 15 })).warnings.some((w) => /frame rate/.test(w)));
  const dim = sample('intermediate').map((f) => ({ ...f, lm: f.lm.map((p) => ({ ...p, v: 0.3 })) }));
  assert.ok(run(dim).warnings.some((w) => /hard to see/.test(w)));
});

// ---------------------------------------------------------------- bad input
test('bad clips fail with a kid-readable message instead of crashing', () => {
  const s = sample('intermediate');
  const cases = {
    empty: [[], 'too-short'],
    'no person found': [s.map((f) => ({ t: f.t, lm: null })), 'too-short'],
    'under a second': [s.slice(0, 15), 'too-short'],
    'player too small / cut off': [s.map((f) => ({ ...f, lm: f.lm.map((p) => ({ ...p, x: p.x * 0.2, y: p.y * 0.12 })) })), 'no-body'],
  };
  for (const [name, [frames, reason]] of Object.entries(cases)) {
    const res = run(frames);
    assert.equal(res.ok, false, name);
    assert.equal(res.reason, reason, name);
    assert.ok(typeof res.message === 'string' && res.message.length > 10, `${name}: no message`);
  }
});

// ---------------------------------------------------------------- real-video problems (v0.3)
// MediaPipe swaps left/right labels for a few frames at a time in side-on clips.
function flipSome(frames, isFlipped) {
  return frames.map((f, i) => {
    if (!isFlipped(i)) return f;
    const lm = f.lm.slice();
    for (const [a, b] of LR_PAIRS) { lm[a] = f.lm[b]; lm[b] = f.lm[a]; }
    return { ...f, lm };
  });
}
for (const k of KEYS) {
  test(`${k}: short left/right label swaps are repaired`, () => {
    const res = run(flipSome(sample(k), (i) => (i >= 20 && i < 24) || (i >= 41 && i < 44) || i === 55));
    assertWellFormed(res);
    assert.equal(res.hand, clean[k].hand);
    assertClose(res.overall, clean[k].overall, 4, 'overall');
  });
  test(`${k}: extra standing time before and after the serve is ignored`, () => {
    const fr = sample(k), dt = fr[1].t - fr[0].t, pad = Math.round(2 / dt);
    const first = fr[0], last = fr[fr.length - 1];
    const padded = [
      ...Array.from({ length: pad }, (_, i) => ({ t: i * dt, lm: first.lm })),
      ...fr.map((f) => ({ ...f, t: f.t + pad * dt })),
      ...Array.from({ length: pad }, (_, i) => ({ t: (pad + fr.length + i) * dt, lm: last.lm })),
    ];
    const res = run(padded);
    assertWellFormed(res);
    assertClose(res.overall, clean[k].overall, 4, 'overall');
    assertClose(res.phases.find((p) => p.key === 'contact').t, clean[k].phases.find((p) => p.key === 'contact').t + pad * dt, 0.07, 'contact time');
  });
}

test('camera angle is reported and the side-on samples count as side view', () => {
  for (const k of KEYS) assert.equal(clean[k].view.key, 'side');
});

test('feet cut off: knee and leg checks are skipped, not scored as zero', () => {
  const s = sample('advanced').map((f) => ({ ...f, lm: f.lm.map((p, j) => (j >= 25 ? { ...p, v: 0.1 } : p)) }));
  const r = run(s);
  assert.ok(r.ok);
  for (const k of ['knees', 'legs']) {
    const c = r.checks.find((x) => x.key === k);
    assert.equal(c.score, null);
    assert.equal(c.status, 'unknown');
  }
  assert.ok(r.focus.every((c) => c.score != null));
  assert.ok(r.overall >= 0 && r.overall <= 100);
  assert.ok(r.warnings.some((w) => /feet were cut off/.test(w)));
  assert.equal(clean.advanced.checks.every((c) => c.score != null), true);
});

// ---------------------------------------------------------------- full breakdown data
test('every scored check has gauges whose ramp matches its score direction', () => {
  for (const k of KEYS) {
    for (const c of clean[k].checks) {
      assert.ok(Array.isArray(c.gauges) && c.gauges.length >= 1, `${k}/${c.key} has no gauges`);
      for (const g of c.gauges) {
        assert.ok(Number.isFinite(g.value), `${k}/${c.key}/${g.label} value`);
        assert.equal(!!g.lowerIsBetter, g.good < g.bad, `${k}/${c.key}/${g.label}: lowerIsBetter must match bad/good order`);
        if (g.pro != null) assert.ok(g.lowerIsBetter ? g.pro <= g.good : g.pro >= g.good, `${g.label}: pro value should sit at or past the "great" end`);
      }
    }
  }
});

test('gauges order the samples: advanced is nearer the pro end than beginner', () => {
  const better = (g, a, b) => (g.lowerIsBetter ? a <= b : a >= b);
  for (const key of ['knees', 'toss', 'reach', 'legs', 'finish']) {
    const a = clean.advanced.checks.find((c) => c.key === key).gauges[0];
    const b = clean.beginner.checks.find((c) => c.key === key).gauges[0];
    assert.ok(better(a, a.value, b.value), `${key}: advanced ${a.value} vs beginner ${b.value}`);
  }
});

test('skipped checks carry no gauges', () => {
  const s = sample('advanced').map((f) => ({ ...f, lm: f.lm.map((p, j) => (j >= 25 ? { ...p, v: 0.1 } : p)) }));
  const r = run(s);
  for (const k of ['knees', 'legs']) assert.deepEqual(r.checks.find((c) => c.key === k).gauges, []);
});

test('rhythm is reported in real seconds and survives slow motion', () => {
  for (const k of KEYS) {
    const t = clean[k].tempo;
    for (const part of ['toss', 'swing', 'finish']) assert.ok(t[part] > 0 && t[part] < 2, `${k} ${part} = ${t[part]}`);
  }
  // 120 fps played back at 30 fps: every timestamp 4× later
  const slow = run(sample('advanced', { fps: 120 }).map((f) => ({ ...f, t: f.t * 4 })));
  assert.ok(slow.ok && slow.slowMotion > 1, 'slow motion detected');
  assert.ok(Math.abs(slow.tempo.swing - clean.advanced.tempo.swing) < 0.15, `swing ${slow.tempo.swing} vs ${clean.advanced.tempo.swing}`);
});

test('telemetry traces line up with the phases and the reach measurement', () => {
  for (const k of KEYS) {
    const r = clean[k], T = FS.telemetry(r);
    const n = T.t.length;
    assert.ok(n > 20);
    for (const key of ['hand', 'toss', 'hip', 'knee', 'elbow']) assert.equal(T[key].length, n);
    const ph = Object.fromEntries(r.phases.map((p) => [p.key, p.t]));
    assert.ok(T.t[0] <= ph.ready && T.t[n - 1] >= ph.finish);
    // the racket hand is highest near contact
    const top = T.t[T.hand.indexOf(Math.max(...T.hand))];
    assert.ok(Math.abs(top - ph.contact) < 0.12, `${k}: hand peak ${top} vs contact ${ph.contact}`);
    // standing hips sit around half the body height
    assert.ok(T.hip[0] > 0.4 && T.hip[0] < 0.65, `${k}: hips ${T.hip[0]}`);
  }
  assert.equal(FS.telemetry({ ok: false }), null);
});

// ---------------------------------------------------------------- any camera angle
// test/serve3d.js films the same three serves in 3D from any direction (see its header for the
// angles: 0 = side fence, 90 = behind, 180 = other side, 270 = from the net).
const S3 = require('./serve3d.js');
const ANGLES = Array.from({ length: 24 }, (_, i) => i * 15);
const shot = (k, o) => FS.analyze(S3.film(k, o));

test('the same serve gets about the same score from every direction', () => {
  // The three serves stay in their own bands, so a player isn't rated a level up or down
  // because of where the phone stood.
  for (const [k, lo, hi] of [['advanced', 88, 100], ['intermediate', 50, 80], ['beginner', 10, 42]]) {
    for (const az of ANGLES) {
      const r = shot(k, { az });
      assert.equal(r.ok, true, `${k} from ${az}: ${r.message}`);
      assert.equal(r.hand, 'right');
      assert.ok(r.overall >= lo && r.overall <= hi, `${k} from ${az}: ${r.overall} not in ${lo}..${hi}`);
    }
  }
});

test('phases do not depend on the camera angle', () => {
  for (const k of KEYS) for (const az of ANGLES) {
    const t = shot(k, { az }).phases.find((p) => p.key === 'contact').t;
    assertClose(t, S3.T_CONTACT[k], 0.07, `${k} from ${az}: contact`);
  }
});

test('the camera angle is worked out for right- and left-handers', () => {
  const want = { 0: 'side', 90: 'behind', 180: 'side', 270: 'front' };
  for (const k of KEYS) for (const az of [0, 90, 180, 270]) {
    assert.equal(shot(k, { az, zNoise: 0.05 }).view.key, want[az], `${k} from ${az}`);
    const l = shot(k, { az, zNoise: 0.05, lefty: true });
    assert.equal(l.hand, 'left');
    assert.equal(l.view.key, want[az], `left-handed ${k} from ${az}`);
  }
});

test('knee angle, shoulder tilt and contact height match the real 3D body from every side', () => {
  for (const k of KEYS) for (const az of ANGLES) {
    const r = shot(k, { az }), i = r.phases.find((p) => p.key === 'trophy').i;
    const q = S3.truthAt(S3.poseAt(k, i / 30));
    assertClose(r.metrics.kneeAngle, q.knee, 36, `${k} from ${az}: knee`);
    assertClose(r.metrics.shoulderTilt, q.shoulderTilt, 8, `${k} from ${az}: tilt`);
    assertClose(r.metrics.impactHeight, shot(k, { az: 0 }).metrics.impactHeight, 0.12, `${k} from ${az}: contact height`);
  }
});

test('from behind or the net, checks that cannot be seen are skipped, not guessed', () => {
  for (const k of KEYS) for (const az of [90, 270]) {
    const r = shot(k, { az }), c = Object.fromEntries(r.checks.map((x) => [x.key, x]));
    assert.equal(c.trophy.score, null);
    assert.equal(c.trophy.skipped, 'angle');
    for (const key of ['toss', 'reach']) {
      assert.equal(c[key].partial, true, key);
      assert.ok(c[key].gauges.length && c[key].gauges.every((g) => !g.sideOnly), `${key} still shows an arm angle`);
    }
    for (const key of ['knees', 'legs']) assert.ok(c[key].score != null && !c[key].partial, key);
    assert.ok(r.focus.every((x) => x.score != null));
    assert.ok(r.warnings.some((w) => /film one more serve from the side/.test(w)));
    assert.ok(FS.telemetry(r).elbow.every((v) => v == null), 'elbow trace should be empty');
  }
  const side = shot('advanced', { az: 0 });
  assert.ok(side.checks.every((x) => x.score != null && !x.partial));
  assert.equal(side.warnings.length, 0);
});

test('a racket hand hidden behind the body skips the follow-through', () => {
  const fr = S3.film('advanced', { az: 90 }), c = Math.round(S3.T_CONTACT.advanced * 30);
  fr.forEach((f, i) => { if (i > c + 3) f.lm[16] = { ...f.lm[16], v: 0.3 }; });
  const fin = FS.analyze(fr).checks.find((x) => x.key === 'finish');
  assert.equal(fin.score, null);
  assert.equal(fin.skipped, 'angle');
});

test('camera distance and height barely move the score', () => {
  for (const k of KEYS) for (const az of [0, 90, 180, 270]) {
    const base = shot(k, { az }).overall;
    for (const o of [{ dist: 3 }, { dist: 8 }, { dist: 12 }, { height: 0.3 }, { height: 1.3 }]) {
      assertClose(shot(k, { az, ...o }).overall, base, 10, `${k} from ${az}, ${JSON.stringify(o)}`);
    }
  }
});

test('without 3D points an end-on clip is still recognised', () => {
  for (const k of KEYS) {
    assert.equal(shot(k, { az: 90, three: false }).view.key, 'end');
    assert.equal(shot(k, { az: 0, three: false }).view.key, 'side');
  }
});

test('too little in view: no overall score, but the visible checks still count', () => {
  const fr = S3.film('advanced', { az: 90 }), c = Math.round(S3.T_CONTACT.advanced * 30);
  fr.forEach((f, i) => {
    for (let j = 25; j < 33; j++) f.lm[j] = { ...f.lm[j], v: 0.1 };
    if (i > c + 3) f.lm[16] = { ...f.lm[16], v: 0.3 };
  });
  const r = FS.analyze(fr);
  assert.equal(r.ok, true);
  assert.equal(r.overall, null);
  assert.ok(r.checks.some((x) => x.score != null));
});

// ---------------------------------------------------------------- coaching evidence (docs/coaching-evidence.md)
test('trophy: an elbow in line with 25 degree tilted shoulders scores full marks, a hanging arm scores none', () => {
  // The upper arm is 0.186 body heights long. In line with a 25° tilt it sits 0.079 below the shoulder joint.
  const g = clean.advanced.checks.find((c) => c.key === 'trophy').gauges.find((x) => /Elbow height/.test(x.label));
  const inLine = -100 * 0.186 * Math.sin((25 * Math.PI) / 180), hanging = -100 * 0.186;
  assert.ok(inLine >= g.good, `in line ${inLine} vs great end ${g.good}`);
  assert.ok(hanging <= g.bad, `hanging ${hanging} vs low end ${g.bad}`);
});

test('elite 10 year olds would rate "great" on arm at contact and front knee', () => {
  const gauge = (key, re) => clean.advanced.checks.find((c) => c.key === key).gauges.find((x) => re.test(x.label));
  const score = (g, v) => (100 * (v - g.bad)) / (g.good - g.bad);
  assert.ok(score(gauge('reach', /Arm at contact/), 180 - 43) >= 80);   // 42-44° elbow flexion
  assert.ok(score(gauge('knees', /Front knee/), 180 - 59) >= 80);       // 55-61° knee flexion
});

test('drills need only a racket, balls and a fence', () => {
  for (const c of clean.beginner.checks) assert.doesNotMatch(c.drill, /mirror|window|tape|cone|bucket|towel/i, c.key);
});
