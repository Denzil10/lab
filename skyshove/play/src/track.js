// Webcam -> hand landmarks (MediaPipe Tasks Hand Landmarker) -> two normalised palm targets.
import { FilesetResolver, HandLandmarker } from 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.4.0/vision_bundle.mjs';

export class Tracker {
  constructor(video, overlay) {
    this.video = video; this.ov = overlay.getContext('2d');
    this.hands = [null, null];      // [left, right] as the player sees them: {x,y,s} x,y in 0..1 mirrored view, s = palm size
    this.lastSeen = [-1e9, -1e9];
    this.stamp = 0;                 // increments on every new result
    this.captureTime = 0;           // performance.now() clock time the camera frame was captured
    this.inferMs = 0; this.fps = 0; this.status = 'init'; this.delegate = '?';
    this._n = 0; this._t0 = performance.now();
  }
  async start({ fakeSrc } = {}) {
    this.status = 'loading model';
    const fs = await FilesetResolver.forVisionTasks('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.4.0/wasm');
    const make = (delegate) => HandLandmarker.createFromOptions(fs, {
      baseOptions: { modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task', delegate },
      runningMode: 'VIDEO', numHands: 2,
      minHandDetectionConfidence: 0.4, minHandPresenceConfidence: 0.4, minTrackingConfidence: 0.4,
    });
    try { this.lm = await make('GPU'); this.delegate = 'GPU'; }
    catch (e) { console.warn('GPU delegate failed, CPU', e); this.lm = await make('CPU'); this.delegate = 'CPU'; }
    this.status = 'camera';
    const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480, frameRate: { ideal: 60 } }, audio: false });
    this.video.srcObject = stream; await this.video.play();
    this.status = 'tracking';
    this._loop();
  }
  _loop() {
    const v = this.video;
    const cb = (now, meta) => {
      if (v.readyState >= 2 && meta.width !== 0) this._detect(now, meta);
      v.requestVideoFrameCallback(cb);
    };
    v.requestVideoFrameCallback(cb);
  }
  _detect(now, meta) {
    const t0 = performance.now();
    let res;
    try { res = this.lm.detectForVideo(this.video, t0); } catch (e) { return; }
    const t1 = performance.now();
    this.inferMs += ((t1 - t0) - this.inferMs) * 0.1;
    // meta.captureTime is on the performance.now() clock for camera frames; fall back to receiveTime / callback time.
    this.captureTime = meta.captureTime ?? meta.receiveTime ?? now;
    this.captureKind = meta.captureTime != null ? 'capture' : meta.receiveTime != null ? 'receive' : 'callback';
    const found = [];
    for (const lm of res.landmarks || []) {
      const w = lm[0], m = lm[9];
      const px = (w.x + m.x) / 2, py = (w.y + m.y) / 2;
      const s = Math.hypot(lm[0].x - lm[9].x, lm[0].y - lm[9].y);
      found.push({ x: 1 - px, y: py, s, lm });   // mirror: the player sees a selfie view
    }
    found.sort((a, b) => a.x - b.x);
    let slots = [null, null];
    if (found.length >= 2) slots = [found[0], found[1]];
    else if (found.length === 1) slots[found[0].x < 0.5 ? 0 : 1] = found[0];
    for (let i = 0; i < 2; i++) if (slots[i]) { this.hands[i] = slots[i]; this.lastSeen[i] = t1; }
    this.stamp++; this._n++;
    if (t1 - this._t0 > 1000) { this.fps = this._n * 1000 / (t1 - this._t0); this._n = 0; this._t0 = t1; }
    this._draw(found);
  }
  visible(i, now) { return now - this.lastSeen[i] < 200; }
  _draw(found) {
    const c = this.ov; c.clearRect(0, 0, 640, 480);
    // overlay canvas is CSS-mirrored together with the video, so draw in raw image coords
    const bones = [[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],[9,13],[13,14],[14,15],[15,16],[13,17],[17,18],[18,19],[19,20],[0,17]];
    c.lineWidth = 3;
    found.forEach(h => {
      c.strokeStyle = h.x < 0.5 ? '#46e6ff' : '#ff9a3d'; c.fillStyle = c.strokeStyle;
      for (const [a, b] of bones) { c.beginPath(); c.moveTo(h.lm[a].x * 640, h.lm[a].y * 480); c.lineTo(h.lm[b].x * 640, h.lm[b].y * 480); c.stroke(); }
      for (const p of h.lm) { c.beginPath(); c.arc(p.x * 640, p.y * 480, 4, 0, 7); c.fill(); }
    });
  }
}
