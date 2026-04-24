// ═══════════════════════════════════════════════════
//  TIME DETECTION
//  Morning:   5:00 AM – 11:59 AM  → BURST PARTICLES
//  Day:      12:00 PM – 10:59 PM  → FLYING TILES
//  Night:    11:00 PM –  4:59 AM  → FACE DESTRUCTION
// ═══════════════════════════════════════════════════
function getTimeMode() {
  const h = new Date().getHours();
  if (h >= 5  && h < 12) return 'morning';
  if (h >= 12 && h < 23) return 'night';
  return 'afternoon'; // 11 PM – 4:59 AM → face destruction
}

const TIME_CONFIG = {
  morning:   { mainTitle: 'FACE DECODER',     subTitle: 'BURST MODE',      liveLabel: 'MORNING · 05–11h',  creditMode: 'BURST'   },
  night:     { mainTitle: 'FACE DECODER',     subTitle: 'TILE MODE',       liveLabel: 'DAY · 12–22h',      creditMode: 'TILES'   },
  afternoon: { mainTitle: 'FACE DESTRUCTION', subTitle: 'DISTORTION MODE', liveLabel: 'NIGHT · 23–04h',    creditMode: 'DESTRUCT'},
};

// ═══════════════════════════════════════════════════
//  DOM REFS
// ═══════════════════════════════════════════════════
const vid       = document.getElementById('vid');
const overlay   = document.getElementById('overlay');
const ctx       = overlay.getContext('2d', { willReadFrequently: true });
const tileLayer = document.getElementById('tileLayer');
const statusEl  = document.getElementById('status');
const startBtn  = document.getElementById('startBtn');
const controls  = document.getElementById('controls');

const MODEL_URL = 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api/model';

let running  = false;
let bootIdx  = 0;
let TIME_MODE = getTimeMode();

// ── Shared state ──
let W, H;

// ── Morning state ──
let morningParticles    = [];
let morningLandmarks    = [];
let morningFaceDetected = false;
let morningT            = 0;
let morningFrameCount   = 0;
let morningLastDetect   = 0;

// ── Afternoon (night destruction) state ──
let afternoonLastPts = null;
let afternoonLastSx  = 1, afternoonLastSy = 1;
let afternoonTime    = 0;
let activeMode       = 'none';
let intensity        = 0.5;
const buf    = document.createElement('canvas');
const bufCtx = buf.getContext('2d', { willReadFrequently: true });

// ── Day (tile) state ──
let nightTiles        = [];
let nightFrameCount   = 0;
let nightLastDetect   = 0;

const bootSeq = ['INITIALIZING...', 'LOADING MODELS...', 'ACCESSING CAMERA...', 'SYSTEM ONLINE'];

// ═══════════════════════════════════════════════════
//  UI SETUP
// ═══════════════════════════════════════════════════
function applyTimeUI() {
  const cfg = TIME_CONFIG[TIME_MODE];
  document.getElementById('mainTitle').innerText  = cfg.mainTitle;
  document.getElementById('subTitle').innerText   = cfg.subTitle;
  document.getElementById('liveLabel').innerText  = cfg.liveLabel;
  document.getElementById('creditMode').innerText = cfg.creditMode;

  const now = new Date();
  const hh  = String(now.getHours()).padStart(2, '0');
  const mm  = String(now.getMinutes()).padStart(2, '0');
  document.getElementById('creditTime').innerText     = hh + ':' + mm;
  document.getElementById('time-indicator').innerText = hh + ':' + mm + ' · ' + TIME_MODE.toUpperCase();

  // Destruction controls only visible at night
  if (TIME_MODE === 'afternoon') controls.classList.add('visible');
  else controls.classList.remove('visible');
}

