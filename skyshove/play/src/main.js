import * as THREE from 'three';
import { buildWorld } from './world.js';
import { Tracker } from './track.js';

const Q = new URLSearchParams(location.search);
const $ = id => document.getElementById(id);
const SIM = Q.has('sim'), NOCAM = Q.has('nocam');
const CONTACT_PAD = .12;
const GAIN = +(Q.get('gain') || 2.4), G = 8.5, BODY_R = .45, HAND_R = .2;

// ---- scene -----------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ canvas: $('c'), antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x7fc4ff); scene.fog = new THREE.Fog(0x9fd6ff, 25, 130);
scene.add(new THREE.HemisphereLight(0xdff2ff, 0x5a4a8a, 1.5));
const sun = new THREE.DirectionalLight(0xfff0cc, 2.2); sun.position.set(30, 50, 20); scene.add(sun);
const camera = new THREE.PerspectiveCamera(72, 1, .05, 400); scene.add(camera);
const world = buildWorld(scene);
const sunDisc = new THREE.Mesh(new THREE.CircleGeometry(14, 32), new THREE.MeshBasicMaterial({ color: 0xfff1b0, fog: false }));
sunDisc.position.set(120, 120, 80); scene.add(sunDisc);

// gloves: big, saturated, readable from across the room
function glove(color) {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: .55, flatShading: true, transparent: true });
  const palm = new THREE.Mesh(new THREE.IcosahedronGeometry(HAND_R, 1), mat); g.add(palm);
  for (let i = 0; i < 4; i++) { const f = new THREE.Mesh(new THREE.CapsuleGeometry(.04, .16, 3, 6), mat); f.position.set((i - 1.5) * .075, .17, -.03); g.add(f); }
  const th = new THREE.Mesh(new THREE.CapsuleGeometry(.045, .12, 3, 6), mat); th.position.set(.17 * (color === 0x46e6ff ? 1 : -1), .05, 0); th.rotation.z = color === 0x46e6ff ? -1 : 1; g.add(th);
  const ring = new THREE.Mesh(new THREE.RingGeometry(.26, .34, 24), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, side: THREE.DoubleSide }));
  g.add(ring); g.userData = { mat, ring, base: new THREE.Color(color), pulse: 0 };
  g.scale.setScalar(.75); scene.add(g); return g;
}
const gloves = [glove(0x46e6ff), glove(0xff9a3d)];

// ---- state -----------------------------------------------------------------
const S = { mode: 'title', t: 0, running: false, best: +(localStorage.getItem('skyshove.best') || 0), sparks: 0 };
const body = new THREE.Vector3(0, .5 + .02, 0), vel = new THREE.Vector3();
let yaw = 0, cpIdx = 0, shake = 0;
const handT = [new THREE.Vector3(-.5, -.5, -.8), new THREE.Vector3(.5, -.5, -.8)];   // body-frame target from tracking
const handL = handT.map(v => v.clone());                                              // smoothed
const handPrev = handT.map(v => new THREE.Vector3());
const contact = [false, false];
const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3(), tmp3 = new THREE.Vector3();

const tracker = new Tracker($('v'), $('ov'));
if (!NOCAM && !SIM) tracker.start().catch(e => {
  tracker.status = 'ERR ' + e.message; console.error(e);
  // No camera (denied, none attached, or a phone browser without WebGL GPU): offer the scripted-hands demo instead.
  center(`<h1>SKYSHOVE</h1><p>This game needs a webcam, and the browser said no (${String(e.name || e.message).replace(/[<>&]/g, '')}).</p><p style="pointer-events:auto"><a style="color:#ffd84a" href="?sim">Watch it play itself with scripted hands</a> · <a style="color:#46e6ff" href="../">back</a></p>`);
});
let seenStamp = 0, latency = 0, latEma = 0, latMax = 0; const latBuf = [];
const pct = p => { if (!latBuf.length) return 0; const a = [...latBuf].sort((x, y) => x - y); return a[Math.min(a.length - 1, Math.floor(a.length * p))]; };

// map tracked palm (mirrored image coords + palm size) to body-frame metres
function mapHand(h, side) {
  const lx = (h.x - .5) * 3.0;
  const ly = -.35 + (.5 - h.y) * 2.4;
  const depth = THREE.MathUtils.clamp((h.s - .06) / .14, 0, 1);   // bigger palm = nearer the camera
  const lz = -.3 - depth * 1.6;   // reach toward the screen (bigger palm) = glove further ahead; pull toward the chest = smaller palm
  return [lx, ly, lz];
}

