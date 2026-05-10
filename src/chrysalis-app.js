import { ChrysalisEngine, CHRYSALIS_VERSION } from './chrysalis-core.js';

const canvas = document.getElementById('view');
const ctx = canvas.getContext('2d', { alpha: false });
const simCanvas = document.createElement('canvas');
const simCtx = simCanvas.getContext('2d', { alpha: false });

const engine = new ChrysalisEngine({ quality: 1.0, timeScale: 1 });
let showTopography = false;
let showVaultOverlay = false;
let showCavityProbe = false;
let cavityMode = 'raw';
let cavityDepth = 0.42;
let sourceLockIndex = null;
let lastCavityProbe = null;
let lastProbeMs = 0;
let running = true;
let hiddenUI = false;
let last = performance.now();
let imageData = null;
let camera = { x: 0, y: 0, zoom: 1, targetZoom: 1, panX: 0, panY: 0, deep: false, fieldX: 0.5, fieldY: 0.5, turnaround: false };
let dragging = false;
let dragStart = null;
let cinematicPan = false;
let frameCount = 0;
let voidWatch = false;
let freezeOnVoid = true;
let voidEvents = [];
let lastVoidScan = null;
let lastVoidEpoch = -999;
let lastVoidSignature = '';
let savedFrameThumb = null;
let microvoidTracks = [];
let nextMicrovoidTrackId = 1;
let showMicrovoidTrail = false;
// 0.3b render truth patch: default top-down draw is raw/pixel-exact so
// quality changes cannot hide apertures by browser smoothing. Smooth mode is
// kept as an optional aesthetic toggle.
let smoothFieldDraw = false;
let gpuFieldDraw = true;
let perfModeIndex = 0;
const perfModes = [
  { name: 'Balanced', computeBudget: 8, renderEvery: 1 },
  { name: 'Lab CPU', computeBudget: 24, renderEvery: 2 },
  { name: 'Max Train', computeBudget: 48, renderEvery: 4 }
];
let pendingHiResCommit = false;
let overlayIsolation = false;
let lastFieldRect = null;
let lastDiveTarget = null;
let viewportRenderMs = 0;
let referencePunch = { active: false, depth: 0, localQuality: 1, targetQuality: 1, supportDeficit: 0, lastSupportDeficit: 0, fillRate: 0, focusAge: 0, lastQualityChangeEpoch: -999, lastPunchEpoch: -999 };
let cavityWell = { active: false, targetX: 0.5, targetY: 0.5, targetEpoch: 0, source: 'none', depth: 0, targetDepth: 0, aperture: 0.04, mouthWidth: 0.16, targetMouthWidth: 0.16, ruptureActive: false, rupturePower: 0, ruptureWidth: 0.18, ruptureAge: 0, lastRuptureEpoch: -999, lastRuptureStats: null, supportDeficit: 0, lastSupportDeficit: 0, fillRate: 0, localQuality: 1, targetQuality: 1, yaw: 0, pitch: 0.22, roll: 0, exposure: 1, autoLadder: true, age: 0, resolved: 'OFF' };

const $ = id => document.getElementById(id);
const els = {
  toggle: $('toggle'),
  save: $('save'),
  loadBtn: $('loadBtn'),
  load: $('load'),
  reset: $('reset'),
  quality: $('quality'),
  time: $('time'),
  qualityLabel: $('qualityLabel'),
  timeLabel: $('timeLabel'),
  hideUi: $('hideUi'),
  fullscreen: $('fullscreen'),
  vaultJson: $('vaultJson'),
  hudPhase: $('hudPhase'),
  hudScore: $('hudScore'),
  hudVault: $('hudVault'),
  hudDebt: $('hudDebt'),
  hudGraph: $('hudGraph'),
  hudCavity: $('hudCavity'),
  hudVoid: $('hudVoid'),
  hudFrames: $('hudFrames'),
  voidJson: $('voidJson'),
  voidWatchBtn: $('voidWatch'),
  exportVoid: $('exportVoid'),
  screenshot: $('screenshot'),
  microTrail: $('microTrail'),
  smoothDraw: $('smoothDraw'),
  applyHiRes: $('applyHiRes'),
  gpuRender: $('gpuRender'),
  perfMode: $('perfMode'),
  status: $('status')
};

function fitCanvas() {
  const dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
  const w = Math.floor(window.innerWidth * dpr);
  const h = Math.floor(window.innerHeight * dpr);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
    canvas.style.width = '100vw';
    canvas.style.height = '100vh';
  }
}


function ensureSurface() {
  if (simCanvas.width !== engine.w || simCanvas.height !== engine.h) {
    simCanvas.width = engine.w;
    simCanvas.height = engine.h;
    imageData = null;
  }
}

function ensureImage() {
  ensureSurface();
  if (!imageData || imageData.width !== engine.w || imageData.height !== engine.h) {
    imageData = simCtx.createImageData(engine.w, engine.h);
  }
}

function refreshCpuRasterSnapshot() {
  ensureImage();
  engine.renderToImageData(imageData);
  simCtx.putImageData(imageData, 0, 0);
  return imageData;
}

function makeShader(gl, type, source) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, source);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) || 'shader compile failed');
  return sh;
}

function makeProgram(gl, vs, fs) {
  const p = gl.createProgram();
  gl.attachShader(p, makeShader(gl, gl.VERTEX_SHADER, vs));
  gl.attachShader(p, makeShader(gl, gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || 'shader link failed');
  return p;
}

function createGpuRenderer() {
  const gpuCanvas = document.createElement('canvas');
  const gl = gpuCanvas.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false });
  if (!gl) return { ok: false, reason: 'WebGL unavailable' };
  try {
    const vs = `
      attribute vec2 aPos;
      attribute vec4 aState;
      uniform float uPointSize;
      varying vec4 vState;
      void main() {
        vec2 clip = vec2(aPos.x * 2.0 - 1.0, 1.0 - aPos.y * 2.0);
        gl_Position = vec4(clip, 0.0, 1.0);
        gl_PointSize = uPointSize;
        vState = aState;
      }
    `;
    const fs = `
      precision mediump float;
      varying vec4 vState;
      vec3 hue2rgb(float h) {
        vec3 p = abs(fract(h + vec3(0.0, 0.6666667, 0.3333333)) * 6.0 - 3.0);
        return clamp(p - 1.0, 0.0, 1.0);
      }
      vec3 hsl2rgb(float h, float s, float l) {
        vec3 rgb = hue2rgb(h);
        float c = (1.0 - abs(2.0 * l - 1.0)) * s;
        return (rgb - 0.5) * c + l;
      }
      void main() {
        vec2 pc = gl_PointCoord - vec2(0.5);
        float d = length(pc) * 2.0;
        if (d > 1.0) discard;
        float fall = 1.0 - smoothstep(0.18, 1.0, d);
        float phase = vState.x;
        float glow = vState.y;
        float crystal = vState.z;
        float pressure = vState.w;
        float hue = fract(0.62 + phase / 6.28318530718 + 0.05 * crystal);
        float sat = clamp(0.48 + 0.30 * glow + 0.12 * pressure, 0.0, 1.0);
        float lum = clamp(0.08 + 0.48 * glow + 0.24 * crystal, 0.0, 0.92);
        vec3 rgb = hsl2rgb(hue, sat, lum);
        float a = fall * clamp(0.24 + glow * 0.72, 0.18, 0.96);
        gl_FragColor = vec4(rgb, a);
      }
    `;
    const program = makeProgram(gl, vs, fs);
    const buffer = gl.createBuffer();
    return { ok: true, canvas: gpuCanvas, gl, program, buffer, packed: null, packedN: 0, pointSizeLoc: gl.getUniformLocation(program, 'uPointSize'), aPos: gl.getAttribLocation(program, 'aPos'), aState: gl.getAttribLocation(program, 'aState') };
  } catch (err) {
    return { ok: false, reason: err.message || String(err) };
  }
}

const gpuRenderer = createGpuRenderer();