// ═══════════════════════════════════════════════════
//  SHARED: draw grayscale+contrast video to canvas
// ═══════════════════════════════════════════════════
function drawBaseVideo() {
  ctx.save();
  ctx.translate(W, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(vid, 0, 0, W, H);
  ctx.restore();
  const frame = ctx.getImageData(0, 0, W, H);
  const d = frame.data;
  for (let i = 0; i < d.length; i += 4) {
    const g = Math.min(255, (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) * 1.25);
    d[i] = d[i + 1] = d[i + 2] = g;
  }
  ctx.putImageData(frame, 0, 0);
}

// ═══════════════════════════════════════════════════
//  MORNING — BURST PARTICLES
// ═══════════════════════════════════════════════════
const MORNING_ZONES = [
  { name: 'L-EYE',    idx: [36,37,38,39,40,41],                   rate: 3, spread: 28 },
  { name: 'R-EYE',    idx: [42,43,44,45,46,47],                   rate: 3, spread: 28 },
  { name: 'NOSE',     idx: [27,28,29,30,31,32,33,34,35],          rate: 2, spread: 20 },
  { name: 'MOUTH',    idx: [48,49,50,51,52,53,54,55,56,57,58,59], rate: 4, spread: 32 },
  { name: 'L-BROW',   idx: [17,18,19,20,21],                      rate: 2, spread: 22 },
  { name: 'R-BROW',   idx: [22,23,24,25,26],                      rate: 2, spread: 22 },
  { name: 'JAW',      idx: [0,2,4,6,8,10,12,14,16],               rate: 2, spread: 26 },
  { name: 'FOREHEAD', idx: [17,19,24,26],                         rate: 2, spread: 30 },
];

const STATIC_NORM = [
  [-0.78,-0.38],[-0.72,-0.16],[-0.64,0.08],[-0.54,0.31],[-0.41,0.52],
  [-0.25,0.67],[-0.09,0.75],[0.09,0.77],[0.25,0.74],[0.41,0.66],
  [0.54,0.50],[0.63,0.29],[0.69,0.06],[0.71,-0.17],[0.71,-0.39],
  [0.66,-0.59],[0.60,-0.76],
  [-0.63,-0.65],[-0.50,-0.72],[-0.35,-0.72],[-0.20,-0.67],[-0.08,-0.59],
  [0.07,-0.59],[0.19,-0.68],[0.34,-0.73],[0.49,-0.73],[0.61,-0.65],
  [0.00,-0.52],[0.00,-0.38],[0.00,-0.24],[0.00,-0.10],
  [-0.17,0.03],[-0.09,0.09],[0.00,0.11],[0.09,0.09],[0.17,0.03],
  [-0.52,-0.43],[-0.41,-0.50],[-0.29,-0.50],[-0.19,-0.43],[-0.29,-0.37],[-0.41,-0.37],
  [0.19,-0.43],[0.29,-0.50],[0.41,-0.50],[0.52,-0.43],[0.41,-0.37],[0.29,-0.37],
  [-0.27,0.29],[-0.17,0.21],[-0.07,0.17],[0.00,0.19],[0.07,0.17],[0.17,0.21],
  [0.27,0.29],[0.17,0.39],[0.07,0.45],[0.00,0.45],[-0.07,0.45],[-0.17,0.39],
  [-0.19,0.29],[-0.09,0.25],[0.00,0.23],[0.09,0.25],[0.19,0.29],
  [0.09,0.37],[0.00,0.39],[-0.09,0.37],
];

function getStaticLandmarks() {
  const cx = W / 2, cy = H / 2 - 20, sc = Math.min(W, H) * 0.30;
  return STATIC_NORM.map(([nx, ny]) => ({ x: cx + nx * sc, y: cy + ny * sc }));
}

class BurstParticle {
  constructor(ox, oy, zone) {
    this.ox = ox; this.oy = oy;
    const baseDx    = ox - W / 2, baseDy = oy - H / 2;
    const baseAngle = Math.atan2(baseDy, baseDx);
    const spread    = (Math.random() - 0.5) * Math.PI * 1.6;
    const angle     = baseAngle + spread;
    const speed     = 0.4 + Math.random() * 2.2;
    this.vx = Math.cos(angle) * speed;
    this.vy = Math.sin(angle) * speed;
    this.x  = ox + (Math.random() - 0.5) * zone.spread * 0.4;
    this.y  = oy + (Math.random() - 0.5) * zone.spread * 0.4;
    this.sz      = Math.random() < 0.7 ? 0.8 + Math.random() * 1.2 : 1.8 + Math.random() * 2.2;
    this.maxLife = 60 + Math.random() * 120;
    this.age     = 0;
    this.alpha   = 0.6 + Math.random() * 0.4;
    this.gravity = 0.008 + Math.random() * 0.012;
    this.drag    = 0.985 + Math.random() * 0.01;
  }
  update() {
    this.age++;
    this.vx *= this.drag; this.vy *= this.drag;
    this.vy += this.gravity;
    this.x  += this.vx;  this.y  += this.vy;
  }
  draw() {
    const life = this.age / this.maxLife;
    let a;
    if      (life < 0.1) a = (life / 0.1) * this.alpha;
    else if (life < 0.6) a = this.alpha;
    else                 a = this.alpha * (1 - (life - 0.6) / 0.4);
    if (a <= 0) return;
    if (this.sz > 1.5) {
      const g = ctx.createRadialGradient(this.x, this.y, 0, this.x, this.y, this.sz * 3);
      g.addColorStop(0, `rgba(255,255,255,${a})`);
      g.addColorStop(1, `rgba(255,255,255,0)`);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(this.x, this.y, this.sz * 3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = `rgba(255,255,255,${a})`;
    ctx.beginPath();
    ctx.arc(this.x, this.y, this.sz, 0, Math.PI * 2);
    ctx.fill();
  }
  dead() {
    return this.age >= this.maxLife ||
      this.x < -20 || this.x > W + 20 ||
      this.y < -20 || this.y > H + 20;
  }
}

function emitMorningZone(zone, lms) {
  const pts = zone.idx.map(i => lms[i]).filter(Boolean);
  if (!pts.length) return;
  const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
  const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
  for (let n = 0; n < zone.rate; n++) {
    const src = Math.random() < 0.4
      ? { x: cx, y: cy }
      : pts[Math.floor(Math.random() * pts.length)];
    morningParticles.push(new BurstParticle(src.x, src.y, zone));
  }
}

function addHudMorning(txt, x, y) {
  const d = document.createElement('div');
  d.className     = 'hlabel';
  d.innerText     = txt;
  d.style.left    = x + 'px';
  d.style.top     = y + 'px';
  d.style.opacity = '1';
  document.body.appendChild(d);
  setTimeout(() => {
    d.style.opacity = '0';
    setTimeout(() => { try { document.body.removeChild(d); } catch (e) {} }, 600);
  }, 1400);
}

function morningRenderFrame() {
  morningT++; morningFrameCount++;

  // Live grayscale video base
  drawBaseVideo();

  // Dark trail so particles leave a smear glow
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  ctx.fillRect(0, 0, W, H);

  const lms = morningFaceDetected ? morningLandmarks : getStaticLandmarks();

  if (morningFrameCount % 2 === 0)
    for (const z of MORNING_ZONES) emitMorningZone(z, lms);

  if (morningParticles.length > 3000)
    morningParticles.splice(0, morningParticles.length - 3000);

  for (let i = morningParticles.length - 1; i >= 0; i--) {
    morningParticles[i].update();
    morningParticles[i].draw();
    if (morningParticles[i].dead()) morningParticles.splice(i, 1);
  }

  // Landmark curves
  if (morningFaceDetected) {
    ctx.strokeStyle = 'rgba(255,255,255,0.25)'; ctx.lineWidth = 0.5;
    [[0,16],[17,21],[22,26],[27,30],[31,35],[36,41],[42,47],[48,59],[60,67]].forEach(([s, e]) => {
      ctx.beginPath();
      for (let i = s; i <= e; i++) {
        const p = lms[i]; if (!p) continue;
        i === s ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y);
      }
      ctx.stroke();
    });
  }

  // Anchor dots
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  for (const p of lms) {
    ctx.beginPath();
    ctx.arc(p.x, p.y, 1.2, 0, Math.PI * 2);
    ctx.fill();
  }

  statusEl.innerText = morningFaceDetected ? 'SUBJECT LOCKED — DECODING' : (running ? 'SCANNING...' : 'AWAITING SUBJECT');

  if (morningFrameCount % 140 === 0 && morningFaceDetected)
    addHudMorning(`CONF: ${(82 + Math.random() * 16).toFixed(1)}%`, W - 130, 50);
  if (morningFrameCount % 230 === 0 && morningFaceDetected) {
    const msgs = ['IDENTITY: UNKNOWN', 'BURST ACTIVE', '68 PTS LOCKED', 'DEPTH: OK'];
    addHudMorning(msgs[Math.floor(Math.random() * msgs.length)], 18, 50);
  }
}

async function morningDetectLoop() {
  if (!running || TIME_MODE !== 'morning') return;
  const now = Date.now();
  if (now - morningLastDetect > 100) {
    morningLastDetect = now;
    try {
      const r = await faceapi
        .detectSingleFace(vid, new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.4 }))
        .withFaceLandmarks();
      if (r) {
        const sx = W / (vid.videoWidth  || W);
        const sy = H / (vid.videoHeight || H);
        morningLandmarks    = r.landmarks.positions.map(p => ({ x: W - p.x * sx, y: p.y * sy }));
        morningFaceDetected = true;
      } else {
        morningFaceDetected = false;
        morningLandmarks    = [];
      }
    } catch (e) {}
  }
  requestAnimationFrame(morningDetectLoop);
}