// ---- simulated hands for ?sim (bench without a camera) ----------------------
function simHands(t) {
  const ph = t * 2.6;
  for (let i = 0; i < 2; i++) {
    const p = ph + i * 0.35;
    handT[i].set((i ? .45 : -.45), -.15 - Math.max(0, Math.sin(p)) * .9 + Math.max(0, -Math.sin(p)) * .35, -.8);
  }
}

// ---- physics ----------------------------------------------------------------
function closest(b, p, out) { return out.set(Math.max(b.min.x, Math.min(p.x, b.max.x)), Math.max(b.min.y, Math.min(p.y, b.max.y)), Math.max(b.min.z, Math.min(p.z, b.max.z))); }
function sphereHit(p, r, outN) {   // deepest overlapping solid; returns penetration or 0
  let best = 0;
  for (const b of world.solids) {
    closest(b, p, tmp2); tmp3.subVectors(p, tmp2); const d = tmp3.length();
    if (d < r) {
      let pen, n;
      if (d > 1e-5) { pen = r - d; n = tmp3.clone().multiplyScalar(1 / d); }
      else { // centre inside: push out along the shallowest axis
        const dx = Math.min(p.x - b.min.x, b.max.x - p.x), dy = Math.min(p.y - b.min.y, b.max.y - p.y), dz = Math.min(p.z - b.min.z, b.max.z - p.z);
        n = new THREE.Vector3(); if (dy <= dx && dy <= dz) n.y = (p.y - b.min.y < b.max.y - p.y) ? -1 : 1; else if (dx <= dz) n.x = (p.x - b.min.x < b.max.x - p.x) ? -1 : 1; else n.z = (p.z - b.min.z < b.max.z - p.z) ? -1 : 1;
        pen = r + Math.min(dx, dy, dz);
      }
      if (pen > best) { best = pen; outN.copy(n); }
    }
  }
  return best;
}