function renderGpuFieldToCanvas() {
  if (!gpuRenderer.ok) return false;
  const gl = gpuRenderer.gl;
  const gc = gpuRenderer.canvas;
  if (gc.width !== engine.w || gc.height !== engine.h) {
    gc.width = engine.w;
    gc.height = engine.h;
  }
  const n = engine.n;
  const need = n * 6;
  if (!gpuRenderer.packed || gpuRenderer.packed.length < need) gpuRenderer.packed = new Float32Array(need);
  const p = gpuRenderer.packed;
  const f = engine.field;
  for (let i = 0, j = 0; i < n; i++, j += 6) {
    const glow = Math.max(0, Math.min(1, f.intensity[i] * 0.7 + Math.abs(f.memory[i]) * 0.28 + f.crystal[i] * 0.55 + f.pressure[i] * 0.22));
    p[j] = f.x[i];
    p[j + 1] = f.y[i];
    p[j + 2] = f.phase[i];
    p[j + 3] = glow;
    p[j + 4] = f.crystal[i];
    p[j + 5] = f.pressure[i];
  }
  gl.viewport(0, 0, gc.width, gc.height);
  gl.disable(gl.DEPTH_TEST);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  gl.clearColor(0.008, 0.016, 0.027, 1.0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.useProgram(gpuRenderer.program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gpuRenderer.buffer);
  gl.bufferData(gl.ARRAY_BUFFER, p.subarray(0, need), gl.DYNAMIC_DRAW);
  const stride = 6 * 4;
  gl.enableVertexAttribArray(gpuRenderer.aPos);
  gl.vertexAttribPointer(gpuRenderer.aPos, 2, gl.FLOAT, false, stride, 0);
  gl.enableVertexAttribArray(gpuRenderer.aState);
  gl.vertexAttribPointer(gpuRenderer.aState, 4, gl.FLOAT, false, stride, 2 * 4);
  const q = Math.max(0.15, Math.min(48, engine.quality));
  const pointSize = Math.max(1.4, Math.min(6.8, 1.15 + Math.sqrt(q) * 0.72));
  gl.uniform1f(gpuRenderer.pointSizeLoc, pointSize);
  gl.drawArrays(gl.POINTS, 0, n);
  return true;
}

function updateControls() {
  els.toggle.textContent = running ? 'Pause' : 'Resume';
  els.quality.value = engine.quality;
  els.time.value = engine.timeScale;
  els.qualityLabel.textContent = `${Math.round(engine.quality * 100)}%`;
  els.timeLabel.textContent = engine.timeScale.toFixed(2) + '×';
  if (els.smoothDraw) els.smoothDraw.textContent = smoothFieldDraw ? 'Smooth Field: On' : 'Smooth Field: Off';
  if (els.applyHiRes) els.applyHiRes.textContent = pendingHiResCommit ? 'Apply Hi-Res*' : 'Apply Hi-Res';
  if (els.gpuRender) els.gpuRender.textContent = gpuFieldDraw && gpuRenderer.ok ? 'GPU Render: On' : (gpuRenderer.ok ? 'GPU Render: Off' : 'GPU Render: N/A');
  if (els.perfMode) els.perfMode.textContent = `Perf: ${perfModes[perfModeIndex].name}`;
}

function status(text) {
  els.status.textContent = text;
  clearTimeout(status._t);
  status._t = setTimeout(() => { if (els.status.textContent === text) els.status.textContent = ''; }, 4500);
}

function commitHiResSubstrate() {
  const oldN = engine.n;
  const oldW = engine.w;
  const oldH = engine.h;
  const oldCycle = engine.cycle;
  const oldEpoch = engine.epoch;
  const oldTime = engine.time;
  const oldPhaseCursor = engine.phaseCursor;
  const oldPhase = engine.phase;
  const oldUnfold = engine.unfold;
  const oldFold = engine.fold;
  const oldCompression = engine.compressionCount;
  const oldVault = engine.vault;
  const oldDebts = { cancellationDebt: engine.cancellationDebt, continuityDebt: engine.continuityDebt, cancelEvents: engine.cancelEvents };
  engine.setResolutionFromQuality(engine.quality, true);
  engine.cycle = oldCycle;
  engine.epoch = oldEpoch;
  engine.time = oldTime;
  engine.phaseCursor = oldPhaseCursor;
  engine.phase = oldPhase;
  engine.unfold = oldUnfold;
  engine.fold = oldFold;
  engine.compressionCount = oldCompression;
  engine.vault = oldVault;
  engine.cancellationDebt = oldDebts.cancellationDebt;
  engine.continuityDebt = oldDebts.continuityDebt;
  engine.cancelEvents = oldDebts.cancelEvents;
  imageData = null;
  ensureSurface();
  pendingHiResCommit = false;
  updateControls();
  status(`Hi-res substrate committed: ${oldW}×${oldH}/${oldN} → ${engine.w}×${engine.h}/${engine.n} samples.`);
}

function wrap01App(x) {
  return ((x % 1) + 1) % 1;
}


function clearProbeOverlays(reason = '') {
  showCavityProbe = false;
  showTopography = false;
  showVaultOverlay = false;
  showMicrovoidTrail = false;
  lastCavityProbe = null;
  if (reason) status(reason);
}

function targetFromSourceCandidate() {
  const p = engine.makeSourceCavityProbe({ sourceIndex: sourceLockIndex, depth: cavityDepth, mode: cavityMode });
  sourceLockIndex = p.source.index;
  return { x: p.source.x, y: p.source.y, index: p.source.index, source: 'source-lock' };
}

function chooseInteriorTarget(preferVoid = true) {
  const eventTop = voidEvents[voidEvents.length - 1]?.top || null;
  if (preferVoid && lastDiveTarget) return { x: lastDiveTarget.x, y: lastDiveTarget.y, source: lastDiveTarget.kind || 'last-void', epoch: lastDiveTarget.epoch };
  if (preferVoid && eventTop) return { x: eventTop.x, y: eventTop.y, source: eventTop.kind || 'void-event', epoch: voidEvents[voidEvents.length - 1]?.epoch };
  return targetFromSourceCandidate();
}

function enterCavityWell(target = null, hard = false) {
  target = target || chooseInteriorTarget(true);
  clearProbeOverlays();
  overlayIsolation = false;
  camera.deep = false;
  camera.turnaround = false;
  cavityWell.active = true;
  cavityWell.targetX = wrap01App(target.x ?? 0.5);
  cavityWell.targetY = wrap01App(target.y ?? 0.5);
  cavityWell.targetEpoch = engine.epoch;
  cavityWell.source = target.source || target.kind || 'reference';
  cavityWell.targetDepth = Math.max(cavityWell.targetDepth || 0, hard ? 5.8 : 3.6);
  cavityWell.depth = Math.max(0.25, Math.min(cavityWell.depth || 0.25, cavityWell.targetDepth));
  cavityWell.aperture = cavityWellAperture();
  cavityWell.targetMouthWidth = Math.max(cavityWell.targetMouthWidth || 0.16, hard ? 0.30 : 0.20);
  cavityWell.mouthWidth = Math.max(cavityWell.mouthWidth || 0.16, cavityWell.targetMouthWidth * 0.82);
  cavityWell.localQuality = Math.max(cavityWell.localQuality || 1, referencePunch.localQuality || engine.quality);
  cavityWell.targetQuality = cavityWellQuality();
  cavityWell.age = 0;
  referencePunch.active = true;
  referencePunch.targetQuality = Math.max(referencePunch.targetQuality, cavityWell.targetQuality * 0.55);
  status(`Entered Cavity Well 3D at ${cavityWell.targetX.toFixed(4)}, ${cavityWell.targetY.toFixed(4)} · ${cavityWell.source} · bigger-inside depth ${cavityWell.targetDepth.toFixed(1)}.`);
}

function exitCavityWell() {
  cavityWell.active = false;
  cavityWell.targetDepth = 0;
  cavityWell.depth = 0;
  cavityWell.age = 0;
  cavityWell.ruptureActive = false;
  cavityWell.rupturePower = 0;
  cavityWell.targetMouthWidth = 0.16;
  cavityWell.mouthWidth = 0.16;
  camera.deep = false;
  camera.turnaround = false;
  referencePunch.active = false;
  clearProbeOverlays();
  status('Exited Cavity Well 3D. Normal top-down field restored.');
}

function cavityWellAperture(depth = cavityWell.depth) {
  // The internal chart aperture still tightens with depth, but rupture mode keeps
  // a wider sampling throat so the well has actual room to tear and re-fill.
  const base = 0.16 / Math.pow(2, Math.max(0, depth));
  const ruptureFloor = cavityWell.ruptureActive ? cavityWell.ruptureWidth * (0.16 + cavityWell.rupturePower * 0.10) : 0;
  return Math.max(0.0018, Math.min(0.28, Math.max(base, ruptureFloor)));
}

function cavityWellQuality(depth = cavityWell.depth) {
  // Local ontological focus: render/reference resolution follows the entry depth,
  // but the global sample/edge substrate is not reallocated.
  return Math.max(engine.quality, Math.min(96, engine.quality + 2.2 + depth * 4.2 + Math.log2(1 / Math.max(0.002, cavityWellAperture(depth))) * 1.35 + (cavityWell.ruptureActive ? cavityWell.rupturePower * 8 : 0)));
}


function triggerCavityRupture(strength = 1.0) {
  if (!cavityWell.active) enterCavityWell(chooseInteriorTarget(true), true);
  clearProbeOverlays();
  cavityWell.ruptureActive = true;
  cavityWell.rupturePower = Math.max(cavityWell.rupturePower || 0, Math.min(1.65, (cavityWell.rupturePower || 0) + 0.42 * strength));
  cavityWell.ruptureWidth = Math.max(cavityWell.ruptureWidth || 0.18, Math.min(0.38, (cavityWell.targetMouthWidth || 0.22) * (0.70 + cavityWell.rupturePower * 0.28)));
  cavityWell.targetMouthWidth = Math.min(0.48, Math.max(cavityWell.targetMouthWidth || 0.18, 0.28 + cavityWell.rupturePower * 0.11));
  cavityWell.targetDepth = Math.max(cavityWell.targetDepth || 0, 6.4 + cavityWell.rupturePower * 1.4);
  cavityWell.targetQuality = cavityWellQuality(cavityWell.targetDepth);
  const stats = engine.applyReferenceRupture({
    x: cavityWell.targetX,
    y: cavityWell.targetY,
    radius: cavityWell.ruptureWidth,
    strength: 0.75 + cavityWell.rupturePower * 0.75,
    inner: 0.46,
    rim: 0.78
  });
  cavityWell.lastRuptureStats = stats;
  cavityWell.lastRuptureEpoch = engine.epoch;
  cavityWell.ruptureAge = 0;
  cavityWell.supportDeficit = Math.max(cavityWell.supportDeficit, 0.92);
  referencePunch.active = true;
  referencePunch.supportDeficit = Math.max(referencePunch.supportDeficit, 0.92);
  referencePunch.targetQuality = Math.max(referencePunch.targetQuality, cavityWell.targetQuality * 0.72);
  status(`WIDE RUPTURE: radius ${stats.radius} · affected ${stats.affected} samples · mouth ${(cavityWell.targetMouthWidth * 100).toFixed(0)}% · localQ ${cavityWell.targetQuality.toFixed(1)}×.`);
}

function widenCavityWell(delta = 0.035) {
  if (!cavityWell.active) enterCavityWell(chooseInteriorTarget(true), true);
  cavityWell.targetMouthWidth = Math.max(0.08, Math.min(0.52, (cavityWell.targetMouthWidth || 0.18) + delta));
  cavityWell.ruptureWidth = Math.max(0.04, Math.min(0.42, cavityWell.targetMouthWidth * 0.72));
  cavityWell.targetQuality = cavityWellQuality(cavityWell.targetDepth);
}

function updateCavityWellState() {
  if (!cavityWell.active) return;
  cavityWell.depth += (cavityWell.targetDepth - cavityWell.depth) * 0.065;
  cavityWell.aperture = cavityWellAperture();
  cavityWell.targetQuality = cavityWellQuality();
  cavityWell.localQuality += (cavityWell.targetQuality - cavityWell.localQuality) * 0.045;
  cavityWell.mouthWidth += ((cavityWell.targetMouthWidth || 0.16) - (cavityWell.mouthWidth || 0.16)) * 0.055;
  if (cavityWell.ruptureActive) cavityWell.ruptureAge += 1;
  const support = measureLocalSupport(cavityWell.targetX, cavityWell.targetY, cavityWell.aperture);
  cavityWell.fillRate = cavityWell.lastSupportDeficit - support.deficit;
  cavityWell.lastSupportDeficit = cavityWell.supportDeficit;
  cavityWell.supportDeficit += (support.deficit - cavityWell.supportDeficit) * 0.18;
  cavityWell.age += 1;
  cavityWell.yaw += 0.0025 * engine.timeScale + Math.sin(engine.time * 0.015) * 0.0009;
  cavityWell.roll += 0.0012 + Math.cos(engine.time * 0.012) * 0.0005;
  cavityWell.pitch = 0.20 + Math.sin(engine.time * 0.018) * 0.065;
  const d = cavityWell.supportDeficit;
  cavityWell.resolved = cavityWell.ruptureActive ? (d > 0.80 ? 'RUPTURED' : d > 0.42 ? 'FUSING' : 'SEALED') : (d > 0.72 ? 'UNSUPPORTED' : d > 0.36 ? 'FILLING' : 'RESOLVED');
  referencePunch.localQuality = Math.max(referencePunch.localQuality, cavityWell.localQuality * 0.42);
  referencePunch.supportDeficit = Math.max(referencePunch.supportDeficit * 0.92, cavityWell.supportDeficit * 0.42);
  referencePunch.fillRate = cavityWell.fillRate;
}

function centerCameraOnField(x, y, zoom = 48) {
  camera.deep = true;
  camera.fieldX = wrap01App(x);
  camera.fieldY = wrap01App(y);
  camera.panX = 0;
  camera.panY = 0;
  camera.targetZoom = Math.max(1, Math.min(512, zoom));
  showCavityProbe = false;
  activateReferenceFocus(zoom, false);
  status(`Void camera centered at ${camera.fieldX.toFixed(4)}, ${camera.fieldY.toFixed(4)} · zoom ${camera.targetZoom.toFixed(1)}× · local focus ${referencePunch.targetQuality.toFixed(1)}×.`);
}

function exitDeepCamera() {
  camera.deep = false;
  camera.panX = 0;
  camera.panY = 0;
  camera.targetZoom = 1;
  camera.turnaround = false;
  referencePunch.active = false;
  status('Returned to normal top-down raster view.');
}

function focusQualityForZoom(zoom = camera.targetZoom) {
  const z = Math.max(1, zoom);
  const zOct = Math.log2(z);
  return Math.max(engine.quality, Math.min(16, engine.quality + zOct * 0.72));
}

function focusRadiusForZoom(zoom = camera.targetZoom) {
  const z = Math.max(1, zoom);
  // Reference aperture in normalized field units. This is a viewing demand, not a force.
  return Math.max(0.0012, Math.min(0.18, 1 / (Math.sqrt(engine.n) * Math.sqrt(z))));
}

function measureLocalSupport(cx = camera.fieldX, cy = camera.fieldY, radius = focusRadiusForZoom()) {
  const f = engine.field;
  let nearby = 0;
  let weighted = 0;
  let pressure = 0;
  let crystal = 0;
  for (let i = 0; i < engine.n; i++) {
    let dx = f.x[i] - cx;
    let dy = f.y[i] - cy;
    dx -= Math.round(dx);
    dy -= Math.round(dy);
    const d = Math.hypot(dx, dy);
    if (d <= radius) {
      nearby += 1;
      const w = 1 - d / Math.max(radius, 1e-9);
      weighted += w * Math.max(0, f.intensity[i] + Math.abs(f.memory[i]) * 0.08 + f.crystal[i] * 0.22);
      pressure += f.pressure[i] * w;
      crystal += f.crystal[i] * w;
    }
  }
  const expected = Math.max(1, engine.n * Math.PI * radius * radius);
  const support = Math.min(1, weighted / Math.max(0.4, expected * 0.42));
  return { nearby, expected, support, deficit: Math.max(0, 1 - support), pressure, crystal, radius };
}

function activateReferenceFocus(zoom = camera.targetZoom, hard = false) {
  referencePunch.active = true;
  referencePunch.depth = Math.max(referencePunch.depth, Math.log2(Math.max(1, zoom)) / 9);
  referencePunch.targetQuality = focusQualityForZoom(zoom) * (hard ? 1.35 : 1.0);
  referencePunch.targetQuality = Math.min(16, referencePunch.targetQuality);
  referencePunch.lastPunchEpoch = engine.epoch;
}

function hardReferencePunch(target = null) {
  if (!target) target = lastDiveTarget || voidEvents[voidEvents.length - 1]?.top || null;
  if (!target) {
    const p = engine.makeSourceCavityProbe({ sourceIndex: sourceLockIndex, depth: cavityDepth, mode: cavityMode });
    target = { x: p.source.x, y: p.source.y, index: p.source.index };
    sourceLockIndex = p.source.index;
  }
  camera.deep = true;
  camera.fieldX = wrap01App(target.x);
  camera.fieldY = wrap01App(target.y);
  camera.panX = 0;
  camera.panY = 0;
  camera.targetZoom = Math.max(camera.targetZoom, 384);
  camera.turnaround = true;
  showCavityProbe = false;
  activateReferenceFocus(camera.targetZoom, true);
  status(`Reference punch armed at ${camera.fieldX.toFixed(4)}, ${camera.fieldY.toFixed(4)} · turnaround ${camera.turnaround ? 'on' : 'off'} · local focus ${referencePunch.targetQuality.toFixed(1)}×.`);
}

function setVoidWatch(v) {
  voidWatch = !!v;
  if (voidWatch) {
    // Overlay isolation: while verifying microvoids, force the field view clean.
    // This prevents cavity/probe/graph/topography layers from being mistaken for field events.
    overlayIsolation = true;
    showCavityProbe = false;
    showTopography = false;
    showVaultOverlay = false;
    showMicrovoidTrail = false;
    status('Void verification armed. Overlays isolated; freeze-on-event is enabled.');
  } else {
    overlayIsolation = false;
    status('Void verification off. Overlays available again.');
  }
}

function overlaysActive() {
  return !!(showTopography || showVaultOverlay || showCavityProbe || showMicrovoidTrail);
}

function step(now) {
  fitCanvas();
  const dt = Math.min(50, now - last);
  last = now;

  if (running) {
    const scaled = engine.timeScale * dt / 16.6667;
    const whole = Math.max(1, Math.floor(scaled));
    const cap = Math.min(perfModes[perfModeIndex].computeBudget, whole);
    engine.step(cap);
  }

  const renderEvery = Math.max(1, perfModes[perfModeIndex].renderEvery);
  if (!running || frameCount % renderEvery === 0) {
    render();
    updateHud();
  }
  frameCount += 1;
  requestAnimationFrame(step);
}

function render() {
  ensureSurface();

  ctx.fillStyle = '#020407';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  camera.zoom += (camera.targetZoom - camera.zoom) * 0.08;
  if (cinematicPan && running) {
    camera.panX += Math.sin(engine.time * 0.06) * 0.07;
    camera.panY += Math.cos(engine.time * 0.043) * 0.045;
  }

  if (cavityWell.active) {
    updateCavityWellState();
    drawCavityWell3D();
    lastFieldRect = { x: 0, y: 0, w: canvas.width, h: canvas.height, scale: 1, direct: true, cavityWell: true, centerX: cavityWell.targetX, centerY: cavityWell.targetY };
    drawVignette();
    return;
  }

  const baseScale = Math.min(canvas.width / simCanvas.width, canvas.height / simCanvas.height);
  const scale = baseScale * camera.zoom;
  const dw = simCanvas.width * scale;
  const dh = simCanvas.height * scale;
  const x = (canvas.width - dw) * 0.5 + camera.panX;
  const y = (canvas.height - dh) * 0.5 + camera.panY;

  if (camera.deep && !showCavityProbe) {
    drawDirectViewport(baseScale);
    lastFieldRect = { x: 0, y: 0, w: canvas.width, h: canvas.height, scale, direct: true, centerX: camera.fieldX, centerY: camera.fieldY };
  } else {
    // 0.3d: top-down field can be drawn by WebGL points. This moves the visible
    // bead/rim rasterization off the CPU while preserving CPU truth snapshots
    // for verification packets when needed.
    let sourceCanvas = simCanvas;
    if (gpuFieldDraw && gpuRenderer.ok && renderGpuFieldToCanvas()) {
      sourceCanvas = gpuRenderer.canvas;
    } else {
      refreshCpuRasterSnapshot();
      sourceCanvas = simCanvas;
    }
    ctx.imageSmoothingEnabled = smoothFieldDraw;
    if (smoothFieldDraw) ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(sourceCanvas, x, y, dw, dh);
    lastFieldRect = { x, y, w: dw, h: dh, scale, direct: false };
  }

  if (voidWatch && !showCavityProbe && running && !camera.deep && !cavityWell.active) scanVisibleMicrovoids(lastFieldRect);
  if (!overlayIsolation && showMicrovoidTrail && !showCavityProbe && !camera.deep) drawMicrovoidTrails(lastFieldRect);

  if (!camera.deep && !overlayIsolation && showTopography) drawTopography(x, y, scale);
  if (!camera.deep && !overlayIsolation && showVaultOverlay) drawVaultGraphs(x, y, scale);
  if (!overlayIsolation && showCavityProbe) drawCavityProbe();
  if (camera.deep && !showCavityProbe) drawVoidCameraReticle();
  drawVignette();
}


function drawCavityWell3D() {
  const t0 = performance.now();
  const f = engine.field;
  const cx = canvas.width * 0.5;
  const cy = canvas.height * 0.52;
  const minDim = Math.min(canvas.width, canvas.height);
  const aperture = cavityWell.aperture;
  const depth = cavityWell.depth;
  const q = Math.max(1, cavityWell.localQuality);
  // localQ is support-demand telemetry. Keep visual softness capped so high-Q
  // cavity/well rendering cannot smear over a real rupture mouth.
  const visualQ = Math.max(0.15, Math.min(1.0, engine.quality));
  const support = measureLocalSupport(cavityWell.targetX, cavityWell.targetY, aperture);
  const bg = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(canvas.width, canvas.height) * 0.78);
  const dark = Math.min(0.64, cavityWell.supportDeficit * 0.38 + (cavityWell.ruptureActive ? cavityWell.rupturePower * 0.12 : 0));
  bg.addColorStop(0, `rgba(${Math.round(242 - dark * 120)}, ${Math.round(255 - dark * 105)}, ${Math.round(192 - dark * 95)}, 1)`);
  bg.addColorStop(0.35, '#e8f5a4');
  bg.addColorStop(0.72, '#d9eb75');
  bg.addColorStop(1, '#05080a');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Fold-shell guide: derived chart only, not a force or object.
  ctx.save();
  ctx.globalAlpha = 0.10;
  ctx.strokeStyle = '#fff7c9';
  ctx.lineWidth = 1;
  for (let r = 0.16; r <= 0.88; r += 0.12) {
    ctx.beginPath();
    ctx.ellipse(cx, cy, minDim * r * 0.60, minDim * r * 0.38, cavityWell.roll * 0.12, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();

  const pts = [];
  const maxShell = 12 + depth * 2.8 + (cavityWell.ruptureActive ? 4 + cavityWell.rupturePower * 3.5 : 0);
  const yaw = cavityWell.yaw;
  const cosY = Math.cos(yaw), sinY = Math.sin(yaw);
  for (let i = 0; i < engine.n; i++) {
    let dx = f.x[i] - cavityWell.targetX;
    let dy = f.y[i] - cavityWell.targetY;
    dx -= Math.round(dx);
    dy -= Math.round(dy);
    const d = Math.hypot(dx, dy) + 1e-9;
    const ruptureCore = cavityWell.ruptureActive ? cavityWell.ruptureWidth * (0.42 + cavityWell.rupturePower * 0.06) : 0;
    if (ruptureCore && d < ruptureCore) continue;
    const shell = Math.log1p(d / aperture);
    if (shell > maxShell) continue;
    const nx = dx / aperture;
    const ny = dy / aperture;
    // Bigger-inside fold chart: radial distance becomes depth, with memory/phase as sheet displacement.
    const phaseLift = Math.sin(f.phase[i] + f.memory[i] * 2.1) * 0.34 + f.relation[i] * 0.22;
    const z = 0.65 + shell * 0.88 + (1 - f.crystal[i]) * 0.48 + phaseLift * 0.22;
    const rx = nx * cosY - z * sinY * 0.22;
    const rz = z * cosY + nx * sinY * 0.22;
    const ry = ny + phaseLift * 0.42 + cavityWell.pitch * rz * 0.08;
    const persp = 1 / (0.34 + rz * 0.18);
    const sx = cx + rx * minDim * 0.072 * persp;
    const sy = cy + ry * minDim * 0.072 * persp;
    if (sx < -120 || sx > canvas.width + 120 || sy < -120 || sy > canvas.height + 120) continue;
    const coherenceGlow = Math.max(0, Math.min(1, f.intensity[i] * 0.85 + f.crystal[i] * 0.55 + Math.abs(f.memory[i]) * 0.35));
    const pressureDark = Math.max(0, Math.min(1, f.pressure[i] * 4.5));
    const hue = ((0.56 + f.phase[i] / (Math.PI * 2) + f.memory[i] * 0.045 + shell * 0.015) % 1 + 1) % 1;
    const radius = Math.max(0.55, Math.min(64, (0.45 + Math.sqrt(visualQ) * 0.36 + coherenceGlow * 1.85 + (cavityWell.ruptureActive ? cavityWell.rupturePower * 0.20 : 0)) * Math.max(0.35, persp * 1.65)));
    const alpha = Math.max(0.025, Math.min(0.54, 0.03 + coherenceGlow * 0.18 + Math.sqrt(visualQ) * 0.020));
    pts.push({ sx, sy, rz, radius, hue, alpha, coherenceGlow, pressureDark, shell, phase: f.phase[i] });
  }
  pts.sort((a, b) => b.rz - a.rz);

  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  for (const p of pts) {
    const light = 54 + p.coherenceGlow * 28 - p.pressureDark * 18;
    const sat = 55 + p.coherenceGlow * 25;
    const grad = ctx.createRadialGradient(p.sx, p.sy, 0, p.sx, p.sy, p.radius * 3.2);
    grad.addColorStop(0, `hsla(${Math.round(p.hue * 360)}, ${sat.toFixed(0)}%, ${light.toFixed(0)}%, ${p.alpha})`);
    grad.addColorStop(0.45, `hsla(${Math.round(p.hue * 360)}, ${sat.toFixed(0)}%, ${Math.max(24, light - 10).toFixed(0)}%, ${p.alpha * 0.30})`);
    grad.addColorStop(1, `hsla(${Math.round(p.hue * 360)}, ${sat.toFixed(0)}%, ${Math.max(18, light - 18).toFixed(0)}%, 0)`);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(p.sx, p.sy, p.radius * 3.2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // Draw detected void mouths / unsupported field pockets as entry markers, if recent tracks exist.
  const recentTracks = microvoidTracks.filter(t => frameCount - t.lastFrame < 540 || t.active).slice(-32);
  ctx.save();
  for (const t of recentTracks) {
    let dx = t.x - cavityWell.targetX;
    let dy = t.y - cavityWell.targetY;
    dx -= Math.round(dx);
    dy -= Math.round(dy);
    const d = Math.hypot(dx, dy) + 1e-9;
    const ruptureCore = cavityWell.ruptureActive ? cavityWell.ruptureWidth * (0.42 + cavityWell.rupturePower * 0.06) : 0;
    if (ruptureCore && d < ruptureCore) continue;
    const shell = Math.log1p(d / aperture);
    if (shell > maxShell) continue;
    const nx = dx / aperture, ny = dy / aperture;
    const z = 0.55 + shell * 0.86;
    const rx = nx * cosY - z * sinY * 0.22;
    const rz = z * cosY + nx * sinY * 0.22;
    const persp = 1 / (0.34 + rz * 0.18);
    const sx = cx + rx * minDim * 0.072 * persp;
    const sy = cy + (ny + cavityWell.pitch * rz * 0.08) * minDim * 0.072 * persp;
    const rr = Math.max(3, Math.min(70, Math.sqrt(t.maxArea || 2) * 0.8 * persp + 3));
    ctx.globalAlpha = t.active ? 0.86 : 0.42;
    ctx.fillStyle = '#070403';
    ctx.strokeStyle = 'rgba(255,242,210,0.52)';
    ctx.lineWidth = Math.max(0.8, rr * 0.08);
    ctx.beginPath();
    ctx.arc(sx, sy, rr, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();


  // Wide rupture rim: experimental viewer/sim-coupled wound indicator.
  if (cavityWell.ruptureActive) {
    ctx.save();
    const rw = minDim * Math.max(0.10, Math.min(0.46, cavityWell.mouthWidth || 0.24));
    const pulse = 0.5 + 0.5 * Math.sin(cavityWell.ruptureAge * 0.055);
    const rg = ctx.createRadialGradient(cx, cy, rw * 0.42, cx, cy, rw * 1.38);
    rg.addColorStop(0, `rgba(0,0,0,${0.20 + cavityWell.rupturePower * 0.22})`);
    rg.addColorStop(0.52, `rgba(255,232,130,${0.08 + pulse * 0.06})`);
    rg.addColorStop(0.70, `rgba(255,180,84,${0.05 + cavityWell.rupturePower * 0.08})`);
    rg.addColorStop(1, 'rgba(255,244,190,0)');
    ctx.fillStyle = rg;
    ctx.beginPath();
    ctx.arc(cx, cy, rw * 1.38, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 0.12 + cavityWell.rupturePower * 0.08;
    ctx.strokeStyle = '#fff0a8';
    ctx.lineWidth = Math.max(1, minDim * 0.003);
    ctx.beginPath();
    ctx.arc(cx, cy, rw * (0.94 + pulse * 0.04), 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // Central mouth: only a visual aperture marker. Its darkness follows support deficit.
  ctx.save();
  const mouthBase = cavityWell.ruptureActive ? (cavityWell.mouthWidth || 0.26) : (0.018 + cavityWell.supportDeficit * 0.06 + depth * 0.002);
  const mouth = Math.max(4, Math.min(minDim * 0.48, minDim * mouthBase));
  const mg = ctx.createRadialGradient(cx, cy, 0, cx, cy, mouth * 2.4);
  mg.addColorStop(0, `rgba(0,0,0,${Math.min(0.96, 0.42 + cavityWell.supportDeficit * 0.38 + (cavityWell.ruptureActive ? cavityWell.rupturePower * 0.20 : 0))})`);
  mg.addColorStop(0.48, `rgba(4,6,5,${Math.min(0.78, 0.22 + cavityWell.supportDeficit * 0.20 + (cavityWell.ruptureActive ? cavityWell.rupturePower * 0.18 : 0))})`);
  mg.addColorStop(1, 'rgba(255,244,190,0)');
  ctx.fillStyle = mg;
  ctx.beginPath();
  ctx.arc(cx, cy, mouth * 2.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // HUD reticle.
  ctx.save();
  ctx.font = `${Math.max(11, Math.min(15, canvas.width / 115))}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
  ctx.fillStyle = 'rgba(8,13,12,0.84)';
  ctx.fillText(`CAVITY WELL 3D · ${cavityWell.resolved}${cavityWell.ruptureActive ? ' · WIDE RUPTURE' : ''} · source ${cavityWell.source} · depth ${depth.toFixed(2)} · aperture ${aperture.toFixed(5)} · mouth ${(cavityWell.mouthWidth * 100).toFixed(0)}% · localQ ${cavityWell.localQuality.toFixed(1)}×`, 18, canvas.height - 62);
  ctx.fillText(`support ${support.support.toFixed(3)} · deficit ${cavityWell.supportDeficit.toFixed(3)} · fill ${cavityWell.fillRate.toFixed(4)} · Y rupture · [ / I width · J deeper · R/Esc exit`, 18, canvas.height - 42);
  ctx.fillText(`target ${cavityWell.targetX.toFixed(4)}, ${cavityWell.targetY.toFixed(4)} · ${engine.n} samples / ${engine.edgeCount} edges · render ${viewportRenderMs.toFixed(1)}ms`, 18, canvas.height - 22);
  ctx.restore();
  viewportRenderMs = performance.now() - t0;
}

function drawDirectViewport(baseScale) {
  const t0 = performance.now();
  // Direct camera: render from the RAM-backed sample field directly to the screen.
  // In 0.3, zoom/punch/well entry automatically increases *local reference focus* so the
  // aperture asks for more support without changing global sample/edge rules.
  const f = engine.field;
  const scale = Math.max(0.001, baseScale * camera.zoom);
  const cx = canvas.width * 0.5;
  const cy = canvas.height * 0.5;
  if (camera.deep) activateReferenceFocus(camera.targetZoom, referencePunch.active && camera.turnaround);
  referencePunch.localQuality += (referencePunch.targetQuality - referencePunch.localQuality) * 0.055;
  const local = measureLocalSupport(camera.fieldX, camera.fieldY, focusRadiusForZoom(camera.zoom));
  referencePunch.fillRate = referencePunch.lastSupportDeficit - local.deficit;
  referencePunch.lastSupportDeficit = referencePunch.supportDeficit;
  referencePunch.supportDeficit += (local.deficit - referencePunch.supportDeficit) * 0.20;
  referencePunch.focusAge += 1;
  const renderQ = Math.min(16, Math.max(0.15, referencePunch.localQuality));
  // localQuality can climb into high multiples during punch/well logic; do not
  // let that become visual blur. It remains telemetry/support demand only.
  const visualQ = Math.max(0.15, Math.min(1.0, engine.quality));
  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  const bg = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(canvas.width, canvas.height) * 0.62);
  const darkCore = referencePunch.active ? Math.min(0.45, referencePunch.supportDeficit * 0.28) : 0;
  bg.addColorStop(0, camera.turnaround ? `rgba(3, 6, 8, ${0.28 + darkCore})` : '#efffc1');
  bg.addColorStop(0.20, camera.turnaround ? '#e8f6a3' : '#efffc1');
  bg.addColorStop(0.74, '#d8ed78');
  bg.addColorStop(1, '#0b1010');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.globalCompositeOperation = 'source-over';
  for (let i = 0; i < engine.n; i++) {
    let dx = f.x[i] - camera.fieldX;
    let dy = f.y[i] - camera.fieldY;
    dx -= Math.round(dx);
    dy -= Math.round(dy);
    let sx, sy;
    if (camera.turnaround) {
      const d = Math.hypot(dx, dy) + 1e-9;
      const aperture = focusRadiusForZoom(camera.zoom);
      const outward = Math.log1p(d / aperture) * Math.min(canvas.width, canvas.height) * 0.095;
      sx = cx + (dx / d) * outward + camera.panX * 0.12;
      sy = cy + (dy / d) * outward + camera.panY * 0.12;
    } else {
      sx = cx + dx * engine.w * scale;
      sy = cy + dy * engine.h * scale;
    }
    const glow = Math.max(0, Math.min(1, f.intensity[i] * 0.7 + Math.abs(f.memory[i]) * 0.28 + f.crystal[i] * 0.55 + f.pressure[i] * 0.22));
    const simRad = 1.0 + Math.sqrt(visualQ) * 1.45 + glow * 2.1;
    const focusBoost = camera.deep ? 0.92 : 1;
    const r = Math.max(0.75, Math.min(260, simRad * (camera.turnaround ? 1.6 : scale) * focusBoost));
    if (sx < -r || sx > canvas.width + r || sy < -r || sy > canvas.height + r) continue;
    const hue = ((0.62 + f.phase[i] / (Math.PI * 2) + 0.08 * Math.sin(f.memory[i] * 3.1) + 0.05 * f.crystal[i]) % 1 + 1) % 1;
    const light = Math.max(0.18, Math.min(0.92, 0.22 + glow * 0.52 + f.crystal[i] * 0.18));
    const alpha = Math.max(0.025, Math.min(0.58, 0.05 + glow * 0.24 + Math.sqrt(visualQ) * 0.035));
    const grad = ctx.createRadialGradient(sx, sy, 0, sx, sy, r);
    grad.addColorStop(0, `hsla(${Math.round(hue * 360)}, 68%, ${Math.round(light * 100)}%, ${alpha})`);
    grad.addColorStop(0.55, `hsla(${Math.round(hue * 360)}, 72%, ${Math.round(light * 100)}%, ${alpha * 0.34})`);
    grad.addColorStop(1, `hsla(${Math.round(hue * 360)}, 72%, ${Math.round(light * 100)}%, 0)`);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(sx, sy, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  viewportRenderMs = performance.now() - t0;
}

function drawVoidCameraReticle() {
  ctx.save();
  ctx.globalAlpha = 0.82;
  ctx.strokeStyle = 'rgba(12, 20, 22, 0.46)';
  ctx.lineWidth = 1;
  const cx = canvas.width * 0.5, cy = canvas.height * 0.5;
  ctx.beginPath();
  ctx.moveTo(cx - 16, cy); ctx.lineTo(cx + 16, cy);
  ctx.moveTo(cx, cy - 16); ctx.lineTo(cx, cy + 16);
  ctx.stroke();
  ctx.font = `${Math.max(11, Math.min(14, canvas.width / 120))}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
  ctx.fillStyle = 'rgba(10, 18, 20, 0.80)';
  ctx.fillText(`${camera.turnaround ? 'TURNAROUND PUNCH' : 'APERTURE CAMERA'} · ${camera.targetZoom.toFixed(1)}× · ${camera.fieldX.toFixed(4)}, ${camera.fieldY.toFixed(4)} · ${viewportRenderMs.toFixed(1)}ms`, 18, canvas.height - 42);
  ctx.fillText(`localQ ${referencePunch.localQuality.toFixed(1)}× · deficit ${referencePunch.supportDeficit.toFixed(3)} · fill ${referencePunch.fillRate.toFixed(4)} · J punch · Q turn`, 18, canvas.height - 24);
  ctx.restore();
}

function drawTopography(x0, y0, scale) {
  const stats = engine.computeStats();
  const alpha = 0.035 + stats.crystalMean * 0.08;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = '#ffe8aa';
  ctx.lineWidth = Math.max(0.7, scale * 0.006);
  const step = Math.max(3, Math.floor(16 - engine.quality * 9));
  const intensity = engine.field.rasterIntensity || engine.field.intensity;
  ctx.beginPath();
  for (let y = 0; y < engine.h; y += step) {
    for (let x = 0; x < engine.w; x += step) {
      const i = y * engine.w + x;
      const v = intensity[i];
      if (v > 0.42) {
        const px = x0 + x * scale;
        const py = y0 + y * scale;
        ctx.moveTo(px - scale * 0.7, py);
        ctx.lineTo(px + scale * 0.7, py);
      }
    }
  }
  ctx.stroke();
  ctx.restore();
}

function drawVaultGraphs(x0, y0, scale) {
  const graph = engine.vault.graphs.find(g => g.id === engine.vault.lastInsertedId) || engine.vault.graphs[engine.vault.graphs.length - 1];
  if (!graph || !graph.nodes?.length) return;
  ctx.save();
  ctx.globalAlpha = 0.36;
  ctx.strokeStyle = '#fff0b5';
  ctx.fillStyle = '#fff4cb';
  ctx.lineWidth = Math.max(1, scale * 0.012);
  for (const e of graph.edges || []) {
    const a = graph.nodes[e.a], b = graph.nodes[e.b];
    if (!a || !b) continue;
    ctx.beginPath();
    ctx.moveTo(x0 + ((a.x + 1) * 0.5) * engine.w * scale, y0 + ((a.y + 1) * 0.5) * engine.h * scale);
    ctx.lineTo(x0 + ((b.x + 1) * 0.5) * engine.w * scale, y0 + ((b.y + 1) * 0.5) * engine.h * scale);
    ctx.stroke();
  }
  ctx.globalAlpha = 0.72;
  for (const n of graph.nodes || []) {
    const px = x0 + ((n.x + 1) * 0.5) * engine.w * scale;
    const py = y0 + ((n.y + 1) * 0.5) * engine.h * scale;
    const r = Math.max(2, scale * (0.018 + Math.abs(n.w || 0) * 0.012) * engine.w);
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}


function drawCavityProbe() {
  const t0 = performance.now();
  lastCavityProbe = engine.makeSourceCavityProbe({ sourceIndex: sourceLockIndex, depth: cavityDepth, mode: cavityMode });
  const probe = lastCavityProbe;
  lastProbeMs = performance.now() - t0;

  const margin = Math.max(18, Math.min(canvas.width, canvas.height) * 0.045);
  const boxW = Math.max(360, canvas.width - margin * 2);
  const boxH = Math.max(260, canvas.height - margin * 2);
  const x0 = margin;
  const y0 = margin;

  ctx.save();
  ctx.fillStyle = 'rgba(2, 4, 7, 0.94)';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const back = ctx.createRadialGradient(canvas.width * 0.5, canvas.height * 0.5, 0, canvas.width * 0.5, canvas.height * 0.5, Math.max(canvas.width, canvas.height) * 0.72);
  back.addColorStop(0, 'rgba(255,233,170,0.035)');
  back.addColorStop(0.44, 'rgba(45,82,155,0.030)');
  back.addColorStop(1, 'rgba(0,0,0,0.70)');
  ctx.fillStyle = back;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.strokeStyle = 'rgba(255, 232, 170, 0.28)';
  ctx.lineWidth = 1.2;
  roundRect(ctx, x0, y0, boxW, boxH, 24);
  ctx.stroke();

  const pad = Math.max(22, Math.min(42, boxW * 0.035));
  const header = 58;
  const footer = 44;
  const gx = x0 + pad;
  const gy = y0 + header;
  const w = boxW - pad * 2;
  const h = boxH - header - footer;

  drawCavityGrid(gx, gy, w, h, cavityMode);

  if (cavityMode === 'polar') drawCavityPolar(probe, gx, gy, w, h);
  else drawCavityRawOrMemory(probe, gx, gy, w, h, cavityMode);

  const mature = probe.stats.coherence >= 0.99 && probe.stats.sourceCoherence >= 0.985;
  ctx.font = `${Math.max(12, Math.min(16, canvas.width / 105))}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
  ctx.fillStyle = '#fff1c6';
  ctx.textBaseline = 'top';
  const label = cavityMode === 'raw' ? 'RAW RIDGE' : cavityMode.toUpperCase();
  ctx.fillText(`ISOLATED SOURCE CAVITY · ${label} · depth ${cavityDepth.toFixed(2)} · ${mature ? 'MATURE ≥0.99' : 'IMMATURE <0.99'}`, x0 + pad, y0 + 18);
  ctx.fillStyle = 'rgba(255,241,198,0.78)';
  ctx.fillText(`lock ${probe.source.index} · source ${probe.stats.sourceCoherence.toFixed(3)} · field ${probe.stats.coherence.toFixed(3)} · pressure ${probe.source.pressure.toFixed(4)} · probe ${lastProbeMs.toFixed(1)}ms`, x0 + pad, y0 + boxH - 30);
  ctx.restore();
}

function drawCavityGrid(gx, gy, w, h, mode) {
  const g = ctx.createLinearGradient(gx, gy, gx + w, gy + h);
  g.addColorStop(0, 'rgba(255,245,210,0.045)');
  g.addColorStop(0.5, 'rgba(95,150,255,0.025)');
  g.addColorStop(1, 'rgba(255,190,90,0.045)');
  ctx.fillStyle = g;
  ctx.fillRect(gx, gy, w, h);

  ctx.globalAlpha = 0.24;
  ctx.strokeStyle = '#ffe8aa';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 0; i <= 8; i++) {
    const xx = gx + (i / 8) * w;
    ctx.moveTo(xx, gy); ctx.lineTo(xx, gy + h);
  }
  for (let i = 0; i <= 6; i++) {
    const yy = gy + (i / 6) * h;
    ctx.moveTo(gx, yy); ctx.lineTo(gx + w, yy);
  }
  ctx.stroke();

  ctx.globalAlpha = 0.52;
  ctx.strokeStyle = '#fff0bd';
  ctx.beginPath();
  if (mode === 'polar') {
    ctx.arc(gx + w * 0.5, gy + h * 0.5, Math.min(w, h) * 0.34, 0, Math.PI * 2);
  } else {
    ctx.moveTo(gx, gy + h * 0.5);
    ctx.lineTo(gx + w, gy + h * 0.5);
    ctx.moveTo(gx + w, gy);
    ctx.lineTo(gx + w, gy + h);
  }
  ctx.stroke();
  ctx.globalAlpha = 1;

  ctx.font = `${Math.max(10, Math.min(12, w / 80))}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
  ctx.fillStyle = 'rgba(255,241,198,0.62)';
  if (mode === 'raw') {
    ctx.fillText('outer field / wider relation depth', gx + 4, gy + h + 8);
    ctx.fillText('source limit / high inward compression', gx + w - 272, gy + h + 8);
    ctx.fillText('+phase', gx + 4, gy + 8);
    ctx.fillText('-phase', gx + 4, gy + h - 18);
  } else if (mode === 'memory') {
    ctx.fillText('outer field / wider relation depth', gx + 4, gy + h + 8);
    ctx.fillText('source memory limit', gx + w - 170, gy + h + 8);
    ctx.fillText('+memory', gx + 4, gy + 8);
    ctx.fillText('-memory', gx + 4, gy + h - 18);
  } else {
    ctx.fillText('polar projection: useful for swirl, not proof of cone geometry', gx + 4, gy + h + 8);
  }
}

function drawCavityRawOrMemory(probe, gx, gy, w, h, mode) {
  const bins = Array.from({ length: 72 }, () => ({ min: Infinity, max: -Infinity, sum: 0, count: 0 }));
  const projected = [];
  for (const p of probe.points) {
    const xDepth = clamp01(p.ridge); // high ridge = closer to source limit.
    const px = gx + xDepth * w;
    let offset;
    if (mode === 'memory') offset = clampSigned(p.mem * 2.4);
    else offset = clampSigned(p.phase / Math.PI);
    const py = gy + h * (0.5 + offset * 0.48);
    const bin = Math.max(0, Math.min(bins.length - 1, Math.floor(xDepth * (bins.length - 1))));
    bins[bin].min = Math.min(bins[bin].min, py);
    bins[bin].max = Math.max(bins[bin].max, py);
    bins[bin].sum += p.brightness;
    bins[bin].count += 1;
    projected.push({ p, px, py, offset });
  }

  // Phase/memory spread envelope: this makes cone/plume signatures visible without polar distortion.
  ctx.save();
  ctx.globalAlpha = 0.16;
  ctx.fillStyle = '#ffe8aa';
  ctx.beginPath();
  let started = false;
  for (let i = 0; i < bins.length; i++) {
    const b = bins[i];
    if (!b.count) continue;
    const xx = gx + (i / (bins.length - 1)) * w;
    if (!started) { ctx.moveTo(xx, b.min); started = true; }
    else ctx.lineTo(xx, b.min);
  }
  for (let i = bins.length - 1; i >= 0; i--) {
    const b = bins[i];
    if (!b.count) continue;
    const xx = gx + (i / (bins.length - 1)) * w;
    ctx.lineTo(xx, b.max);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // Envelope edges.
  ctx.save();
  ctx.globalAlpha = 0.32;
  ctx.strokeStyle = '#fff0bd';
  ctx.lineWidth = 1.2;
  for (const which of ['min', 'max']) {
    ctx.beginPath();
    let open = false;
    for (let i = 0; i < bins.length; i++) {
      const b = bins[i];
      if (!b.count) continue;
      const xx = gx + (i / (bins.length - 1)) * w;
      const yy = b[which];
      if (!open) { ctx.moveTo(xx, yy); open = true; }
      else ctx.lineTo(xx, yy);
    }
    ctx.stroke();
  }
  ctx.restore();

  // Points.
  for (const item of projected) {
    const p = item.p;
    const hue = mode === 'memory'
      ? 42 + clampSigned(p.mem * 2.0) * 54 + p.crystal * 34
      : 210 + clampSigned(p.phase / Math.PI) * 82 + p.crystal * 38;
    const alpha = Math.max(0.035, Math.min(0.86, p.brightness * 0.52 + p.ridge * 0.22));
    const r = 0.75 + p.brightness * 2.4 + p.ridge * 1.4;
    ctx.fillStyle = `hsla(${hue}, 88%, ${52 + p.crystal * 24}%, ${alpha})`;
    ctx.beginPath();
    ctx.arc(item.px, item.py, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Source limit marker.
  ctx.save();
  ctx.globalAlpha = 0.94;
  ctx.strokeStyle = '#fff4cb';
  ctx.fillStyle = '#fff0bd';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(gx + w, gy + h * 0.5, 7 + cavityDepth * 10, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function drawCavityPolar(probe, gx, gy, w, h) {
  const cx = gx + w * 0.5;
  const cy = gy + h * 0.5;
  const maxR = Math.min(w, h) * 0.45;
  ctx.save();
  ctx.globalAlpha = 0.23;
  ctx.strokeStyle = '#ffe8aa';
  ctx.lineWidth = 1;
  for (let i = 1; i <= 5; i++) {
    ctx.beginPath();
    ctx.arc(cx, cy, (i / 5) * maxR, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();

  for (const p of probe.points) {
    const radius = (1 - p.ridge) * maxR * (0.55 + cavityDepth * 0.45);
    const angle = p.phase + p.mem * 2.3;
    const px = cx + Math.cos(angle) * radius;
    const py = cy + Math.sin(angle) * radius;
    const hue = 208 + (p.phase / Math.PI) * 82 + p.crystal * 45;
    const alpha = Math.max(0.04, Math.min(0.88, p.brightness * 0.55 + p.ridge * 0.22));
    const r = 0.85 + p.brightness * 2.7 + p.ridge * 1.4;
    ctx.fillStyle = `hsla(${hue}, 88%, ${53 + p.crystal * 23}%, ${alpha})`;
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.save();
  ctx.globalAlpha = 0.96;
  ctx.strokeStyle = '#fff4cb';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, 8 + cavityDepth * 13, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function clamp01(x) { return Math.max(0, Math.min(1, x)); }
function clampSigned(x) { return Math.max(-1, Math.min(1, x)); }
function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}



function scanVisibleMicrovoids(rect) {
  if (!rect || rect.w <= 4 || rect.h <= 4) return;
  const now = performance.now();
  const sx = Math.max(0, Math.floor(rect.x));
  const sy = Math.max(0, Math.floor(rect.y));
  const ex = Math.min(canvas.width, Math.ceil(rect.x + rect.w));
  const ey = Math.min(canvas.height, Math.ceil(rect.y + rect.h));
  const sw = ex - sx;
  const sh = ey - sy;
  if (sw < 8 || sh < 8) return;

  let img;
  try {
    img = ctx.getImageData(sx, sy, sw, sh);
  } catch {
    lastVoidScan = { darkCount: 0, components: [], error: 'getImageData failed' };
    return;
  }

  const data = img.data;
  const dark = new Uint8Array(sw * sh);
  const seen = new Uint8Array(sw * sh);
  const qx = new Int32Array(sw * sh);
  const qy = new Int32Array(sw * sh);
  const margin = Math.max(3, Math.round(Math.min(sw, sh) * 0.006));
  let darkCount = 0;

  // Adaptive visible-canvas detector: the field interior is pale, while microvoids
  // are near-black. Scan the final scaled pixels, not the low-res sim raster.
  for (let y = margin; y < sh - margin; y++) {
    for (let x = margin; x < sw - margin; x++) {
      const k = y * sw + x;
      const off = k * 4;
      const r = data[off], g = data[off + 1], b = data[off + 2];
      const lum = r * 0.2126 + g * 0.7152 + b * 0.0722;
      // A strict absolute threshold catches the tiny black bodies without
      // catching normal green/yellow iridescent texture.
      if (lum <= 52 && r <= 72 && g <= 72 && b <= 72) {
        dark[k] = 1;
        darkCount += 1;
      }
    }
  }

  const comps = [];
  for (let y = margin; y < sh - margin; y++) {
    for (let x = margin; x < sw - margin; x++) {
      const start = y * sw + x;
      if (!dark[start] || seen[start]) continue;
      let head = 0, tail = 0;
      qx[tail] = x; qy[tail] = y; tail += 1;
      seen[start] = 1;
      let count = 0, sxp = 0, syp = 0, minX = x, maxX = x, minY = y, maxY = y;
      let minLum = Infinity, sumLum = 0;
      while (head < tail) {
        const cx = qx[head], cy = qy[head]; head += 1;
        const ck = cy * sw + cx;
        const off = ck * 4;
        const lum = data[off] * 0.2126 + data[off + 1] * 0.7152 + data[off + 2] * 0.0722;
        minLum = Math.min(minLum, lum);
        sumLum += lum;
        count += 1; sxp += cx; syp += cy;
        minX = Math.min(minX, cx); maxX = Math.max(maxX, cx);
        minY = Math.min(minY, cy); maxY = Math.max(maxY, cy);
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (!dx && !dy) continue;
            const nx = cx + dx, ny = cy + dy;
            if (nx < margin || nx >= sw - margin || ny < margin || ny >= sh - margin) continue;
            const nk = ny * sw + nx;
            if (dark[nk] && !seen[nk]) {
              seen[nk] = 1; qx[tail] = nx; qy[tail] = ny; tail += 1;
            }
          }
        }
      }
      // Keep tiny bodies. A 1-pixel speck is logged only if nearly black;
      // 2+ pixels are the main microvoid class seen in screenshots.
      if (count >= 2 || (count === 1 && minLum <= 18)) {
        const cx = sxp / count, cy = syp / count;
        const globalX = sx + cx;
        const globalY = sy + cy;
        const fieldX = clamp01((globalX - rect.x) / rect.w);
        const fieldY = clamp01((globalY - rect.y) / rect.h);
        const radius = Math.max(0.006, Math.min(0.035, Math.sqrt(count) / Math.max(sw, sh) * 6.0));
        const local = localFieldSupport(fieldX, fieldY, radius);
        const kind = local.support > 0.24 ? 'paint-microvoid' : 'possible-field-microvoid';
        comps.push({
          area: count,
          x: Number(fieldX.toFixed(6)),
          y: Number(fieldY.toFixed(6)),
          screenX: Number((globalX / canvas.width).toFixed(6)),
          screenY: Number((globalY / canvas.height).toFixed(6)),
          bbox: [
            (sx + minX - rect.x) / rect.w,
            (sy + minY - rect.y) / rect.h,
            (sx + maxX - rect.x) / rect.w,
            (sy + maxY - rect.y) / rect.h
          ].map(v => Number(clamp01(v).toFixed(5))),
          screenBBox: [
            (sx + minX) / canvas.width,
            (sy + minY) / canvas.height,
            (sx + maxX) / canvas.width,
            (sy + maxY) / canvas.height
          ].map(v => Number(clamp01(v).toFixed(5))),
          minLum: Number(minLum.toFixed(2)),
          meanLum: Number((sumLum / Math.max(1, count)).toFixed(2)),
          support: Number(local.support.toFixed(6)),
          nearby: local.nearby,
          kind
        });
      }
    }
  }

  comps.sort((a, b) => b.area - a.area || a.minLum - b.minLum);
  const tracked = updateMicrovoidTracks(comps.slice(0, 24), now);
  lastVoidScan = {
    mode: 'visible-canvas-microvoid',
    darkCount,
    components: tracked.slice(0, 12),
    activeTracks: microvoidTracks.filter(t => t.active).slice(0, 12).map(trackSummary),
    rect: {
      x: Number((rect.x / canvas.width).toFixed(5)),
      y: Number((rect.y / canvas.height).toFixed(5)),
      w: Number((rect.w / canvas.width).toFixed(5)),
      h: Number((rect.h / canvas.height).toFixed(5))
    }
  };

  if (!tracked.length) return;
  const top = tracked[0];
  const shouldFreeze = top.area >= 2 || top.persistence >= 2 || top.minLum <= 18;
  const sig = `${top.trackId}:${Math.round(top.x * 256)}:${Math.round(top.y * 256)}:${top.kind}`;
  if (engine.epoch - lastVoidEpoch < 1 && sig === lastVoidSignature) return;

  const stats = engine.computeStats();
  const event = {
    id: `mv${Date.now().toString(36)}-${voidEvents.length + 1}`,
    epoch: engine.epoch,
    cycle: engine.cycle,
    time: Number(engine.time.toFixed(3)),
    frame: frameCount,
    phase: engine.phase,
    unfold: Number(stats.unfold.toFixed(4)),
    fold: Number(stats.fold.toFixed(4)),
    coherence: Number(stats.coherence.toFixed(6)),
    crystalMean: Number(stats.crystalMean.toFixed(6)),
    pressureMean: Number(stats.pressureMean.toFixed(6)),
    continuityDebt: Number(stats.continuityDebt.toFixed(8)),
    cancellationDebt: stats.cancellationDebt,
    quality: Number(engine.quality.toFixed(2)),
    renderOnlyQuality: true,
    ontologicalFocus: { active: referencePunch.active, localQuality: Number(referencePunch.localQuality.toFixed(3)), supportDeficit: Number(referencePunch.supportDeficit.toFixed(4)), fillRate: Number(referencePunch.fillRate.toFixed(5)), turnaround: camera.turnaround },
    samples: engine.n,
    edges: engine.edgeCount,
    darkCount,
    overlayIsolation,
    overlayActive: overlaysActive(),
    top,
    verification: (gpuFieldDraw && gpuRenderer.ok ? (refreshCpuRasterSnapshot(), makeVoidVerificationPacket(top, img, sx, sy, sw, sh, rect)) : makeVoidVerificationPacket(top, img, sx, sy, sw, sh, rect)),
    components: tracked.slice(0, 12),
    activeTracks: microvoidTracks.filter(t => t.active).slice(0, 16).map(trackSummary),
    note: top.kind === 'paint-microvoid'
      ? 'visible black microvoid with nearby field support; likely projection/paint underfill unless persistent'
      : 'visible black microvoid with weak nearby field support; candidate field void. See verification packet for visible/raw/field split.'
  };
  voidEvents.push(event);
  lastDiveTarget = { x: top.x, y: top.y, epoch: engine.epoch, kind: top.kind, conclusion: event.verification?.conclusion || top.kind };
  if (voidEvents.length > 300) voidEvents.shift();
  lastVoidEpoch = engine.epoch;
  lastVoidSignature = sig;
  savedFrameThumb = captureCanvasThumb();
  status(`Microvoid ${top.kind}: e${engine.epoch}, track ${top.trackId}, ${top.area}px, p${top.persistence}.`);
  if (freezeOnVoid && shouldFreeze) {
    running = false;
    updateControls();
    status(`Frozen on microvoid track ${top.trackId} at epoch ${engine.epoch}. Press Space to resume.`);
  }
}

function updateMicrovoidTracks(components, now) {
  // Mark all tracks inactive at the start of this scan; matched tracks become active.
  for (const t of microvoidTracks) t.active = false;
  const maxGapFrames = 12;
  const matched = [];

  for (const c of components) {
    let best = null;
    let bestD = Infinity;
    for (const t of microvoidTracks) {
      if (frameCount - t.lastFrame > maxGapFrames) continue;
      if (t.matchedThisScan) continue;
      const dx = c.x - t.x;
      const dy = c.y - t.y;
      const d = Math.sqrt(dx * dx + dy * dy);
      const gate = Math.max(0.018, 0.010 + Math.sqrt(Math.max(c.area, t.maxArea)) * 0.0045);
      if (d < gate && d < bestD) { best = t; bestD = d; }
    }

    if (!best) {
      best = {
        id: nextMicrovoidTrackId++,
        bornEpoch: engine.epoch,
        bornFrame: frameCount,
        firstX: c.x,
        firstY: c.y,
        x: c.x,
        y: c.y,
        lastX: c.x,
        lastY: c.y,
        lastEpoch: engine.epoch,
        lastFrame: frameCount,
        frames: 0,
        hits: 0,
        maxArea: 0,
        maxPersistence: 0,
        maxSupport: 0,
        minLum: Infinity,
        path: [],
        active: true,
        matchedThisScan: false
      };
      microvoidTracks.push(best);
    }

    best.matchedThisScan = true;
    best.active = true;
    best.lastX = best.x;
    best.lastY = best.y;
    best.x = c.x;
    best.y = c.y;
    best.lastEpoch = engine.epoch;
    best.lastFrame = frameCount;
    best.frames += 1;
    best.hits += 1;
    best.maxArea = Math.max(best.maxArea, c.area);
    best.maxPersistence = Math.max(best.maxPersistence, best.frames);
    best.maxSupport = Math.max(best.maxSupport, c.support || 0);
    best.minLum = Math.min(best.minLum, c.minLum);
    best.path.push({ epoch: engine.epoch, frame: frameCount, x: c.x, y: c.y, area: c.area });
    if (best.path.length > 48) best.path.shift();

    matched.push({
      ...c,
      trackId: best.id,
      persistence: best.frames,
      bornEpoch: best.bornEpoch,
      drift: Number(Math.sqrt((best.x - best.firstX) ** 2 + (best.y - best.firstY) ** 2).toFixed(6)),
      dx: Number((best.x - best.lastX).toFixed(6)),
      dy: Number((best.y - best.lastY).toFixed(6)),
      maxArea: best.maxArea
    });
  }

  for (const t of microvoidTracks) t.matchedThisScan = false;
  // Keep recent tracks and all meaningful persistent tracks for export/trails.
  microvoidTracks = microvoidTracks.filter(t => frameCount - t.lastFrame <= 240 || t.maxPersistence >= 2).slice(-160);
  matched.sort((a, b) => b.persistence - a.persistence || b.area - a.area || a.minLum - b.minLum);
  return matched;
}

function trackSummary(t) {
  return {
    id: t.id,
    bornEpoch: t.bornEpoch,
    lastEpoch: t.lastEpoch,
    frames: t.frames,
    maxArea: t.maxArea,
    x: Number(t.x.toFixed(6)),
    y: Number(t.y.toFixed(6)),
    drift: Number(Math.sqrt((t.x - t.firstX) ** 2 + (t.y - t.firstY) ** 2).toFixed(6)),
    minLum: Number(t.minLum.toFixed(2)),
    active: !!t.active,
    path: t.path?.slice(-12) || []
  };
}

function drawMicrovoidTrails(rect) {
  if (!rect || !microvoidTracks.length) return;
  ctx.save();
  ctx.lineWidth = Math.max(1, canvas.width * 0.0011);
  for (const t of microvoidTracks) {
    if (!t.path?.length || frameCount - t.lastFrame > 180) continue;
    const alpha = t.active ? 0.95 : Math.max(0.18, 0.55 - (frameCount - t.lastFrame) / 360);
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = t.active ? '#ffedd0' : '#7fdcff';
    ctx.fillStyle = t.active ? '#0b0504' : '#163044';
    ctx.beginPath();
    for (let i = 0; i < t.path.length; i++) {
      const p = t.path[i];
      const px = rect.x + p.x * rect.w;
      const py = rect.y + p.y * rect.h;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.stroke();
    const px = rect.x + t.x * rect.w;
    const py = rect.y + t.y * rect.h;
    const r = Math.max(3, Math.sqrt(t.maxArea) * 1.5);
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

function localFieldSupport(x, y, r = 0.025) {
  const f = engine.field;
  let count = 0, support = 0;
  const r2 = r * r;
  for (let i = 0; i < engine.n; i++) {
    const dx = wrapDeltaApp(x, f.x[i]);
    const dy = wrapDeltaApp(y, f.y[i]);
    const d2 = dx * dx + dy * dy;
    if (d2 <= r2) {
      const fall = 1 - Math.sqrt(d2) / (r + 1e-9);
      const s = (f.intensity[i] * 0.32 + Math.abs(f.memory[i]) * 0.18 + f.crystal[i] * 0.36 + (1 - Math.min(1, f.pressure[i] * 4)) * 0.14);
      support += s * fall;
      count += fall;
    }
  }
  return { support: count ? support / count : 0, nearby: Math.round(count) };
}

function makeVoidVerificationPacket(component, visibleImg, scanOriginX, scanOriginY, scanW, scanH, rect) {
  const visible = visiblePatchStats(component, visibleImg, scanOriginX, scanOriginY, scanW, scanH, 8);
  const raw = internalRasterPatchStats(component.x, component.y, 5);
  const field = localFieldPacket(component.x, component.y);
  const support24 = field.supportRadii.find(r => Math.abs(r.radius - 0.024) < 1e-9)?.support ?? component.support;
  let conclusion = 'unclassified';
  if (visible.darkCount > 0 && raw.darkCount > 0 && support24 < 0.08) conclusion = 'field-support-microvoid-candidate';
  else if (visible.darkCount > 0 && raw.darkCount > 0) conclusion = 'raster-projection-microvoid-candidate';
  else if (visible.darkCount > 0) conclusion = 'visible-overlay-or-scaling-artifact-candidate';
  return {
    version: '0.2e-verification-packet',
    overlayIsolation,
    overlayActive: overlaysActive(),
    fieldRect: rect ? {
      x: Number((rect.x / canvas.width).toFixed(5)),
      y: Number((rect.y / canvas.height).toFixed(5)),
      w: Number((rect.w / canvas.width).toFixed(5)),
      h: Number((rect.h / canvas.height).toFixed(5)),
      scale: Number((rect.scale || 0).toFixed(4))
    } : null,
    visible,
    rawInternalRaster: raw,
    fieldSupport: field,
    conclusion
  };
}

function visiblePatchStats(component, img, scanOriginX, scanOriginY, scanW, scanH, radius = 8) {
  const data = img.data;
  const cx = Math.round(component.screenX * canvas.width - scanOriginX);
  const cy = Math.round(component.screenY * canvas.height - scanOriginY);
  let minLum = Infinity, maxLum = -Infinity, sumLum = 0, count = 0, darkCount = 0;
  const rows = [];
  for (let yy = cy - radius; yy <= cy + radius; yy++) {
    const row = [];
    for (let xx = cx - radius; xx <= cx + radius; xx++) {
      if (xx < 0 || xx >= scanW || yy < 0 || yy >= scanH) { row.push(null); continue; }
      const off = (yy * scanW + xx) * 4;
      const lum = data[off] * 0.2126 + data[off + 1] * 0.7152 + data[off + 2] * 0.0722;
      minLum = Math.min(minLum, lum);
      maxLum = Math.max(maxLum, lum);
      sumLum += lum;
      count += 1;
      if (lum <= 52 && data[off] <= 72 && data[off + 1] <= 72 && data[off + 2] <= 72) darkCount += 1;
      row.push(Number(lum.toFixed(1)));
    }
    rows.push(row);
  }
  const centerOff = (Math.max(0, Math.min(scanH - 1, cy)) * scanW + Math.max(0, Math.min(scanW - 1, cx))) * 4;
  const centerLum = data[centerOff] * 0.2126 + data[centerOff + 1] * 0.7152 + data[centerOff + 2] * 0.0722;
  return {
    source: 'final-visible-field-canvas',
    radiusPixels: radius,
    center: { x: cx, y: cy },
    minLum: Number((Number.isFinite(minLum) ? minLum : 0).toFixed(2)),
    maxLum: Number((Number.isFinite(maxLum) ? maxLum : 0).toFixed(2)),
    meanLum: Number((count ? sumLum / count : 0).toFixed(2)),
    centerLum: Number(centerLum.toFixed(2)),
    darkCount,
    samples: count,
    luminanceMatrix: rows
  };
}

function internalRasterPatchStats(fieldX, fieldY, radius = 5) {
  if (!imageData) return { error: 'no imageData' };
  const data = imageData.data;
  const w = engine.w, h = engine.h;
  const ix = Math.max(0, Math.min(w - 1, Math.round(fieldX * (w - 1))));
  const iy = Math.max(0, Math.min(h - 1, Math.round(fieldY * (h - 1))));
  let minLum = Infinity, maxLum = -Infinity, sumLum = 0, count = 0, darkCount = 0;
  const rows = [];
  for (let yy = iy - radius; yy <= iy + radius; yy++) {
    const row = [];
    for (let xx = ix - radius; xx <= ix + radius; xx++) {
      if (xx < 0 || xx >= w || yy < 0 || yy >= h) { row.push(null); continue; }
      const off = (yy * w + xx) * 4;
      const lum = data[off] * 0.2126 + data[off + 1] * 0.7152 + data[off + 2] * 0.0722;
      minLum = Math.min(minLum, lum);
      maxLum = Math.max(maxLum, lum);
      sumLum += lum;
      count += 1;
      if (lum <= 52 && data[off] <= 72 && data[off + 1] <= 72 && data[off + 2] <= 72) darkCount += 1;
      row.push(Number(lum.toFixed(1)));
    }
    rows.push(row);
  }
  const centerOff = (iy * w + ix) * 4;
  const centerLum = data[centerOff] * 0.2126 + data[centerOff + 1] * 0.7152 + data[centerOff + 2] * 0.0722;
  const ri = engine.field.rasterIntensity?.[iy * w + ix] ?? null;
  return {
    source: 'raw-internal-sim-raster-before-scaling',
    radiusPixels: radius,
    center: { x: ix, y: iy, width: w, height: h },
    minLum: Number((Number.isFinite(minLum) ? minLum : 0).toFixed(2)),
    maxLum: Number((Number.isFinite(maxLum) ? maxLum : 0).toFixed(2)),
    meanLum: Number((count ? sumLum / count : 0).toFixed(2)),
    centerLum: Number(centerLum.toFixed(2)),
    darkCount,
    samples: count,
    rasterIntensityAtCenter: ri == null ? null : Number(ri.toFixed(6)),
    luminanceMatrix: rows
  };
}

function localFieldPacket(x, y) {
  const radii = [0.006, 0.012, 0.024, 0.048];
  const supportRadii = radii.map(radius => ({ radius, ...roundSupport(localFieldSupport(x, y, radius)) }));
  const f = engine.field;
  const nearest = [];
  for (let i = 0; i < engine.n; i++) {
    const dx = wrapDeltaApp(x, f.x[i]);
    const dy = wrapDeltaApp(y, f.y[i]);
    const d = Math.sqrt(dx * dx + dy * dy);
    nearest.push({ i, d, dx, dy });
  }
  nearest.sort((a, b) => a.d - b.d);
  const nearestSamples = nearest.slice(0, 12).map(item => ({
    index: item.i,
    distance: Number(item.d.toFixed(6)),
    dx: Number(item.dx.toFixed(6)),
    dy: Number(item.dy.toFixed(6)),
    x: Number(f.x[item.i].toFixed(6)),
    y: Number(f.y[item.i].toFixed(6)),
    intensity: Number(f.intensity[item.i].toFixed(6)),
    pressure: Number(f.pressure[item.i].toFixed(6)),
    memory: Number(f.memory[item.i].toFixed(6)),
    crystal: Number(f.crystal[item.i].toFixed(6)),
    relation: Number(f.relation[item.i].toFixed(6)),
    phase: Number(f.phase[item.i].toFixed(6))
  }));
  const nearSet = new Set(nearest.filter(n => n.d <= 0.048).map(n => n.i));
  let incidentEdges = 0, internalEdges = 0, weightSum = 0;
  const e = engine.edges;
  for (let k = 0; k < engine.edgeCount; k++) {
    const aNear = nearSet.has(e.a[k]);
    const bNear = nearSet.has(e.b[k]);
    if (aNear || bNear) {
      incidentEdges += 1;
      weightSum += e.w[k];
      if (aNear && bNear) internalEdges += 1;
    }
  }
  return {
    source: 'sample-edge-field-support',
    supportRadii,
    nearestSamples,
    edgesNearRadius048: {
      incident: incidentEdges,
      internal: internalEdges,
      meanWeight: Number((incidentEdges ? weightSum / incidentEdges : 0).toFixed(6))
    }
  };
}

function roundSupport(s) {
  return { support: Number(s.support.toFixed(6)), nearby: s.nearby };
}

function wrapDeltaApp(a, b) {
  let d = b - a;
  d -= Math.round(d);
  return d;
}

function captureCanvasThumb() {
  try {
    const tw = 320;
    const th = Math.round(tw * canvas.height / Math.max(1, canvas.width));
    const c = document.createElement('canvas');
    c.width = tw; c.height = th;
    const cctx = c.getContext('2d');
    cctx.drawImage(canvas, 0, 0, tw, th);
    return c.toDataURL('image/png');
  } catch {
    return null;
  }
}

function exportVoidEvents() {
  const payload = {
    type: 'chrysalis-vault.void-events',
    version: CHRYSALIS_VERSION,
    exported: new Date().toISOString(),
    freezeOnVoid,
    overlayIsolation,
    overlayActive: overlaysActive(),
    tracking: { freezeSafe: true, scansWhilePaused: false, note: '0.2e stops scanning while frozen/paused so persistence is live only.' },
    events: voidEvents,
    tracks: microvoidTracks.map(trackSummary),
    lastScan: lastVoidScan,
    frameThumb: savedFrameThumb
  };
  downloadJson(payload, `chrysalis_void_events_epoch_${engine.epoch}.json`);
}

function exportScreenshot() {
  canvas.toBlob(blob => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `chrysalis_frame_epoch_${engine.epoch}.png`;
    a.click();
    URL.revokeObjectURL(url);
  }, 'image/png');
}

function downloadJson(obj, filename) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function drawVignette() {
  const g = ctx.createRadialGradient(canvas.width / 2, canvas.height / 2, canvas.height * 0.1, canvas.width / 2, canvas.height / 2, canvas.width * 0.68);
  g.addColorStop(0, 'rgba(255,255,255,0.02)');
  g.addColorStop(0.64, 'rgba(0,0,0,0.0)');
  g.addColorStop(1, 'rgba(0,0,0,0.72)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
}

function updateHud() {
  const s = engine.computeStats();
  els.hudPhase.textContent = `${engine.phase.toUpperCase()} · unfold ${s.unfold.toFixed(2)} · fold ${s.fold.toFixed(2)} · epoch ${engine.epoch}`;
  els.hudScore.textContent = `score ${s.score.toFixed(3)} · coh ${s.coherence.toFixed(3)} · median ${s.median.toFixed(3)}`;
  els.hudVault.textContent = `vault ${s.graphs}/${engine.vault.maxGraphs} · passive · compressions ${s.compressionCount}`;
  els.hudDebt.textContent = `continuity ${s.continuityDebt.toFixed(4)} · cancellation ${s.cancellationDebt.toFixed(5)} · pressure ${s.pressureMean.toFixed(3)}`;
  els.hudGraph.textContent = `graph ${s.lastInsertedGraph || '—'} · compression ${engine.lastCompression.toFixed(3)} · overlays ${showTopography ? 'topo ' : ''}${showVaultOverlay ? 'graph ' : ''}${showCavityProbe ? 'cavity' : 'off'}`;
  const probe = showCavityProbe ? (lastCavityProbe || engine.makeSourceCavityProbe({ sourceIndex: sourceLockIndex, depth: cavityDepth, mode: cavityMode })) : null;
  els.hudCavity.textContent = cavityWell.active ? `cavity well 3D · ${cavityWell.resolved}${cavityWell.ruptureActive ? ' · rupture' : ''} · depth ${cavityWell.depth.toFixed(2)} · aperture ${cavityWell.aperture.toFixed(5)} · mouth ${(cavityWell.mouthWidth * 100).toFixed(0)}% · localQ ${cavityWell.localQuality.toFixed(1)}× · deficit ${cavityWell.supportDeficit.toFixed(3)} · fill ${cavityWell.fillRate.toFixed(4)}` : (probe ? `cavity ${cavityMode} · lock ${probe.source.index} · source ${probe.stats.sourceCoherence.toFixed(3)} · d ${probe.depth.toFixed(2)} · probe ${lastProbeMs.toFixed(1)}ms · passive` : `cavity off · Z/3 Cavity Well · J punch · Q turnaround · localQ ${referencePunch.localQuality.toFixed(1)}× · deficit ${referencePunch.supportDeficit.toFixed(3)} · fill ${referencePunch.fillRate.toFixed(4)}`);
  const lastEvent = voidEvents[voidEvents.length - 1];
  els.hudVoid.textContent = voidWatch
    ? `void VERIFY ON · overlays isolated · freeze ${freezeOnVoid ? 'ON' : 'OFF'} · events ${voidEvents.length}${lastEvent ? ` · last e${lastEvent.epoch} t${lastEvent.top.trackId} ${lastEvent.verification?.conclusion || lastEvent.top.kind} ${lastEvent.top.area}px live${lastEvent.top.persistence} @ ${lastEvent.top.x.toFixed(2)},${lastEvent.top.y.toFixed(2)}` : ''}`
    : `void VERIFY OFF · W arm · E export packet log · K screenshot`;
  els.hudFrames.textContent = `${CHRYSALIS_VERSION} · ${running ? 'auto' : 'frozen'} · ${cavityWell.active ? 'cavity-well-3d' : (camera.deep ? (camera.turnaround ? 'turnaround-punch' : 'aperture-camera') : 'topdown')} · baseQ ${Math.round(engine.quality * 100)}% · localQ ${referencePunch.localQuality.toFixed(1)}× · ${engine.w}×${engine.h} · ${s.samples} samples · ${s.edges} edges · ${gpuFieldDraw && gpuRenderer.ok ? 'gpu' : 'cpu'} · ${perfModes[perfModeIndex].name}`;
  els.voidJson.textContent = JSON.stringify({
    watch: voidWatch,
    freezeOnVoid,
    events: voidEvents.length,
    overlayIsolation,
    overlayActive: overlaysActive(),
    tracking: { freezeSafe: true, scansWhilePaused: false },
    last: lastEvent ? { epoch: lastEvent.epoch, track: lastEvent.top.trackId, kind: lastEvent.top.kind, conclusion: lastEvent.verification?.conclusion, area: lastEvent.top.area, livePersistence: lastEvent.top.persistence, x: Number(lastEvent.top.x.toFixed(4)), y: Number(lastEvent.top.y.toFixed(4)), support: Number(lastEvent.top.support.toFixed(4)), rawDark: lastEvent.verification?.rawInternalRaster?.darkCount, visibleDark: lastEvent.verification?.visible?.darkCount } : null,
    tracks: microvoidTracks.filter(t => t.active).length,
    scan: lastVoidScan ? { mode: lastVoidScan.mode, darkCount: lastVoidScan.darkCount, components: lastVoidScan.components.length, activeTracks: lastVoidScan.activeTracks?.length || 0 } : null
  }, null, 2);
  els.vaultJson.textContent = JSON.stringify({
    graphs: engine.vault.graphs.length,
    last: engine.vault.lastInsertedId,
    reenter: engine.vault.lastReenteredId,
    phase: engine.phase,
    quality: Number(engine.quality.toFixed(2)),
    renderOnlyQuality: true,
    ontologicalFocus: { active: referencePunch.active, localQuality: Number(referencePunch.localQuality.toFixed(3)), supportDeficit: Number(referencePunch.supportDeficit.toFixed(4)), fillRate: Number(referencePunch.fillRate.toFixed(5)), turnaround: camera.turnaround },
    time: Number(engine.timeScale.toFixed(2)),
    voidEvents: voidEvents.length,
    cavityWell: { active: cavityWell.active, source: cavityWell.source, depth: Number(cavityWell.depth.toFixed(3)), aperture: Number(cavityWell.aperture.toFixed(6)), supportDeficit: Number(cavityWell.supportDeficit.toFixed(4)), fillRate: Number(cavityWell.fillRate.toFixed(5)), localQuality: Number(cavityWell.localQuality.toFixed(3)), resolved: cavityWell.resolved }
  }, null, 2);
}

function saveJson() {
  const save = engine.exportSave();
  save.viewer = { voidEvents, microvoidTracks: microvoidTracks.map(trackSummary), lastVoidScan, freezeOnVoid, showMicrovoidTrail, overlayIsolation, overlayActive: overlaysActive(), tracking: { freezeSafe: true, scansWhilePaused: false }, savedFrameThumb, lastDiveTarget, camera: { deep: camera.deep, fieldX: camera.fieldX, fieldY: camera.fieldY, zoom: camera.targetZoom, turnaround: camera.turnaround }, referencePunch, cavityWell };
  const blob = new Blob([JSON.stringify(save, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `chrysalis_vault_save_epoch_${engine.epoch}.json`;
  a.click();
  URL.revokeObjectURL(url);
  status('Saved Chrysalis Vault state.');
}

function loadJson(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const save = JSON.parse(reader.result);
      engine.loadSave(save);
      if (save.viewer?.cavityWell) Object.assign(cavityWell, save.viewer.cavityWell);
      if (save.viewer?.camera) Object.assign(camera, { fieldX: save.viewer.camera.fieldX ?? camera.fieldX, fieldY: save.viewer.camera.fieldY ?? camera.fieldY, targetZoom: save.viewer.camera.zoom ?? camera.targetZoom, turnaround: save.viewer.camera.turnaround ?? false, deep: save.viewer.camera.deep ?? false });
      updateControls();
      status(`Loaded ${save.version || 'save'} at epoch ${save.epoch ?? 0}.`);
    } catch (err) {
      console.error(err);
      status('Load failed: ' + err.message);
    }
  };
  reader.readAsText(file);
}

function reset() {
  const seed = `chrysalis-${Date.now().toString(36)}`;
  const fresh = new ChrysalisEngine({ quality: Math.min(16, Math.max(0.15, engine.quality)), timeScale: engine.timeScale, seed });
  Object.assign(engine, fresh);
  cavityWell.active = false; cavityWell.depth = 0; cavityWell.targetDepth = 0; cavityWell.ruptureActive = false; cavityWell.rupturePower = 0; cavityWell.mouthWidth = 0.16; cavityWell.targetMouthWidth = 0.16; referencePunch.active = false;
  updateControls();
  status('Restarted from bare projective fullness.');
}

function toggleFullscreen() {
  if (!document.fullscreenElement) document.documentElement.requestFullscreen?.();
  else document.exitFullscreen?.();
}

function setHiddenUI(v) {
  hiddenUI = v;
  document.body.classList.toggle('hide-ui', hiddenUI);
}

els.toggle.addEventListener('click', () => { running = !running; updateControls(); });
els.save.addEventListener('click', saveJson);
els.loadBtn.addEventListener('click', () => els.load.click());
els.load.addEventListener('change', e => e.target.files?.[0] && loadJson(e.target.files[0]));
els.reset.addEventListener('click', reset);
els.quality.addEventListener('input', e => { engine.setResolutionFromQuality(Number(e.target.value)); pendingHiResCommit = true; referencePunch.lastQualityChangeEpoch = engine.epoch; referencePunch.targetQuality = Math.max(referencePunch.targetQuality, focusQualityForZoom(camera.targetZoom)); if (cavityWell.active) cavityWell.targetQuality = cavityWellQuality(); updateControls(); status('Reference quality changed render-only. Press Apply Hi-Res to rebuild the substrate/raster at this ceiling.'); });
els.time.addEventListener('input', e => { engine.timeScale = Number(e.target.value); updateControls(); });
els.hideUi.addEventListener('click', () => setHiddenUI(!hiddenUI));
els.fullscreen.addEventListener('click', toggleFullscreen);
els.voidWatchBtn.addEventListener('click', () => setVoidWatch(!voidWatch));
els.exportVoid.addEventListener('click', exportVoidEvents);
els.screenshot.addEventListener('click', exportScreenshot);
els.microTrail?.addEventListener('click', () => { showMicrovoidTrail = !showMicrovoidTrail; status(`Microvoid trail ${showMicrovoidTrail ? 'on' : 'off'}.`); });
els.smoothDraw?.addEventListener('click', () => { smoothFieldDraw = !smoothFieldDraw; updateControls(); status(`Top-down field smoothing ${smoothFieldDraw ? 'enabled for aesthetics' : 'disabled for aperture truth'}.`); });
els.applyHiRes?.addEventListener('click', commitHiResSubstrate);
els.gpuRender?.addEventListener('click', () => { gpuFieldDraw = !gpuFieldDraw; updateControls(); status(gpuRenderer.ok ? `GPU field renderer ${gpuFieldDraw ? 'enabled' : 'disabled'}.` : `GPU renderer unavailable: ${gpuRenderer.reason || 'unknown error'}`); });
els.perfMode?.addEventListener('click', () => { perfModeIndex = (perfModeIndex + 1) % perfModes.length; updateControls(); const m = perfModes[perfModeIndex]; status(`Performance mode ${m.name}: ${m.computeBudget} sim-steps/frame cap, render every ${m.renderEvery} frame(s).`); });

canvas.addEventListener('wheel', e => {
  e.preventDefault();
  const factor = Math.exp(-e.deltaY * 0.001);
  if (cavityWell.active) { cavityWell.targetDepth = Math.max(0.4, Math.min(11.5, cavityWell.targetDepth + Math.log(factor) * 1.35)); cavityWell.targetQuality = cavityWellQuality(cavityWell.targetDepth); }
  else camera.targetZoom = Math.max(0.55, Math.min(512, camera.targetZoom * factor));
}, { passive: false });

canvas.addEventListener('pointerdown', e => {
  dragging = true;
  canvas.setPointerCapture(e.pointerId);
  dragStart = { x: e.clientX, y: e.clientY, px: camera.panX, py: camera.panY, fieldX: camera.fieldX, fieldY: camera.fieldY, pitch: cavityWell.pitch };
});
canvas.addEventListener('pointermove', e => {
  if (!dragging || !dragStart) return;
  const dpr = window.devicePixelRatio || 1;
  if (cavityWell.active) {
    cavityWell.yaw += (e.clientX - dragStart.x) * 0.0025;
    cavityWell.pitch = Math.max(-0.35, Math.min(0.55, (dragStart.pitch ?? cavityWell.pitch) + (e.clientY - dragStart.y) * 0.0016));
  } else if (camera.deep) {
    const baseScale = Math.min(canvas.width / Math.max(1, engine.w), canvas.height / Math.max(1, engine.h));
    const scale = Math.max(0.001, baseScale * camera.zoom);
    camera.fieldX = wrap01App((dragStart.fieldX ?? camera.fieldX) - (e.clientX - dragStart.x) * dpr / (engine.w * scale));
    camera.fieldY = wrap01App((dragStart.fieldY ?? camera.fieldY) - (e.clientY - dragStart.y) * dpr / (engine.h * scale));
  } else {
    camera.panX = dragStart.px + (e.clientX - dragStart.x) * dpr;
    camera.panY = dragStart.py + (e.clientY - dragStart.y) * dpr;
  }
});
canvas.addEventListener('pointerup', e => {
  dragging = false;
  dragStart = null;
  try { canvas.releasePointerCapture(e.pointerId); } catch {}
});

window.addEventListener('keydown', e => {
  const k = e.key.toLowerCase();
  if (k === 'escape') { e.preventDefault(); if (cavityWell.active) exitCavityWell(); else if (camera.deep) exitDeepCamera(); else if (showCavityProbe) { showCavityProbe = false; status('Closed cavity probe.'); } return; }
  if (k === ' ') { e.preventDefault(); running = !running; updateControls(); }
  if (k === 'h') setHiddenUI(!hiddenUI);
  if (k === 'f') toggleFullscreen();
  if (k === 'o') { if (cavityWell.active) { cavityWell.targetDepth = Math.min(11.5, cavityWell.targetDepth + 0.22); cavityWell.targetQuality = cavityWellQuality(cavityWell.targetDepth); } else camera.targetZoom = Math.min(512, camera.targetZoom * 1.18); }
  if (k === 'p') { if (cavityWell.active) { cavityWell.targetDepth = Math.max(0.4, cavityWell.targetDepth - 0.22); cavityWell.targetQuality = cavityWellQuality(cavityWell.targetDepth); } else camera.targetZoom = Math.max(0.55, camera.targetZoom / 1.18); }
  if (k === 'c') cinematicPan = !cinematicPan;
  if (k === 't') { if (overlayIsolation) status('Topography blocked while void verification is armed.'); else showTopography = !showTopography; }
  if (k === 'g') { if (overlayIsolation) status('Graph overlay blocked while void verification is armed.'); else showVaultOverlay = !showVaultOverlay; }
  if (k === 'v') { if (overlayIsolation) status('Cavity probe blocked while void verification is armed.'); else showCavityProbe = !showCavityProbe; }
  if (k === 'l') { if (overlayIsolation) status('Source lock/cavity probe blocked while void verification is armed.'); else { const p = engine.makeSourceCavityProbe({ sourceIndex: null, depth: cavityDepth, mode: cavityMode }); sourceLockIndex = p.source.index; showCavityProbe = true; status(`Locked source candidate ${sourceLockIndex}.`); } }
  if (k === '[') { if (cavityWell.active) { widenCavityWell(-0.035); status(`Cavity mouth width ${(cavityWell.targetMouthWidth * 100).toFixed(0)}%.`); } else cavityDepth = Math.max(0, cavityDepth - 0.06); }
  if (k === 'i') { if (cavityWell.active) { widenCavityWell(0.035); status(`Cavity mouth width ${(cavityWell.targetMouthWidth * 100).toFixed(0)}%.`); } else cavityDepth = Math.min(1, cavityDepth + 0.06); }
  if (k === 'x') cavityMode = cavityMode === 'raw' ? 'polar' : cavityMode === 'polar' ? 'memory' : 'raw';
  if (k === 'w') setVoidWatch(!voidWatch);
  if (k === 'y') { if (cavityWell.active) { triggerCavityRupture(e.shiftKey ? 1.5 : 1.0); return; } freezeOnVoid = !freezeOnVoid; status(`Freeze on microvoid ${freezeOnVoid ? 'enabled' : 'disabled'}.`); }
  if (k === 'u') { if (overlayIsolation) status('Trail overlay blocked while void verification is armed. Export packet instead.'); else { showMicrovoidTrail = !showMicrovoidTrail; status(`Microvoid trail ${showMicrovoidTrail ? 'on' : 'off'}.`); } }
  if (k === 'e') exportVoidEvents();
  if (k === 'k') exportScreenshot();
  if (k === 'd') {
    const target = lastDiveTarget || voidEvents[voidEvents.length - 1]?.top || null;
    if (target) centerCameraOnField(target.x, target.y, Math.max(64, camera.targetZoom));
    else status('No captured void target yet. Arm W and capture a packet first.');
  }
  if (k === 'z' || k === '3') { enterCavityWell(chooseInteriorTarget(true), true); }
  if (k === 'j') { if (cavityWell.active) { cavityWell.targetDepth = Math.min(11.5, cavityWell.targetDepth + 0.85); if (cavityWell.ruptureActive) triggerCavityRupture(0.42); else cavityWell.targetQuality = cavityWellQuality(cavityWell.targetDepth); status(`Cavity well punch deeper · target depth ${cavityWell.targetDepth.toFixed(2)} · localQ ${cavityWell.targetQuality.toFixed(1)}×.`); } else hardReferencePunch(); }
  if (k === 'q') { if (cavityWell.active) { cavityWell.yaw += Math.PI; status('Cavity well turnaround flipped 180° inside the derived chart.'); } else if (!camera.deep) hardReferencePunch(); else { camera.turnaround = !camera.turnaround; activateReferenceFocus(camera.targetZoom, camera.turnaround); status(`Turnaround view ${camera.turnaround ? 'on' : 'off'} · local focus ${referencePunch.targetQuality.toFixed(1)}×.`); } }
  if (k === 'b') { camera.deep = !camera.deep; if (camera.deep) activateReferenceFocus(camera.targetZoom, false); status(camera.deep ? 'Direct RAM-backed aperture viewport on.' : 'Normal raster viewport on.'); }
  if (k === 'r') { if (cavityWell.active) { exitCavityWell(); return; } if (camera.deep) { exitDeepCamera(); return; } if (showCavityProbe) { cavityMode = 'raw'; return; } camera.panX = camera.panY = 0; camera.targetZoom = 1; referencePunch.active = false; clearProbeOverlays(); }
  if (k === 'm' && showCavityProbe) cavityMode = 'memory';
  if (k === 's' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); saveJson(); }
});

fitCanvas();
updateControls();
status('Chrysalis Vault 0.3a initialized. Z/3 enters Cavity Well; Y performs WIDE RUPTURE; [ / I adjust mouth width; R/Esc exits.');
requestAnimationFrame(step);