// ═══════════════════════════════════════════════════
//  AFTERNOON (NIGHT) — FACE DESTRUCTION
// ═══════════════════════════════════════════════════
function distort_ripple(src, out, w, h, cx, cy, t, str) {
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const dx = x - cx, dy = y - cy;
    const dist = Math.sqrt(dx * dx + dy * dy);
    const wave = Math.sin(dist * 0.07 - t * 3.5) * str * 32;
    const ang  = Math.atan2(dy, dx);
    const sx2  = Math.max(0, Math.min(w - 1, Math.round(x + Math.cos(ang) * wave)));
    const sy2  = Math.max(0, Math.min(h - 1, Math.round(y + Math.sin(ang) * wave)));
    const si = (sy2 * w + sx2) * 4, di = (y * w + x) * 4;
    out[di] = src[si]; out[di+1] = src[si+1]; out[di+2] = src[si+2]; out[di+3] = 255;
  }
}
function distort_melt(src, out, w, h, cx, cy, t, str) {
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const drip = Math.sin(x * 0.035 + t * 1.8) * str * 50
               + Math.sin(x * 0.08  + t * 1.1) * str * 20;
    const sy2 = Math.max(0, Math.min(h - 1, Math.round(y - drip)));
    const si = (sy2 * w + x) * 4, di = (y * w + x) * 4;
    out[di] = src[si]; out[di+1] = src[si+1]; out[di+2] = src[si+2]; out[di+3] = 255;
  }
}
function distort_mirror(src, out, w, h, cx, cy, t, str) {
  const sliceH = Math.max(4, Math.round(20 - str * 16));
  for (let y = 0; y < h; y++) {
    const band = Math.floor(y / sliceH), flip = band % 2 === 0;
    const off  = flip ? Math.round(Math.sin(band * 0.4 + t * 1.2) * str * 25) : 0;
    for (let x = 0; x < w; x++) {
      const mx  = flip ? Math.max(0, Math.min(w - 1, cx - (x - cx))) : x;
      const sy2 = Math.max(0, Math.min(h - 1, y + off));
      const si = (sy2 * w + mx) * 4, di = (y * w + x) * 4;
      out[di] = src[si]; out[di+1] = src[si+1]; out[di+2] = src[si+2]; out[di+3] = 255;
    }
  }
}
function distort_stretch(src, out, w, h, cx, cy, t, str) {
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const dx = (x - cx) / w, dy = (y - cy) / h;
    const r    = Math.sqrt(dx * dx + dy * dy);
    const pull = 1 + str * 2.2 * Math.exp(-r * 3.5);
    const sx2  = Math.max(0, Math.min(w - 1, Math.round(cx + (x - cx) / pull)));
    const sy2  = Math.max(0, Math.min(h - 1, Math.round(cy + (y - cy) / pull)));
    const si = (sy2 * w + sx2) * 4, di = (y * w + x) * 4;
    out[di] = src[si]; out[di+1] = src[si+1]; out[di+2] = src[si+2]; out[di+3] = 255;
  }
}
function distort_glitch(src, out, w, h, cx, cy, t, str) {
  for (let i = 0; i < src.length; i++) out[i] = src[i];
  const n = Math.round(6 + str * 16);
  for (let s = 0; s < n; s++) {
    const gy  = Math.round(Math.random() * h);
    const gh  = Math.round(3 + Math.random() * 28 * str);
    const shX = Math.round((Math.random() - 0.5) * w * str * 0.45);
    const chR = Math.round(str * 14);
    for (let y = gy; y < Math.min(h, gy + gh); y++) for (let x = 0; x < w; x++) {
      const sx2 = Math.max(0, Math.min(w - 1, x - shX));
      const si  = (y * w + sx2) * 4, di = (y * w + x) * 4;
      out[di]   = src[si]; out[di+1] = src[si+1];
      const sx3 = Math.max(0, Math.min(w - 1, sx2 + chR));
      out[di+2] = src[(y * w + sx3) * 4 + 2]; out[di+3] = 255;
    }
  }
}
function distort_swirl(src, out, w, h, cx, cy, t, str) {
  const maxR = Math.sqrt(w * w + h * h) * 0.5;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const dx = x - cx, dy = y - cy;
    const r     = Math.sqrt(dx * dx + dy * dy);
    const ang   = Math.atan2(dy, dx);
    const twist = str * 3.5 * (1 - r / maxR) + t * 0.4;
    const sx2   = Math.max(0, Math.min(w - 1, Math.round(cx + r * Math.cos(ang + twist))));
    const sy2   = Math.max(0, Math.min(h - 1, Math.round(cy + r * Math.sin(ang + twist))));
    const si = (sy2 * w + sx2) * 4, di = (y * w + x) * 4;
    out[di] = src[si]; out[di+1] = src[si+1]; out[di+2] = src[si+2]; out[di+3] = 255;
  }
}
function distort_liquid(src, out, w, h, cx, cy, t, str) {
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const nx = x / w, ny = y / h;
    const wx = Math.sin(ny * 7   + t * 2.2) * str * 40 + Math.sin(ny * 14 + t * 1.4) * str * 18;
    const wy = Math.cos(nx * 5.5 + t * 1.8) * str * 35 + Math.cos(nx * 12 + t * 0.9) * str * 14;
    const sx2 = Math.max(0, Math.min(w - 1, Math.round(x + wx)));
    const sy2 = Math.max(0, Math.min(h - 1, Math.round(y + wy)));
    const si = (sy2 * w + sx2) * 4, di = (y * w + x) * 4;
    out[di] = src[si]; out[di+1] = src[si+1]; out[di+2] = src[si+2]; out[di+3] = 255;
  }
}
function distort_shatter(src, out, w, h, cx, cy, t, str) {
  const bw2 = Math.max(4, Math.round(30 - str * 24));
  const bh2 = Math.max(4, Math.round(22 - str * 18));
  for (let by2 = 0; by2 < h; by2 += bh2) for (let bx2 = 0; bx2 < w; bx2 += bw2) {
    const ox = Math.round((Math.random() - 0.5) * str * 50);
    const oy = Math.round((Math.random() - 0.5) * str * 50);
    for (let dy2 = 0; dy2 < bh2 && by2 + dy2 < h; dy2++)
      for (let dx2 = 0; dx2 < bw2 && bx2 + dx2 < w; dx2++) {
        const sx2 = Math.max(0, Math.min(w - 1, bx2 + dx2 + ox));
        const sy2 = Math.max(0, Math.min(h - 1, by2 + dy2 + oy));
        const si  = (sy2 * w + sx2) * 4;
        const di  = ((by2 + dy2) * w + (bx2 + dx2)) * 4;
        out[di] = src[si]; out[di+1] = src[si+1]; out[di+2] = src[si+2]; out[di+3] = 255;
      }
  }
}