let grounded = false;
const _n = new THREE.Vector3(), _d = new THREE.Vector3(), _push = new THREE.Vector3(), _hw = new THREE.Vector3();
function step(dt, now) {
  // 1. hands follow tracking (exponential smoothing at 60 Hz hides the 30 Hz camera cadence)
  const k = 1 - Math.exp(-dt / .03);
  const pushTotal = new THREE.Vector3(); let anyContact = false;
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  for (let i = 0; i < 2; i++) {
    handPrev[i].copy(handL[i]);
    handL[i].lerp(handT[i], k);
    _d.subVectors(handL[i], handPrev[i]);
    // rotate body-frame delta/offset into world by yaw
    const rot = (v, o) => o.set(v.x * cy + v.z * sy, v.y, -v.x * sy + v.z * cy);
    rot(_d, _d);
    rot(handL[i], _hw); _hw.add(body);
    contact[i] = false;
    const pen = sphereHit(_hw, HAND_R + CONTACT_PAD, _n);
    if (pen > 0) {
      contact[i] = true; anyContact = true;
      const vn = _d.dot(_n);
      if (_d.length() / dt > .06) {      // hand pressing into OR dragging along the surface: the body is pushed the other way
        // normal part pushes body along +n; tangential drag pulls body opposite the hand slide (friction 0.35)
        _push.copy(_n).multiplyScalar(-Math.min(0, vn)).addScaledVector(tmp.copy(_d).addScaledVector(_n, -vn), -.55).multiplyScalar(GAIN);
        pushTotal.add(_push);
        shake = Math.min(1, shake + _push.length() * .6);
        registerPush(i, _hw, _n, _push);
      }
      _hw.addScaledVector(_n, Math.max(0, pen - CONTACT_PAD));               // glove rests on the surface
    }
    gloves[i].position.copy(_hw);
    gloves[i].rotation.set(-.4 + Math.min(.6, Math.max(-.6, (handL[i].y + .4) * .5)), -yaw, 0);
  }
  if (pushTotal.lengthSq() > 0) {
    if (pushTotal.length() > .7) pushTotal.setLength(.7);
    body.add(pushTotal);
    vel.lerp(tmp.copy(pushTotal).multiplyScalar(1 / dt), .75);
    if (vel.length() > 16) vel.setLength(16);
    if (!S.running && S.mode === 'play') { S.running = true; S.t = 0; }
  } else {
    vel.y -= G * dt;
    vel.multiplyScalar(1 - .12 * dt);
    body.addScaledVector(vel, dt);
  }
  // 2. body vs world (3 relaxation passes), standing friction
  grounded = false;
  for (let it = 0; it < 3; it++) {
    const pen = sphereHit(body, BODY_R, _n);
    if (pen <= 0) break;
    body.addScaledVector(_n, pen);
    const vn = vel.dot(_n); if (vn < 0) vel.addScaledVector(_n, -vn * 1.0);
    if (_n.y > .6) { grounded = true; vel.x *= .9; vel.z *= .9; }
  }
  for (let i = 0; i < 2; i++) {
    const u = gloves[i].userData; u.pulse = Math.max(0, u.pulse - dt * 3.2);
    u.ring.material.opacity = Math.max(contact[i] ? .35 : 0, u.pulse); u.ring.scale.setScalar(1 + (1 - u.pulse) * 1.6 * (u.pulse > 0));
    u.mat.emissiveIntensity = .55 + u.pulse * 1.6;
  }
  // 3. sparks, crown, checkpoints, fall
  for (const sp of world.sparks) {
    sp.mesh.rotation.y += dt * 2.5; sp.mesh.rotation.x += dt;
    if (!sp.got && sp.mesh.position.distanceTo(body) < 1.4) { sp.got = true; sp.mesh.visible = false; S.sparks++; S.t = Math.max(0, S.t - 0); flash = 1; }
  }
  world.crown.rotation.y += dt * 1.5; world.crown.rotation.x += dt * .7;
  for (let i = cpIdx + 1; i < world.checkpoints.length; i++) {
    const c = world.checkpoints[i];
    if (Math.abs(body.x - c.x) < 1.8 && Math.abs(body.z - c.z) < 1.8 && body.y > c.y - .6 && body.y < c.y + 1.2 && grounded) cpIdx = i;
  }
  if (S.mode === 'play' && body.distanceTo(tmp.set(world.top.x, world.top.y + 3.2, world.top.z)) < 1.6) win();
  if (body.y < world.checkpoints[cpIdx].y - 9) respawn();
  // camera yaw eases toward the next island so only the hands steer
  const nxt = world.checkpoints[Math.min(cpIdx + 1, world.checkpoints.length - 1)];
  const want = Math.atan2(-(nxt.x - body.x), -(nxt.z - body.z));
  let dy = want - yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
  yaw += dy * (1 - Math.exp(-dt / .9)) * ((S.mode === 'play' || S.mode === 'tut') ? 1 : 0);
  if (S.running) S.t += dt;
}
let flash = 0;
function respawn() { const c = world.checkpoints[cpIdx]; body.set(c.x, c.y + .47, c.z); vel.set(0, 0, 0); }
function win() {
  S.mode = 'won'; S.running = false;
  const t = S.t; if (!S.best || t < S.best) { S.best = t; localStorage.setItem('skyshove.best', t); }
  center(`<h1>CROWNED</h1><p>${t.toFixed(1)} s &nbsp;·&nbsp; best ${S.best.toFixed(1)} s &nbsp;·&nbsp; ${S.sparks} sparks</p><p>Raise both hands (or press R) to climb again</p>`);
}

