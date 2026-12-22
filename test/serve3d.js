// A serve in 3D, for testing the engine from any camera position.
//
// makeSample() in src/engine.js is a flat drawing seen from the side, so it can't say what
// happens when the phone stands somewhere else. This builds the same three serves (advanced,
// intermediate, beginner) as real 3D body points, computes the true angles and heights from
// them, and films them with a virtual phone at any angle, distance and height.
//
// Axes (body heights): X toward the net, Y up, Z to a right-hander's side of the court, which
// is where the chest points in the ready stance. Camera angle `az` walks around the player:
//    0 = side fence, seeing the chest      90 = behind the baseline
//  180 = other side, seeing the back      270 (-90) = from the net
'use strict';

const rad = (d) => (d * Math.PI) / 180, deg = (r) => (r * 180) / Math.PI;
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a) => Math.sqrt(dot(a, a));
const unit = (a) => mul(a, 1 / (len(a) || 1e-9));
const angle = (a, b, c) => deg(Math.acos(Math.max(-1, Math.min(1, dot(unit(sub(a, b)), unit(sub(c, b)))))));

const SEG = { thigh: 0.245, shin: 0.246, ankle: 0.039, trunk: 0.288, neck: 0.10, up: 0.186, fore: 0.146, shW: 0.095, hipW: 0.05, foot: 0.13, sweet: 0.29 };

// Columns: t, then
//  px drop lift   hips forward / dropped / raised by a jump
//  trunk side     trunk lean toward the net / toward the left (degrees)
//  tilt           toss shoulder above the hitting shoulder (degrees)
//  shYaw hipYaw   how far shoulders and hips have turned from side-on to facing the net
//  tU tF hU hF    toss and hitting upper arm and forearm: angle from straight up in the
//                 net direction, same meaning as in makeSample()
//  tZ hZ          sideways lean of each arm (+ = toward the chest side of the ready stance)
//  rk             racket angle    ffx bfx bfLift  feet
const COLS = ['t', 'px', 'drop', 'lift', 'trunk', 'side', 'tilt', 'shYaw', 'hipYaw', 'tU', 'tF', 'hU', 'hF', 'tZ', 'hZ', 'rk', 'ffx', 'bfx', 'bfLift'];
const ADV = [
  [0.00, -0.03, 0.00, 0.00, 0, 0, 0, 10, 10, 165, 95, 178, 100, 20, 20, 80, 0.14, -0.16, 0.00],
  [0.35, -0.06, 0.01, 0.00, -3, 0, 2, 0, 5, 178, 175, 186, 188, 10, 10, 200, 0.14, -0.16, 0.00],
  [0.80, 0.00, 0.05, 0.00, -10, 0, 16, -8, 5, 35, 32, 248, 232, 10, 5, 245, 0.14, -0.10, 0.00],
  [1.10, 0.05, 0.09, 0.00, -16, 0, 22, -10, 10, 8, 4, 254, 342, 5, 5, 332, 0.14, -0.05, 0.02],
  [1.36, 0.08, 0.04, 0.01, -6, 10, 20, 35, 40, 60, 110, 332, 195, -10, 10, 176, 0.14, -0.04, 0.03],
  [1.48, 0.13, 0.00, 0.10, 16, 20, -30, 70, 60, 150, 125, 364, 380, -10, 5, 380, 0.15, -0.02, 0.05],
  [1.66, 0.20, 0.00, 0.05, 30, 12, -22, 95, 75, 170, 150, 450, 470, -10, -25, 500, 0.19, 0.00, 0.08],
  [1.98, 0.28, 0.06, 0.00, 36, 5, -10, 110, 85, 172, 160, 498, 522, -10, -30, 528, 0.30, 0.04, 0.24],
  [2.60, 0.29, 0.03, 0.00, 24, 0, -6, 100, 85, 176, 170, 504, 528, -5, -20, 534, 0.30, 0.06, 0.10],
];
const BEG = [
  [0.00, -0.03, 0.00, 0.00, 0, 0, 0, 25, 25, 165, 95, 178, 100, 20, 20, 80, 0.14, -0.16, 0.00],
  [0.35, -0.05, 0.00, 0.00, -1, 0, 1, 20, 20, 176, 172, 184, 186, 10, 10, 196, 0.14, -0.16, 0.00],
  [0.70, -0.03, 0.01, 0.00, -2, 0, 4, 20, 20, 75, 40, 220, 250, 10, 5, 262, 0.14, -0.16, 0.00],
  [0.95, -0.02, 0.02, 0.00, -3, 0, 6, 20, 20, 30, -15, 212, 332, 5, 5, 300, 0.14, -0.16, 0.00],
  [1.10, -0.01, 0.01, 0.00, -1, 2, 4, 35, 30, 70, 100, 288, 262, 0, 10, 236, 0.14, -0.16, 0.00],
  [1.25, 0.01, 0.00, 0.00, 3, 5, -6, 60, 40, 125, 150, 336, 400, 0, 5, 410, 0.14, -0.15, 0.00],
  [1.42, 0.02, 0.00, 0.00, 8, 3, -6, 75, 45, 150, 160, 398, 440, 0, -15, 462, 0.14, -0.15, 0.00],
  [1.70, 0.03, 0.00, 0.00, 9, 0, -5, 80, 50, 165, 165, 418, 462, 0, -20, 472, 0.14, -0.15, 0.00],
  [2.20, 0.03, 0.00, 0.00, 6, 0, -3, 70, 50, 172, 170, 424, 468, 0, -15, 476, 0.14, -0.15, 0.00],
];
const blend = (a, b, k) => a.map((r, i) => r.map((v, j) => v + (b[i][j] - v) * k));
const SERVES = { advanced: ADV, intermediate: blend(ADV, BEG, 0.6), beginner: BEG };
const T_CONTACT = { advanced: 1.48, intermediate: 1.48 * 0.4 + 1.25 * 0.6, beginner: 1.25 };