const distortors = {
  ripple: distort_ripple, melt: distort_melt,   mirror:  distort_mirror,
  stretch: distort_stretch, glitch: distort_glitch, swirl: distort_swirl,
  liquid: distort_liquid,  shatter: distort_shatter,
};

function afternoonRenderFrame() {
  afternoonTime += 0.018;

  if (activeMode === 'none' || !distortors[activeMode]) {
    drawBaseVideo();
  } else {
    buf.width = W; buf.height = H;
    bufCtx.save();
    bufCtx.translate(W, 0); bufCtx.scale(-1, 1);
    bufCtx.drawImage(vid, 0, 0, W, H);
    bufCtx.restore();
    const raw = bufCtx.getImageData(0, 0, W, H);
    const gs  = raw.data;
    for (let i = 0; i < gs.length; i += 4) {
      const g = Math.min(255, (gs[i] * 0.299 + gs[i+1] * 0.587 + gs[i+2] * 0.114) * 1.25);
      gs[i] = gs[i+1] = gs[i+2] = g;
    }
    const out = new Uint8ClampedArray(gs.length);
    const acx = afternoonLastPts ? afternoonLastPts[30].x * afternoonLastSx : W / 2;
    const acy = afternoonLastPts ? afternoonLastPts[30].y * afternoonLastSy : H / 2;
    distortors[activeMode](gs, out, W, H, acx, acy, afternoonTime, intensity);
    ctx.putImageData(new ImageData(out, W, H), 0, 0);
  }

  // Landmark curves + dots over video
  if (afternoonLastPts) {
    const pts = afternoonLastPts;
    const sx = afternoonLastSx, sy = afternoonLastSy;
    ctx.strokeStyle = 'rgba(0,255,255,0.35)'; ctx.lineWidth = 0.5;
    [[0,16],[17,21],[22,26],[27,30],[31,35],[36,41],[42,47],[48,59],[60,67]].forEach(([s, e]) => {
      ctx.beginPath();
      for (let i = s; i <= e; i++) {
        const p = pts[i];
        i === s ? ctx.moveTo(p.x * sx, p.y * sy) : ctx.lineTo(p.x * sx, p.y * sy);
      }
      ctx.stroke();
    });
    ctx.fillStyle = 'cyan';
    pts.forEach(p => ctx.fillRect(p.x * sx - 1, p.y * sy - 1, 2, 2));
  }
}