// ---- push feedback: burst on the glove + speed lines ---------------------------
const NP = 160, pPos = new Float32Array(NP * 3), pVel = new Float32Array(NP * 3), pLife = new Float32Array(NP); let pHead = 0;
const pGeo = new THREE.BufferGeometry(); pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
const pts = new THREE.Points(pGeo, new THREE.PointsMaterial({ color: 0xfff2a0, size: .14, sizeAttenuation: true, transparent: true, depthWrite: false, fog: false }));
pts.frustumCulled = false; scene.add(pts); pPos.fill(1e4);
function burst(pos, n, power) {
  for (let k = 0; k < 18; k++) {
    const j = pHead++ % NP, a = Math.random() * 6.283, b = (Math.random() - .3) * 2;
    pPos.set([pos.x, pos.y, pos.z], j * 3);
    pVel.set([Math.cos(a) * 2 + n.x * 3 * power, b * 2 + n.y * 3 * power, Math.sin(a) * 2 + n.z * 3 * power], j * 3); pLife[j] = .55;
  }
}
function updateBurst(dt) {
  for (let j = 0; j < NP; j++) { if (pLife[j] <= 0) { pPos[j * 3 + 1] = 1e4; continue; } pLife[j] -= dt; for (let c = 0; c < 3; c++) pPos[j * 3 + c] += pVel[j * 3 + c] * dt; pVel[j * 3 + 1] -= 6 * dt; }
  pGeo.attributes.position.needsUpdate = true;
}
const NL = 56, lineBase = [], lGeo = new THREE.BufferGeometry(), lPos = new Float32Array(NL * 6);
for (let i = 0; i < NL; i++) lineBase.push(new THREE.Vector3((Math.random() - .5) * 9, (Math.random() - .5) * 6, -2 - Math.random() * 12));
lGeo.setAttribute('position', new THREE.BufferAttribute(lPos, 3));
const lines = new THREE.LineSegments(lGeo, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, fog: false, depthTest: false }));
lines.frustumCulled = false; lines.renderOrder = 5; camera.add(lines);
const _vc = new THREE.Vector3();
function updateLines(dt, speed) {
  lines.material.opacity = Math.max(0, Math.min(.75, (speed - 2.5) / 7));
  if (lines.material.opacity <= 0) return;
  _vc.copy(vel).applyAxisAngle(THREE.Object3D.DEFAULT_UP, -yaw); const dir = _vc.clone().normalize(), len = Math.min(3, speed * .22);
  for (let i = 0; i < NL; i++) {
    const p = lineBase[i]; p.addScaledVector(_vc, -dt);
    if (p.x < -4.5) p.x += 9; if (p.x > 4.5) p.x -= 9; if (p.y < -3) p.y += 6; if (p.y > 3) p.y -= 6; if (p.z < -14) p.z += 12; if (p.z > -2) p.z -= 12;
    lPos.set([p.x, p.y, p.z, p.x + dir.x * len, p.y + dir.y * len, p.z + dir.z * len], i * 6);
  }
  lGeo.attributes.position.needsUpdate = true;
}
function registerPush(i, pos, n, push) {
  const m = push.length(); if (m < .012) return;
  gloves[i].userData.pulse = 1; burst(pos, n, Math.min(1.5, m * 12));
  tut.acc.up += Math.max(0, push.y);
  tut.acc.fwd += Math.max(0, -(push.x * Math.sin(yaw) + push.z * Math.cos(yaw)));
  if (Math.abs(n.y) < .5) tut.acc.wall += Math.hypot(push.x, push.z);
}