function keyframe(kf, t) { // cubic Hermite, like the 2D sample
  let i = 0;
  while (i < kf.length - 2 && t > kf[i + 1][0]) i++;
  const p1 = kf[i], p2 = kf[i + 1], p0 = kf[Math.max(0, i - 1)], p3 = kf[Math.min(kf.length - 1, i + 2)];
  const dt = p2[0] - p1[0], k = Math.max(0, Math.min(1, (t - p1[0]) / dt));
  const h = [2 * k ** 3 - 3 * k ** 2 + 1, k ** 3 - 2 * k ** 2 + k, -2 * k ** 3 + 3 * k ** 2, k ** 3 - k ** 2];
  return Object.fromEntries(COLS.map((c, j) => {
    if (!j) return [c, t];
    const m1 = ((p2[j] - p0[j]) / (p2[0] - p0[0] || 1)) * dt, m2 = ((p3[j] - p1[j]) / (p3[0] - p1[0] || 1)) * dt;
    return [c, h[0] * p1[j] + h[1] * m1 * (j ? 0.5 : 0) + h[2] * p2[j] + h[3] * m2 * 0.5];
  }));
}

function pose3(p) {
  // direction `a` degrees from straight up toward the net, leaning z degrees sideways
  const dir = (a, z = 0) => [Math.sin(rad(a)) * Math.cos(rad(z)), Math.cos(rad(a)) * Math.cos(rad(z)), Math.sin(rad(z))];
  const left = (yaw, tilt = 0) => [Math.cos(rad(yaw)) * Math.cos(rad(tilt)), Math.sin(rad(tilt)), -Math.sin(rad(yaw)) * Math.cos(rad(tilt))];
  const chest = (yaw) => [Math.sin(rad(yaw)), 0, Math.cos(rad(yaw))];
  const fA = [p.ffx, SEG.ankle + p.lift, 0.02], bA = [p.bfx, SEG.ankle + p.lift + p.bfLift, -0.03];
  const hipC = [p.px, SEG.ankle + (SEG.thigh + SEG.shin) * 0.985 - p.drop + p.lift, 0];
  const lHip = add(hipC, mul(left(p.hipYaw), SEG.hipW)), rHip = add(hipC, mul(left(p.hipYaw), -SEG.hipW));
  // Knees bend the way the toes point: the front foot about 45 degrees to the net, the back
  // foot along the baseline, both turning with the hips.
  const knee = (hip, ank, pole) => {
    const ax = sub(ank, hip), d = Math.min(len(ax), SEG.thigh + SEG.shin - 1e-4), u = unit(ax);
    const a = (SEG.thigh ** 2 - SEG.shin ** 2 + d * d) / (2 * d), h = Math.sqrt(Math.max(0, SEG.thigh ** 2 - a * a));
    return add(add(hip, mul(u, a)), mul(unit(sub(pole, mul(u, dot(pole, u)))), h));
  };
  const fToe = chest(45 + 0.3 * p.hipYaw), bToe = chest(5 + 0.8 * p.hipYaw);
  const trunk = unit([Math.sin(rad(p.trunk)), Math.cos(rad(p.trunk)) * Math.cos(rad(p.side)), -Math.sin(rad(p.side))]);
  const shC = add(hipC, mul(trunk, SEG.trunk)), sl = left(p.shYaw, p.tilt);
  const lSh = add(shC, mul(sl, SEG.shW)), rSh = add(shC, mul(sl, -SEG.shW));
  const lEl = add(lSh, mul(dir(p.tU, p.tZ), SEG.up)), lWr = add(lEl, mul(dir(p.tF, p.tZ), SEG.fore));
  const rEl = add(rSh, mul(dir(p.hU, p.hZ), SEG.up)), rWr = add(rEl, mul(dir(p.hF, p.hZ), SEG.fore));
  const face = unit(add(chest(p.shYaw * 0.6 + 25), [0, p.t > 0.6 && p.t < 1.5 ? 0.5 : 0, 0]));
  const head = add(shC, mul(trunk, SEG.neck)), nose = add(head, mul(face, 0.055));
  const foot = (a, d, lifted) => ({ toe: add([a[0], a[1] - SEG.ankle + (lifted ? 0.0 : 0.012), a[2]], mul(d, SEG.foot * 0.8)), heel: add([a[0], a[1] - SEG.ankle + 0.012, a[2]], mul(d, -0.03)) });
  const ff = foot(fA, fToe, p.lift > 0.02), bf = foot(bA, bToe, p.lift + p.bfLift > 0.02);
  return { t: p.t, head, face, nose, lSh, rSh, lEl, rEl, lWr, rWr, lHip, rHip, lKn: knee(lHip, fA, fToe), rKn: knee(rHip, bA, bToe), lAn: fA, rAn: bA,
    lHeel: ff.heel, rHeel: bf.heel, lToe: ff.toe, rToe: bf.toe, racket: add(rWr, mul(dir(p.rk, p.hZ), 0.40)) };
}
const poseAt = (key, t) => pose3(keyframe(SERVES[key], t));
const duration = (key) => SERVES[key][SERVES[key].length - 1][0];