async function afternoonDetectLoop() {
  if (!running || TIME_MODE !== 'afternoon') return;
  setTimeout(afternoonDetectLoop, 250);
  try {
    const results = await faceapi
      .detectAllFaces(vid, new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.38 }))
      .withFaceLandmarks();
    if (!results.length) { statusEl.innerText = 'SCANNING...'; afternoonLastPts = null; return; }
    const r = results[0];
    afternoonLastSx  = window.innerWidth  / (vid.videoWidth  || 1);
    afternoonLastSy  = window.innerHeight / (vid.videoHeight || 1);
    afternoonLastPts = r.landmarks.positions.map(p => ({ x: vid.videoWidth - p.x, y: p.y }));
    statusEl.innerText = activeMode === 'none'
      ? 'SUBJECT LOCKED · NONE'
      : 'SUBJECT LOCKED · ' + activeMode.toUpperCase();
  } catch (e) {}
}

// ═══════════════════════════════════════════════════
//  DAY (NIGHT VAR) — FLYING TILES
// ═══════════════════════════════════════════════════
class FlyTile {
  constructor(name, color, imgData, x, y, w, h) {
    this.name = name; this.color = color;
    this.w = w; this.h = h;
    this.x = x; this.y = y;
    this.vx   = (Math.random() - 0.5) * 1.8;
    this.vy   = (Math.random() - 0.5) * 1.8;
    this.rot  = 0;
    this.rotV = (Math.random() - 0.5) * 1.2;
    this.alpha = 1;
    this.life  = 220 + Math.random() * 180;
    this.age   = 0;

    this.el = document.createElement('div');
    this.el.className    = 'tile';
    this.el.style.width  = w + 'px';
    this.el.style.height = h + 'px';

    const tc = document.createElement('canvas');
    tc.width  = w; tc.height = h;
    tc.style.border    = '1px solid ' + color;
    tc.style.boxSizing = 'border-box';
    const tctx = tc.getContext('2d');
    tctx.putImageData(imgData, 0, 0);

    const tintMap = {
      'cyan': 'rgba(0,255,255,0.25)', '#0f0': 'rgba(0,255,0,0.25)',
      '#f0f': 'rgba(255,0,255,0.25)', '#ff0': 'rgba(255,255,0,0.25)',
      '#f80': 'rgba(255,136,0,0.25)',
    };
    tctx.globalCompositeOperation = 'multiply';
    tctx.fillStyle = tintMap[color] || 'rgba(0,255,255,0.2)';
    tctx.fillRect(0, 0, w, h);

    const lbl = document.createElement('div');
    lbl.className   = 'tile-label';
    lbl.innerText   = name;
    lbl.style.color = color;
    this.el.appendChild(tc);
    this.el.appendChild(lbl);
    tileLayer.appendChild(this.el);
  }
  update() {
    this.x += this.vx; this.y += this.vy;
    this.rot += this.rotV; this.age++;
    if (this.x < -10 || this.x > W + 10) this.vx *= -1;
    if (this.y < -10 || this.y > H + 10) this.vy *= -1;
    if (this.age > this.life * 0.7)
      this.alpha = 1 - (this.age - this.life * 0.7) / (this.life * 0.3);
    this.el.style.transform = `translate(${this.x}px,${this.y}px) rotate(${this.rot}deg)`;
    this.el.style.opacity   = Math.max(0, this.alpha);
  }
  dead()    { return this.age >= this.life; }
  destroy() { try { tileLayer.removeChild(this.el); } catch (e) {} }
}