// ---- guided first run ---------------------------------------------------------
const ghost = new THREE.Group(); camera.add(ghost); ghost.visible = false;
const gmat = () => new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: .55, depthTest: false, fog: false });
const gh = new THREE.Group(); { const m = gmat(); gh.add(new THREE.Mesh(new THREE.IcosahedronGeometry(.2, 1), m)); for (let i = 0; i < 4; i++) { const f = new THREE.Mesh(new THREE.CapsuleGeometry(.04, .16, 3, 6), m); f.position.set((i - 1.5) * .075, .17, -.03); gh.add(f); } gh.userData.m = m; }
const arrow = new THREE.Group(); { const m = new THREE.MeshBasicMaterial({ color: 0xffd84a, depthTest: false, fog: false, transparent: true }); const sh = new THREE.Mesh(new THREE.CylinderGeometry(.07, .07, .5, 10), m); sh.position.y = -.1; const hd = new THREE.Mesh(new THREE.ConeGeometry(.17, .3, 12), m); hd.position.y = .3; arrow.add(sh, hd); arrow.userData.m = m; }
[gh, arrow].forEach(o => o.traverse(c => c.renderOrder = 10)); ghost.add(gh, arrow);
const ease = t => t * t * (3 - 2 * t);
function ghostAnim(step, t) {
  const p = (t % 1.7) / 1.7, e = ease(Math.min(1, p / .45)), fade = p < .45 ? 1 : Math.max(0, 1 - (p - .45) / .4);
  gh.userData.m.opacity = .6 * fade; arrow.userData.m.opacity = .4 + .6 * fade;
  const pulse = 1 + .12 * Math.sin(t * 9);
  if (step === 1) { gh.position.set(-.15, .25 - .8 * e, -1.2); arrow.position.set(.35, .15 - .5 * e, -1.2); arrow.rotation.set(0, 0, Math.PI); }
  else if (step === 2) { gh.position.set(-.15, -.4, -1.5 + 1.0 * e); arrow.position.set(.4, -.3, -1.0 + .3 * e); arrow.rotation.set(2.2, 0, 0); }
  else if (step === 3) { gh.position.set(-.1 + .75 * e, -.05, -1.2); arrow.position.set(.5 + .1 * e, .3, -1.2); arrow.rotation.set(0, 0, -Math.PI / 2); }
  arrow.scale.setScalar(.6 * pulse);
}
const STEPS = [
  ['SHOW BOTH HANDS', 'Sit back until the camera sees them. Your gloves turn green.'],
  ['PUSH DOWN, FAST', 'A quick downward push on the floor lifts you off.'],
  ['SWEEP BACK TO FLY FORWARD', 'Keep a hand low and pull it toward your chest.'],
  ['HIT A PILLAR AND PUSH OFF', 'Swing a hand sideways into a yellow pillar.'],
];
let tut = { i: -1, t: 0, done: 0, hold: 0, acc: { up: 0, fwd: 0, wall: 0 }, shown: '' }, bannerT = 0;
function startTutorial() { S.mode = 'tut'; place(); center(''); enterStep(0); }
function enterStep(i) { tut.i = i; tut.t = 0; tut.done = 0; tut.hold = 0; tut.acc = { up: 0, fwd: 0, wall: 0 }; tut.shown = ''; ghost.visible = i >= 1; }
const tutLog = [];
function nextStep(skipped) {
  tutLog.push(skipped ? 'skip' : 'done');
  if (tut.i >= 3) { localStorage.setItem('skyshove.tutdone', '1'); reset(); bannerT = 6; return; }
  enterStep(tut.i + 1);
}
function renderTut() {
  if (S.mode === 'play' && bannerT > 0) {
    const k = `b${Math.ceil(bannerT)}`; if (tut.shown === k) return; tut.shown = k;
    $('tut').innerHTML = `<div class="dots"><b>● ● ● ●</b> <u>●</u></div><h2>GRAB THE SPARKS, REACH THE CROWN</h2><p>Your timer starts on your first push</p>`; return;
  }
  if (S.mode !== 'tut') { if (tut.shown !== '') { $('tut').innerHTML = ''; tut.shown = ''; } return; }
  const left = Math.max(0, Math.ceil(15 - tut.t)), k = `${tut.i}|${tut.done > 0}|${left}`; if (tut.shown === k) return; tut.shown = k;
  const dots = [0, 1, 2, 3, 4].map(j => j < tut.i ? '<b>●</b>' : j === tut.i ? '<u>●</u>' : '●').join(' ');
  $('tut').innerHTML = `<div class="dots">${dots}</div><h2>${STEPS[tut.i][0]}</h2><p>${STEPS[tut.i][1]}</p>` +
    (tut.done > 0 ? '<div class="ok">✓</div>' : `<div class="skip">SPACE to skip · auto-skips in ${left}s</div>`);
}
function updateTut(dt, vis) {
  if (S.mode === 'play' && bannerT > 0) { bannerT -= dt; if (bannerT <= 0) { $('tut').innerHTML = ''; tut.shown = ''; } renderTut(); return; }
  if (S.mode !== 'tut') { ghost.visible = false; return; }
  tut.t += dt;
  if (tut.i >= 1) ghostAnim(tut.i, tut.t);
  if (tut.done > 0) { tut.done -= dt; if (tut.done <= 0) nextStep(false); renderTut(); return; }
  let ok = false;
  if (tut.i === 0) { tut.hold = (vis[0] && vis[1]) ? tut.hold + dt : 0; ok = tut.hold > .8; }
  else if (tut.i === 1) ok = tut.acc.up > .45;
  else if (tut.i === 2) ok = tut.acc.fwd > .2;
  else if (tut.i === 3) ok = tut.acc.wall > .3;
  if (ok) tut.done = .9; else if (tut.t > 15) nextStep(true);
  renderTut();
}

function place() { S.t = 0; S.running = false; S.sparks = 0; cpIdx = 0; body.set(0, .47, 0); vel.set(0, 0, 0); const n = world.checkpoints[1]; yaw = Math.atan2(-n.x, -n.z); world.sparks.forEach(s => { s.got = false; s.mesh.visible = true; }); }
function reset() { S.mode = 'play'; place(); center(''); $('tut').innerHTML = ''; ghost.visible = false; }
function center(html) { $('center').innerHTML = html; }
function title() { center(`<h1>SKYSHOVE</h1><p>Push the ground, walls and pillars with your hands to climb the sky islands.</p><p>Sit back · hands in view · <b>press DOWN on a platform to launch</b></p><p id="st" style="opacity:.8"></p>`); }
title();
addEventListener('keydown', e => { if (S.mode === 'tut' && e.code === 'Space') { nextStep(true); return; } if (e.code === 'Space' || e.code === 'KeyR' || e.code === 'Enter') reset(); });
if (SIM || Q.has('notut')) reset(); else if (Q.has('tutorial') || !localStorage.getItem('skyshove.tutdone')) startTutorial();