// The real answers, straight from the 3D body, at a given moment.
function truthAt(q) {
  const s = sub(q.lSh, q.rSh);
  return {
    knee: angle(q.lHip, q.lKn, q.lAn), tossElbow: angle(q.lSh, q.lEl, q.lWr), hitElbow: angle(q.rSh, q.rEl, q.rWr),
    tossLean: deg(Math.acos(unit(sub(q.lWr, q.lSh))[1])), shoulderTilt: deg(Math.atan2(s[1], Math.hypot(s[0], s[2]))),
    elbowHeight: q.rEl[1] - q.rSh[1], hipY: (q.lHip[1] + q.rHip[1]) / 2, wristY: q.rWr[1],
  };
}

const IDX = { nose: 0, lSh: 11, rSh: 12, lEl: 13, rEl: 14, lWr: 15, rWr: 16, lHip: 23, rHip: 24, lKn: 25, rKn: 26, lAn: 27, rAn: 28, lHeel: 29, rHeel: 30, lToe: 31, rToe: 32 };

// A phone `dist` body heights away, `height` above the court, aimed at the player.
function camera({ az = 0, dist = 4.5, height = 0.8, aim = 0.72 } = {}) {
  const a = rad(az), eye = [-Math.sin(a) * dist, height, Math.cos(a) * dist];
  const f = unit(sub([0.05, aim, 0], eye)), r = unit([-f[2], 0, f[0]]), up = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
  return { eye, f, r, up };
}

// Film the serve. Returns frames in the engine's format, with `w` (MediaPipe-style 3D points:
// metres, centred between the hips, x right, y down, z away from the camera).
function film(key, { az = 0, dist, height, fps = 30, noise = 0.002, zNoise = 0, seed = 7, lefty = false, aspect = 16 / 9, fill = 0.55, three = true } = {}) {
  let s = seed >>> 0;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const g = () => Math.sqrt(-2 * Math.log(rnd() + 1e-9)) * Math.cos(2 * Math.PI * rnd());
  const cam = camera({ az, dist, height }), D = dist || 4.5, zoom = fill * D;
  const frames = [];
  for (let i = 0; i / fps <= duration(key) + 1e-9; i++) {
    const q = poseAt(key, i / fps), lm = [], w = [], hip = mul(add(q.lHip, q.rHip), 0.5);
    const put = (j, P) => {
      if (lefty) P = [P[0], P[1], -P[2]];
      const d = sub(P, cam.eye), z = dot(d, cam.f), h = sub(P, lefty ? [hip[0], hip[1], -hip[2]] : hip);
      lm[j] = { x: aspect / 2 + (zoom * dot(d, cam.r)) / z + noise * g(), y: 0.52 - (zoom * dot(d, cam.up)) / z + noise * g(), v: 1 };
      w[j] = { x: 1.7 * dot(h, cam.r), y: -1.7 * dot(h, cam.up), z: 1.7 * dot(h, cam.f) + zNoise * g() };
    };
    for (const [name, j] of Object.entries(IDX)) put(lefty && j ? (j % 2 ? j + 1 : j - 1) : j, q[name]);
    for (let j = 1; j <= 10; j++) { lm[j] = { ...lm[0] }; w[j] = { ...w[0] }; }
    for (const [j, k] of [[17, 15], [19, 15], [21, 15], [18, 16], [20, 16], [22, 16]]) { lm[j] = { ...lm[k] }; w[j] = { ...w[k] }; }
    frames.push(three ? { t: i / fps, lm, w } : { t: i / fps, lm });
  }
  return frames;
}

module.exports = { film, poseAt, truthAt, duration, camera, T_CONTACT, IDX };