function nightExtractRegion(pts, indices, pad = 10) {
  const xs = indices.map(i => pts[i].x);
  const ys = indices.map(i => pts[i].y);
  const x  = Math.max(0, Math.min(...xs) - pad);
  const y  = Math.max(0, Math.min(...ys) - pad);
  const x2 = Math.min(vid.videoWidth,  Math.max(...xs) + pad);
  const y2 = Math.min(vid.videoHeight, Math.max(...ys) + pad);
  return { x, y, w: x2 - x, h: y2 - y };
}

function nightSpawnTile(name, color, region) {
  if (region.w < 10 || region.h < 10) return;
  const tmp  = document.createElement('canvas');
  tmp.width  = region.w; tmp.height = region.h;
  const tctx = tmp.getContext('2d');
  tctx.drawImage(vid, region.x, region.y, region.w, region.h, 0, 0, region.w, region.h);
  const id = tctx.getImageData(0, 0, region.w, region.h);
  const sx = Math.random() * (W - region.w);
  const sy = Math.random() * (H - region.h);
  nightTiles.push(new FlyTile(name, color, id, sx, sy, region.w, region.h));
}

function flashNightHUD(pts, scaleX, scaleY) {
  const add = (txt, lx, ly) => {
    const d = document.createElement('div');
    d.className   = 'hud-label';
    d.innerText   = txt;
    d.style.left  = lx + 'px';
    d.style.top   = ly + 'px';
    d.style.zIndex = 15;
    document.body.appendChild(d);
    setTimeout(() => d.parentNode && d.parentNode.removeChild(d), 900);
  };
  const nose = pts[30];
  add(`CONF: ${(Math.random() * 20 + 80).toFixed(1)}%`, nose.x * scaleX + 60, nose.y * scaleY - 30);
  if (Math.random() > 0.5) add('IDENTITY: UNKNOWN', 20, 60);
}