// ---- loop -------------------------------------------------------------------
function resize() { const w = innerWidth, h = innerHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); }
addEventListener('resize', resize); resize();
let last = performance.now(), frames = 0, fpsT = last, fps = 0, ftMax = 0, titleHold = 0;
const dbgEl = $('stats');
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(.05, (now - last) / 1000); last = now; frames++; ftMax = Math.max(ftMax, dt * 1000);
  if (now - fpsT > 1000) { fps = frames * 1000 / (now - fpsT); frames = 0; fpsT = now; }
  // apply newest tracking result
  if (SIM) simHands(now / 1000);
  else if (tracker.stamp !== seenStamp) {
    seenStamp = tracker.stamp;
    for (let i = 0; i < 2; i++) { const h = tracker.hands[i]; if (h) { const [x, y, z] = mapHand(h, i); handT[i].set(x, y, z); } }
    latencyPending = tracker.captureTime;
  }
  step(dt, now);
  const vis = [tracker.visible(0, now) || SIM, tracker.visible(1, now) || SIM];
  const green = new THREE.Color(0x35ff7a);
  gloves.forEach((g, i) => { const u = g.userData; u.mat.opacity = vis[i] ? 1 : .35; const c = (S.mode === 'tut' && tut.i === 0 && vis[i]) ? green : u.base; u.mat.color.lerp(c, .2); u.mat.emissive.lerp(c, .2); });
  updateTut(dt, vis); updateBurst(dt);
  if (S.mode === 'title' && (vis[0] && vis[1])) { titleHold += dt; if (titleHold > 1.2) reset(); } else if (S.mode === 'won' && vis[0] && vis[1]) { titleHold += dt; if (titleHold > 6) reset(); } else titleHold = 0;
  // camera
  const speed = vel.length();
  camera.fov = 72 + Math.min(22, speed * 1.6); camera.updateProjectionMatrix();
  camera.position.copy(body); camera.position.y += .45;
  camera.position.x += (Math.random() - .5) * shake * .05; camera.position.y += (Math.random() - .5) * shake * .05; shake *= .85;
  camera.rotation.set(-.05, yaw, 0, 'YXZ');
  updateLines(dt, speed);
  renderer.render(scene, camera);
  // latency: camera-frame capture -> frame submitted to GPU
  if (latencyPending) { latency = performance.now() - latencyPending; latEma += (latency - latEma) * .1; latMax = Math.max(latMax, latency); latBuf.push(latency); if (latBuf.length > 150) latBuf.shift(); latencyPending = 0; }
  // HUD
  $('t').textContent = S.t.toFixed(1); $('h').textContent = Math.max(0, Math.round(body.y)) + ' m';
  $('s').textContent = S.sparks + '/' + world.sparks.length;
  $('hint').style.display = S.mode === 'play' && bannerT <= 0 ? 'block' : 'none';
  $('barfill').style.width = Math.min(100, speed / 12 * 100) + '%';
  if (Q.has('debug') || Q.has('fps') || true) {
    dbgEl.textContent = `fps ${fps.toFixed(0)}  frame max ${ftMax.toFixed(0)} ms\n` +
      `track ${tracker.fps.toFixed(0)} Hz  infer ${tracker.inferMs.toFixed(1)} ms (${tracker.delegate})\n` +
      `latency cam→render p50 ${pct(.5).toFixed(0)} / p95 ${pct(.95).toFixed(0)} ms (${tracker.captureKind || '-'})\n` +
      `hands L${vis[0] ? '●' : '○'} R${vis[1] ? '●' : '○'}  contact ${contact[0] ? 'L' : '-'}${contact[1] ? 'R' : '-'}  speed ${speed.toFixed(1)} m/s\n` +
      `cam: ${tracker.status}`;
  }
  window.__pd = { fps, track: tracker.fps, infer: tracker.inferMs, lat: latEma, latP50: pct(.5), latP95: pct(.95), ftMax, y: body.y, pos: body.toArray(), speed, status: tracker.status, delegate: tracker.delegate, mode: S.mode, tutLog: tutLog.join(','), tut: tut.i, tutDone: tut.done > 0, acc: { ...tut.acc },  running: S.running, sparks: S.sparks, cp: cpIdx, kind: tracker.captureKind, hands: vis, contact: contact.slice(), handT: handT.map(v => v.toArray()) };
  if (frames % 60 === 0) ftMax = 0;
}
let latencyPending = 0;
requestAnimationFrame(frame);