async function nightDetectLoop() {
  if (!running || TIME_MODE !== 'night') return;
  const now = Date.now();
  if (now - nightLastDetect < 300) { requestAnimationFrame(nightDetectLoop); return; }
  nightLastDetect = now;
  nightFrameCount++;

  // Draw base video + animate tiles
  overlay.width = W; overlay.height = H;
  drawBaseVideo();
  for (let i = nightTiles.length - 1; i >= 0; i--) {
    nightTiles[i].update();
    if (nightTiles[i].dead()) { nightTiles[i].destroy(); nightTiles.splice(i, 1); }
  }

  try {
    const results = await faceapi
      .detectAllFaces(vid, new faceapi.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.35 }))
      .withFaceLandmarks();
    if (!results.length) { statusEl.innerText = 'SCANNING...'; requestAnimationFrame(nightDetectLoop); return; }
    statusEl.innerText = 'SUBJECT LOCKED — DECODING';
    results.forEach(r => {
      const pts = r.landmarks.positions;
      const { x, y, width, height } = r.detection.box;
      const sx = W / (vid.videoWidth  || 1);
      const sy = H / (vid.videoHeight || 1);

      ctx.strokeStyle = 'rgba(0,255,255,0.7)'; ctx.lineWidth = 1;
      ctx.strokeRect(x * sx, y * sy, width * sx, height * sy);

      ctx.strokeStyle = 'rgba(0,255,255,0.35)'; ctx.lineWidth = 0.5;
      [[0,16],[17,21],[22,26],[27,30],[31,35],[36,41],[42,47],[48,59],[60,67]].forEach(([s, e]) => {
        ctx.beginPath();
        for (let i = s; i <= e; i++) {
          const p = pts[i];
          i === s ? ctx.moveTo(p.x * sx, p.y * sy) : ctx.lineTo(p.x * sx, p.y * sy);
        }
        ctx.stroke();
      });

      ctx.fillStyle = 'cyan';
      pts.forEach(p => ctx.fillRect(p.x * sx - 1, p.y * sy - 1, 2, 2));

      if (nightFrameCount % 2 === 0) {
        const regions = [
          { name: 'L-EYE',    color: 'cyan', r: nightExtractRegion(pts, [36,37,38,39,40,41], 18) },
          { name: 'R-EYE',    color: 'cyan', r: nightExtractRegion(pts, [42,43,44,45,46,47], 18) },
          { name: 'NOSE',     color: '#0f0', r: nightExtractRegion(pts, [27,28,29,30,31,32,33,34,35], 14) },
          { name: 'MOUTH',    color: '#f0f', r: nightExtractRegion(pts, [48,49,50,51,52,53,54,55,56,57,58,59], 14) },
          { name: 'CHIN',     color: '#ff0', r: nightExtractRegion(pts, [6,7,8,9,10], 8) },
          { name: 'FOREHEAD', color: '#f80', r: nightExtractRegion(pts, [17,18,19,24,25,26], 24) },
        ];
        const pick = regions[Math.floor(Math.random() * regions.length)];
        nightSpawnTile(pick.name, pick.color, pick.r);
        flashNightHUD(pts, sx, sy);
      }
    });
  } catch (e) {}
  requestAnimationFrame(nightDetectLoop);
}

// ═══════════════════════════════════════════════════
//  MAIN RENDER LOOP
// ═══════════════════════════════════════════════════
function mainLoop() {
  if (!running) return;
  requestAnimationFrame(mainLoop);
  W = window.innerWidth; H = window.innerHeight;
  overlay.width = W; overlay.height = H;
  if (TIME_MODE === 'morning')   morningRenderFrame();
  if (TIME_MODE === 'afternoon') afternoonRenderFrame();
  // Day/tile rendering is self-contained inside nightDetectLoop
}

// ═══════════════════════════════════════════════════
//  BOOT + INIT
// ═══════════════════════════════════════════════════
function runBoot() {
  if (bootIdx < bootSeq.length) {
    statusEl.innerText = bootSeq[bootIdx++];
    setTimeout(runBoot, 800);
  } else {
    start();
  }
}

async function start() {
  statusEl.innerText = 'LOADING MODELS...';
  try {
    await faceapi.nets.tinyFaceDetector.loadFromUri(MODEL_URL);
    await faceapi.nets.faceLandmark68Net.loadFromUri(MODEL_URL);
  } catch (e) {
    statusEl.innerText = 'MODEL LOAD FAILED';
    startBtn.style.display = 'flex'; return;
  }

  statusEl.innerText = 'REQUESTING CAMERA...';
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 } }
    });
    vid.srcObject = stream;
    await new Promise(res => vid.addEventListener('loadeddata', res, { once: true }));
  } catch (e) {
    statusEl.innerText = 'CAMERA DENIED';
    startBtn.style.display = 'flex'; return;
  }

  W = window.innerWidth; H = window.innerHeight;
  running = true;
  statusEl.innerText = 'SCANNING...';
  document.getElementById('captureBtn').classList.add('active');

  if (TIME_MODE === 'morning') {
    mainLoop();
    morningDetectLoop();
  } else if (TIME_MODE === 'afternoon') {
    mainLoop();
    afternoonDetectLoop();
  } else {
    nightDetectLoop();
  }
}

// ═══════════════════════════════════════════════════
//  CONTROLS
// ═══════════════════════════════════════════════════
document.querySelectorAll('.mode-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.mode-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    activeMode = btn.dataset.mode;
  });
});

document.getElementById('intensitySlider').addEventListener('input', function () {
  intensity = this.value / 100;
  document.getElementById('intensityVal').innerText = Math.round(this.value) + '%';
});

startBtn.addEventListener('click', () => {
  startBtn.style.display = 'none';
  bootIdx = 0;
  runBoot();
});

// ── Init UI ──
applyTimeUI();
window.addEventListener('resize', () => {
  W = window.innerWidth; H = window.innerHeight;
  overlay.width = W; overlay.height = H;
});

// ═══════════════════════════════════════════════════
//  CAPTURE
// ═══════════════════════════════════════════════════
const captureBtn   = document.getElementById('captureBtn');
const flashOverlay = document.getElementById('flashOverlay');
const captureToast = document.getElementById('captureToast');

function doCapture() {
  const snap  = document.createElement('canvas');
  snap.width  = W; snap.height = H;
  const sctx  = snap.getContext('2d');

  // Composite: mirrored video + canvas effects
  sctx.save();
  sctx.translate(W, 0); sctx.scale(-1, 1);
  sctx.drawImage(vid, 0, 0, W, H);
  sctx.restore();
  sctx.drawImage(overlay, 0, 0);

  // Flash
  flashOverlay.classList.remove('flash');
  void flashOverlay.offsetWidth;
  flashOverlay.classList.add('flash');

  // Toast
  captureToast.classList.add('show');
  setTimeout(() => captureToast.classList.remove('show'), 1800);

  // Download
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  snap.toBlob(blob => {
    const url = URL.createObjectURL(blob);
    const a   = document.createElement('a');
    a.href     = url;
    a.download = `face-scan-${TIME_MODE}-${ts}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
  }, 'image/png');
}

captureBtn.addEventListener('click', doCapture);
