export const CHRYSALIS_VERSION = 'chrysalis-vault-0.3d-lab-performance';

const TAU = Math.PI * 2;

function clamp(x, a = 0, b = 1) { return Math.max(a, Math.min(b, x)); }
function fract(x) { return x - Math.floor(x); }
function phaseWrap(x) { return Math.atan2(Math.sin(x), Math.cos(x)); }
function round(x, n = 6) { return Number((Number.isFinite(x) ? x : 0).toFixed(n)); }
function makeArray(n, fill = 0) { const a = new Float32Array(n); if (fill) a.fill(fill); return a; }
function toPlainArray(a, digits = 5) { return Array.from(a, v => Number(v.toFixed(digits))); }
function fromArray(a, n, fill = 0) { const out = makeArray(n, fill); if (Array.isArray(a)) out.set(a.slice(0, n)); return out; }
function wrap01(x) { return ((x % 1) + 1) % 1; }
function wrapDelta(a, b) { let d = b - a; d -= Math.round(d); return d; }

function xorshift32(seed) {
  let x = seed >>> 0;
  return () => {
    x ^= x << 13; x >>>= 0;
    x ^= x >>> 17; x >>>= 0;
    x ^= x << 5; x >>>= 0;
    return (x >>> 0) / 4294967296;
  };
}

function hashString(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function medianOf(values) {
  if (!values.length) return 0;
  const a = values.slice().sort((x, y) => x - y);
  return a[Math.floor(a.length / 2)];
}

function hslToRgb(h, s, l) {
  let r, g, b;
  if (s === 0) {
    r = g = b = l;
  } else {
    const hue2rgb = (p, q, t) => {
      if (t < 0) t += 1;
      if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    };
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    r = hue2rgb(p, q, h + 1 / 3);
    g = hue2rgb(p, q, h);
    b = hue2rgb(p, q, h - 1 / 3);
  }
  return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)];
}

function phaseColor(phase, intensity, memory, crystal, pressure) {
  // Iridescent relation color: phase determines hue; compression/memory determine light.
  const hue = wrap01(0.62 + phase / TAU + 0.08 * Math.sin(memory * 3.1) + 0.05 * crystal);
  const sat = clamp(0.44 + 0.35 * intensity + 0.12 * pressure);
  const lum = clamp(0.04 + intensity * 0.54 + memory * 0.22 + crystal * 0.28);
  return hslToRgb(hue, sat, lum);
}

function signatureDistance(a, b) {
  if (!a || !b) return 1;
  const keys = ['median', 'coherence', 'memory', 'crystal', 'pressure', 'continuityDebt', 'cancellationDebt'];
  let d = 0;
  for (const k of keys) d += Math.abs((a[k] || 0) - (b[k] || 0));
  return d / keys.length;
}

function blendSignature(a, b, lr) {
  const out = { ...(a || {}) };
  for (const [k, v] of Object.entries(b || {})) out[k] = (out[k] || 0) * (1 - lr) + v * lr;
  return out;
}

function graphKeepScore(g) {
  return (g.recurrenceScore || 0) * 0.28 +
    (g.compressionScore || 0) * 0.34 +
    (g.reentryScore || 0) * 0.08 +
    Math.min(0.16, (g.age || 0) * 0.002) -
    (g.precisionDebt || 0) * 0.18 -
    (g.continuityDebt || 0) * 0.10;
}

export class GraphVault {
  constructor(options = {}) {
    this.graphs = [];
    this.roots = [];
    this.activeGraphId = null;
    this.maxGraphs = options.maxGraphs || 256;
    this.maxDepth = options.maxDepth || 12;
    this.nextId = 1;
    this.memoryPressure = 0;
    this.lastInsertedId = null;
    this.lastReenteredId = null;
    this.quarantined = 0;
    this.passive = true;
  }

  makeId() { return `g${(this.nextId++).toString(36).padStart(4, '0')}`; }

  insertOrMerge(graph) {
    if (!graph) return null;
    const nearest = this.findNearest(graph.signature, 0.035);
    if (nearest) {
      this.merge(nearest, graph);
      this.lastInsertedId = nearest.id;
      return nearest;
    }
    graph.id = graph.id || this.makeId();
    graph.children = graph.children || [];
    graph.depth = Math.min(this.maxDepth, graph.depth || 0);
    graph.reentryScore = graph.reentryScore || 0;
    graph.recurrenceScore = graph.recurrenceScore || 0.01;
    graph.compressionScore = graph.compressionScore || 0;
    graph.precisionDebt = graph.precisionDebt || 0;
    graph.continuityDebt = graph.continuityDebt || 0;
    graph.quarantine = false;
    this.graphs.push(graph);
    this.roots.push(graph.id);
    this.lastInsertedId = graph.id;
    this.prune();
    return graph;
  }

  merge(base, incoming) {
    const lr = 0.10;
    base.age = Math.max(base.age || 0, incoming.age || 0) + 1;
    base.time = incoming.time;
    base.cycle = incoming.cycle;
    base.epoch = incoming.epoch;
    base.recurrenceScore = clamp((base.recurrenceScore || 0) + 0.018 + (incoming.recurrenceScore || 0) * 0.03, 0, 1);
    base.compressionScore = base.compressionScore * (1 - lr) + incoming.compressionScore * lr;
    base.precisionDebt = base.precisionDebt * 0.94 + incoming.precisionDebt * 0.06;
    base.continuityDebt = base.continuityDebt * 0.94 + incoming.continuityDebt * 0.06;
    base.signature = blendSignature(base.signature, incoming.signature, lr);
    base.summary = incoming.summary;
    base.nodes = blendNodes(base.nodes, incoming.nodes, lr);
    base.edges = blendEdges(base.edges, incoming.edges, lr);
    if (incoming.id && incoming.id !== base.id && base.children.length < 8) base.children.push(incoming.id);
  }

  findNearest(sig, maxDistance = 0.1) {
    if (!sig || !this.graphs.length) return null;
    let best = null;
    let bestD = maxDistance;
    for (const g of this.graphs) {
      if (g.quarantine) continue;
      const d = signatureDistance(sig, g.signature);
      if (d < bestD) { best = g; bestD = d; }
    }
    return best;
  }

  selectForReentry() { return null; }
  updateReentryOutcome() {}

  prune() {
    this.memoryPressure = clamp(this.graphs.length / this.maxGraphs);
    if (this.graphs.length <= this.maxGraphs) return;
    this.graphs.sort((a, b) => graphKeepScore(b) - graphKeepScore(a));
    this.graphs.length = this.maxGraphs;
    const ids = new Set(this.graphs.map(g => g.id));
    this.roots = this.roots.filter(id => ids.has(id)).slice(-this.maxGraphs);
  }

  serialize() {
    return {
      graphs: this.graphs,
      roots: this.roots,
      activeGraphId: this.activeGraphId,
      maxGraphs: this.maxGraphs,
      maxDepth: this.maxDepth,
      nextId: this.nextId,
      memoryPressure: this.memoryPressure,
      lastInsertedId: this.lastInsertedId,
      lastReenteredId: this.lastReenteredId,
      quarantined: this.quarantined,
      passive: true
    };
  }

  static from(data) {
    const v = new GraphVault({ maxGraphs: data?.maxGraphs || 256, maxDepth: data?.maxDepth || 12 });
    if (data && Array.isArray(data.graphs)) {
      v.graphs = data.graphs;
      v.roots = data.roots || data.graphs.map(g => g.id).filter(Boolean);
      v.activeGraphId = data.activeGraphId || null;
      v.nextId = data.nextId || (data.graphs.length + 1);
      v.memoryPressure = data.memoryPressure || 0;
      v.lastInsertedId = data.lastInsertedId || null;
      v.lastReenteredId = null;
      v.quarantined = data.quarantined || 0;
      v.passive = true;
    }
    return v;
  }
}

function blendNodes(a = [], b = [], lr = 0.1) {
  const n = Math.min(Math.max(a.length, b.length), 24);
  const out = [];
  for (let i = 0; i < n; i++) {
    const aa = a[i] || b[i] || {};
    const bb = b[i] || aa;
    out.push({
      x: (aa.x || 0) * (1 - lr) + (bb.x || 0) * lr,
      y: (aa.y || 0) * (1 - lr) + (bb.y || 0) * lr,
      w: (aa.w || 0) * (1 - lr) + (bb.w || 0) * lr,
      p: phaseWrap((aa.p || 0) * (1 - lr) + (bb.p || 0) * lr),
      m: (aa.m || 0) * (1 - lr) + (bb.m || 0) * lr,
      c: (aa.c || 0) * (1 - lr) + (bb.c || 0) * lr,
      pressure: (aa.pressure || 0) * (1 - lr) + (bb.pressure || 0) * lr
    });
  }
  return out;
}

function blendEdges(a = [], b = [], lr = 0.1) {
  const n = Math.min(Math.max(a.length, b.length), 64);
  const out = [];
  for (let i = 0; i < n; i++) {
    const aa = a[i] || b[i] || {};
    const bb = b[i] || aa;
    out.push({
      a: aa.a ?? bb.a ?? 0,
      b: aa.b ?? bb.b ?? 0,
      w: (aa.w || 0) * (1 - lr) + (bb.w || 0) * lr,
      lag: (aa.lag || 0) * (1 - lr) + (bb.lag || 0) * lr
    });
  }
  return out;
}

export class ChrysalisEngine {
  constructor(options = {}) {
    this.quality = options.quality || 0.62;
    this.timeScale = options.timeScale || 1.0;
    this.seed = options.seed || 'chrysalis-bare-projective-bootstrap';
    this.rng = xorshift32(hashString(this.seed));
    this.version = CHRYSALIS_VERSION;
    this.epoch = 0;
    this.cycle = 0;
    this.time = 0;
    this.phaseCursor = 0;
    this.phase = 'unfold';
    this.unfold = 0;
    this.fold = 0;
    this.compressionCount = 0;
    this.lastGraphScore = 0;
    this.lastCompression = 0;
    this.lastReentryScore = 0;
    this.cancellationDebt = 0;
    this.continuityDebt = 0;
    this.precisionFloor = 1e-9;
    this.cancelEvents = 0;
    this.renderDirty = true;
    this.renderBuffers = null;
    this.vault = new GraphVault({ maxGraphs: 256, maxDepth: 12 });
    this.edgeRewireCursor = 0;
    this.lastFoldGate = false;
    this.setResolutionFromQuality(this.quality, true);
    this.resetField();
  }

  setResolutionFromQuality(q, force = false) {
    const old = this.field;
    const oldW = this.w;
    const oldH = this.h;
    const oldN = this.n;
    // 0.3c: the public slider remains render-only while a run is live, but its
    // ceiling now maps to a much larger *committable* substrate when force=true
    // (boot, restart, or the new Apply Hi-Res button). This keeps observation
    // safe by default while allowing deliberate high-resolution rim inspection.
    this.quality = clamp(q, 0.15, 48.0);
    if (!force && old) {
      this.renderDirty = true;
      return;
    }
    const simQ = clamp(this.quality, 0.15, 48.0);
    this.w = Math.round(96 + simQ * 120);       // q=16 -> ~2016 px, q=48 -> ~5856 px
    this.h = Math.round(this.w * 0.60);
    this.n = Math.round(500 + simQ * 1950);     // q=16 -> ~31.7k samples, q=48 -> ~94.1k
    this.edgeCount = Math.round(this.n * 3.4);
    if (!force && old && oldN === this.n && oldW === this.w && oldH === this.h) return;
    this.renderBuffers = null;
    this.field = {
      x: makeArray(this.n),
      y: makeArray(this.n),
      vx: makeArray(this.n),
      vy: makeArray(this.n),
      phase: makeArray(this.n),
      relation: makeArray(this.n),
      memory: makeArray(this.n),
      crystal: makeArray(this.n),
      intensity: makeArray(this.n),
      pressure: makeArray(this.n),
      phaseDelta: makeArray(this.n),
      relationDelta: makeArray(this.n),
      pressureScratch: makeArray(this.n),
      rasterIntensity: makeArray(this.w * this.h)
    };
    this.edges = {
      a: new Uint32Array(this.edgeCount),
      b: new Uint32Array(this.edgeCount),
      w: makeArray(this.edgeCount),
      lag: makeArray(this.edgeCount)
    };
    if (old && oldN) this.resampleSamplesFrom(old, oldN);
    else this.initializeSamples();
    this.initializeEdges();
  }

  initializeSamples() {
    const f = this.field;
    // Pure start: random projective relation samples. x/y are only a viewing chart.
    // No radial term, no angular multiplier, no center, no particles.
    const placed = [];
    const minD = 0.018;
    for (let i = 0; i < this.n; i++) {
      let x = this.rng(), y = this.rng();
      // Soft rejection only for view coverage. It is not used as relation topology.
      for (let tries = 0; tries < 8; tries++) {
        let ok = true;
        for (let k = Math.max(0, placed.length - 96); k < placed.length; k++) {
          const p = placed[k];
          const dx = wrapDelta(x, p.x), dy = wrapDelta(y, p.y);
          if (dx * dx + dy * dy < minD * minD) { ok = false; break; }
        }
        if (ok) break;
        x = this.rng(); y = this.rng();
      }
      placed.push({ x, y });
      f.x[i] = x;
      f.y[i] = y;
      f.vx[i] = 0;
      f.vy[i] = 0;
      f.phase[i] = phaseWrap((this.rng() * 2 - 1) * Math.PI);
      f.relation[i] = Math.tanh((this.rng() * 2 - 1) * 0.72);
      f.memory[i] = 0;
      f.crystal[i] = 0;
      f.intensity[i] = 0;
      f.pressure[i] = 0;
    }
  }

  resampleSamplesFrom(old, oldN) {
    const f = this.field;
    const expanding = this.n > oldN;
    const jitter = expanding ? Math.min(0.0045, 0.32 / Math.sqrt(Math.max(1, this.n))) : 0;
    for (let i = 0; i < this.n; i++) {
      const src = Math.min(oldN - 1, Math.floor((i / this.n) * oldN));
      const baseX = old.x?.[src] ?? this.rng();
      const baseY = old.y?.[src] ?? this.rng();
      // When increasing substrate detail, child samples inherit the old field but
      // separate by a tiny toroidal jitter. This exposes rim texture without
      // flooding genuine aperture cores with invented support.
      const a = this.rng() * TAU;
      const r = jitter * Math.sqrt(this.rng());
      f.x[i] = wrap01(baseX + Math.cos(a) * r);
      f.y[i] = wrap01(baseY + Math.sin(a) * r);
      f.vx[i] = 0;
      f.vy[i] = 0;
      f.phase[i] = phaseWrap((old.phase?.[src] ?? phaseWrap((this.rng() * 2 - 1) * Math.PI)) + (expanding ? (this.rng() * 2 - 1) * 0.012 : 0));
      f.relation[i] = Math.tanh((old.relation?.[src] ?? Math.tanh((this.rng() * 2 - 1) * 0.72)) + (expanding ? (this.rng() * 2 - 1) * 0.006 : 0));
      f.memory[i] = old.memory?.[src] ?? 0;
      f.crystal[i] = old.crystal?.[src] ?? 0;
      f.intensity[i] = old.intensity?.[src] ?? 0;
      f.pressure[i] = old.pressure?.[src] ?? 0;
    }
  }

  initializeEdges() {
    const e = this.edges;
    for (let k = 0; k < this.edgeCount; k++) {
      let a = Math.floor(this.rng() * this.n);
      let b = Math.floor(this.rng() * this.n);
      if (a === b) b = (b + 1 + (Math.floor(this.rng() * (this.n - 1)))) % this.n;
      e.a[k] = a;
      e.b[k] = b;
      e.w[k] = 0.18 + this.rng() * 0.64;
      e.lag[k] = phaseWrap((this.rng() * 2 - 1) * Math.PI);
    }
  }

  resetField() {
    this.initializeSamples();
    this.initializeEdges();
    this.renderDirty = true;
  }

  step(dt = 1) {
    const steps = Math.max(1, Math.floor(dt));
    for (let i = 0; i < steps; i++) this.singleStep();
  }

  singleStep() {
    this.cycle += 1;
    this.time += 1 / 60;
    this.phaseCursor = fract(this.phaseCursor + 1 / 720);
    this.unfold = 0.5 - 0.5 * Math.cos(TAU * this.phaseCursor);
    this.fold = 1 - this.unfold;
    this.phase = this.unfold >= this.fold ? 'unfold' : 'fold';

    const foldGate = this.fold > 0.965;
    if ((foldGate && !this.lastFoldGate && this.cycle > 12) || (this.compressionCount === 0 && this.cycle === 30)) {
      this.compressionCount += 1;
      const graph = this.buildMomentGraph();
      this.vault.insertOrMerge(graph);
      this.lastGraphScore = graph.compressionScore;
    }
    this.lastFoldGate = foldGate;

    this.projectiveFloatStep();
    if (this.cycle % 72 === 0) this.rewireSomeEdges();
    this.epoch = Math.floor(this.cycle / 36);
    this.renderDirty = true;
  }

  projectiveFloatStep() {
    const f = this.field;
    const n = this.n;
    f.phaseDelta.fill(0);
    f.relationDelta.fill(0);
    f.pressureScratch.fill(0);

    const relSample = [];
    const stride = Math.max(1, Math.floor(n / 512));
    for (let i = 0; i < n; i += stride) relSample.push(f.relation[i] + f.memory[i] * 0.25);
    const relMedian = medianOf(relSample);

    let cancel = 0;
    let cont = 0;
    let pressureMean = 0;
    const unfoldGain = 0.018 + 0.034 * this.unfold;
    const foldGain = 0.008 + 0.036 * this.fold;
    const selfDrive = 0.006 + 0.012 * this.unfold;

    const e = this.edges;
    for (let k = 0; k < this.edgeCount; k++) {
      const a = e.a[k], b = e.b[k];
      const w = e.w[k];
      const dp = phaseWrap(f.phase[b] - f.phase[a] - e.lag[k]);
      const dr = f.relation[b] - f.relation[a];
      const memoryLag = f.memory[b] - f.memory[a];
      const tension = Math.sin(dp + dr * 0.43 + memoryLag * 0.22);
      const returnPressure = Math.abs(tension) * w;
      const align = Math.cos(dp) * w;

      f.phaseDelta[a] += tension * w;
      f.phaseDelta[b] -= tension * w;
      f.relationDelta[a] += (dr * 0.25 + align * 0.05) * w;
      f.relationDelta[b] -= (dr * 0.25 + align * 0.05) * w;
      f.pressureScratch[a] += returnPressure;
      f.pressureScratch[b] += returnPressure;

      // Edges remember recurrence, but weakly. No graph-vault steering in 0.2.
      e.w[k] = clamp(w * 0.9996 + Math.max(0, align) * 0.00055 - returnPressure * 0.00008, 0.015, 1.25);
      e.lag[k] = phaseWrap(e.lag[k] * 0.9995 + dp * 0.0005);
    }

    for (let i = 0; i < n; i++) {
      const pressure = f.pressureScratch[i] / 4.0;
      const normalizedPressure = pressure / (1 + pressure + Math.abs(f.relation[i] - relMedian));
      const noNull = 1 / (1 + Math.abs(f.phaseDelta[i]) * 0.24 + Math.abs(f.relationDelta[i]) * 0.35 + Math.abs(f.memory[i]) * 0.18);
      const self = Math.sin(f.phase[i] + f.relation[i] * 1.37 + f.memory[i] * 0.61);
      const unfoldDelta = (f.phaseDelta[i] * unfoldGain + self * selfDrive) * noNull;
      const foldDelta = -Math.sign(f.phaseDelta[i] || self || 1) * normalizedPressure * foldGain * (0.4 + Math.abs(f.memory[i]));
      const delta = unfoldDelta + foldDelta;

      const nextPhase = phaseWrap(f.phase[i] + delta);
      const nextRelation = Math.tanh(
        f.relation[i] * 0.989 +
        (f.relationDelta[i] * 0.006) +
        Math.sin(nextPhase) * 0.006 * this.unfold -
        relMedian * 0.008
      );
      const stability = 1 - clamp(Math.abs(delta) * 34 + normalizedPressure * 0.45 + Math.abs(nextRelation - f.relation[i]) * 1.6);
      const compressible = Math.max(0, stability - 0.30) * this.fold;

      f.phase[i] = nextPhase;
      f.relation[i] = nextRelation;
      f.memory[i] = Math.tanh(f.memory[i] * (0.9985 - this.fold * 0.0009) + compressible * Math.tanh(nextRelation + Math.sin(nextPhase)) * 0.026);
      f.crystal[i] = clamp(f.crystal[i] * 0.9992 + Math.max(0, compressible - 0.18) * 0.010 + Math.max(0, Math.abs(f.memory[i]) - 0.46) * 0.0012);
      f.pressure[i] = f.pressure[i] * 0.86 + normalizedPressure * 0.14;
      f.intensity[i] = f.intensity[i] * 0.89 + clamp(Math.abs(delta) * 18 + normalizedPressure * 0.58 + f.crystal[i] * 0.34) * 0.11;

      // The view chart is allowed to breathe slightly from relation pressure, but topology is not grid-based.
      const push = Math.tanh(f.relationDelta[i]) * 0.00075 * (0.35 + this.unfold);
      const drift = Math.sin(nextPhase) * 0.00016 * this.unfold;
      f.vx[i] = f.vx[i] * 0.94 + (push + drift) * 0.06;
      f.vy[i] = f.vy[i] * 0.94 + (Math.cos(nextPhase) * 0.00016 * this.unfold - push * 0.37) * 0.06;
      f.x[i] = wrap01(f.x[i] + f.vx[i]);
      f.y[i] = wrap01(f.y[i] + f.vy[i]);

      if (Math.abs(delta) < this.precisionFloor * 80 && normalizedPressure > 0.22) cancel += 1;
      cont += Math.abs(delta) + normalizedPressure * 0.31 + Math.abs(nextRelation - relMedian) * 0.035;
      pressureMean += normalizedPressure;
    }

    this.cancellationDebt = this.cancellationDebt * 0.975 + (cancel / n) * 0.025;
    this.continuityDebt = this.continuityDebt * 0.965 + clamp(cont / n) * 0.035;
    this.cancelEvents += cancel > n * 0.0008 ? 1 : 0;
    this.lastPressureMean = pressureMean / n;
  }


  applyReferenceRupture(options = {}) {
    // 0.3a experimental invasive operator.
    // This is not a new autonomous force. It is a deliberate reference-surgery event:
    // widen the local chart mouth by displacing samples away from the target and
    // shearing phase/relation around the rim so the existing projective float must
    // re-equilibrate around a real local support gap.
    const f = this.field;
    if (!f || !this.n) return { affected: 0, radius: 0, strength: 0, meanPush: 0, maxPush: 0 };
    const x = wrap01(Number.isFinite(options.x) ? options.x : 0.5);
    const y = wrap01(Number.isFinite(options.y) ? options.y : 0.5);
    const radius = clamp(options.radius ?? 0.18, 0.018, 0.42);
    const strength = clamp(options.strength ?? 1.0, 0.05, 3.2);
    const inner = radius * clamp(options.inner ?? 0.42, 0.18, 0.72);
    const rim = radius * clamp(options.rim ?? 0.82, 0.45, 1.0);
    let affected = 0, totalPush = 0, maxPush = 0;
    for (let i = 0; i < this.n; i++) {
      let dx = wrapDelta(x, f.x[i]);
      let dy = wrapDelta(y, f.y[i]);
      let d = Math.hypot(dx, dy);
      if (d >= radius) continue;
      let ux, uy;
      if (d < 1e-7) {
        const a = (this.rng ? this.rng() : Math.random()) * TAU;
        ux = Math.cos(a); uy = Math.sin(a); d = 1e-7;
      } else {
        ux = dx / d; uy = dy / d;
      }
      const t = clamp(1 - d / radius);
      const core = clamp(1 - d / Math.max(1e-6, inner));
      const rimT = clamp(1 - Math.abs(d - rim) / Math.max(1e-6, radius * 0.22));
      const ease = t * t * (3 - 2 * t);
      const bore = core * core;
      // Hard radial displacement creates the actual support gap. The rim pressure
      // lets the existing float decide whether the gap stays, moves, or fills.
      const push = Math.min(radius * 0.72, strength * (radius * 0.028 * ease + Math.max(0, inner - d) * 0.86 * bore));
      f.x[i] = wrap01(f.x[i] + ux * push);
      f.y[i] = wrap01(f.y[i] + uy * push);
      const angle = Math.atan2(uy, ux);
      const shear = Math.sin(angle * 3 + this.time * 0.19) * 0.16 + Math.cos(angle * 2 - this.time * 0.11) * 0.08;
      f.phase[i] = phaseWrap(f.phase[i] + shear * strength * (0.28 * ease + 0.22 * rimT));
      f.relation[i] = Math.tanh(f.relation[i] + strength * (rimT * 0.10 - bore * 0.18 + shear * 0.035));
      f.memory[i] = Math.tanh(f.memory[i] * (1 - Math.min(0.22, bore * strength * 0.10)) + rimT * strength * 0.045 * Math.sin(angle + this.phaseCursor * TAU));
      f.pressure[i] = clamp(f.pressure[i] + strength * (rimT * 0.24 + ease * 0.035), 0, 2.5);
      f.intensity[i] = clamp(f.intensity[i] + strength * (rimT * 0.16 + ease * 0.03), 0, 2.5);
      f.crystal[i] = clamp(f.crystal[i] * (1 - Math.min(0.28, bore * strength * 0.11)) + rimT * 0.012, 0, 1);
      affected += 1;
      totalPush += push;
      if (push > maxPush) maxPush = push;
    }
    this.continuityDebt = clamp(this.continuityDebt + affected / Math.max(1, this.n) * strength * 0.09, 0, 1);
    this.cancelEvents += affected > this.n * 0.004 ? 1 : 0;
    this.renderDirty = true;
    return { affected, radius: round(radius, 6), strength: round(strength, 4), meanPush: round(totalPush / Math.max(1, affected), 6), maxPush: round(maxPush, 6) };
  }

  rewireSomeEdges() {
    const e = this.edges;
    const count = Math.max(8, Math.floor(this.edgeCount * 0.045));
    for (let q = 0; q < count; q++) {
      const k = (this.edgeRewireCursor++ % this.edgeCount);
      if (e.w[k] > 0.18 && this.rng() > 0.18) continue;
      const a = Math.floor(this.rng() * this.n);
      let best = Math.floor(this.rng() * this.n);
      let bestScore = -Infinity;
      // Candidate search is relation/phase based, not grid-neighbor based.
      for (let t = 0; t < 10; t++) {
        const b = Math.floor(this.rng() * this.n);
        if (b === a) continue;
        const phaseAffinity = 1 - Math.abs(phaseWrap(this.field.phase[a] - this.field.phase[b])) / Math.PI;
        const relationAffinity = 1 - clamp(Math.abs(this.field.relation[a] - this.field.relation[b]));
        const memoryAffinity = 1 - clamp(Math.abs(this.field.memory[a] - this.field.memory[b]));
        const novelty = 0.15 * this.rng();
        const score = phaseAffinity * 0.44 + relationAffinity * 0.32 + memoryAffinity * 0.16 + novelty;
        if (score > bestScore) { bestScore = score; best = b; }
      }
      e.a[k] = a;
      e.b[k] = best === a ? (a + 1) % this.n : best;
      e.w[k] = 0.05 + Math.max(0, bestScore) * 0.42;
      e.lag[k] = phaseWrap(this.field.phase[e.b[k]] - this.field.phase[a]);
    }
  }

  applyGraphReentry() {
    // 0.2 is a genuine-emergence test. The vault is write-only/passive.
    return;
  }

  observeSignature() { return { time: this.time, signature: this.computeStats().signature }; }

  computeStats() {
    const f = this.field;
    let pSin = 0, pCos = 0, rSum = 0, mSum = 0, cSum = 0, iSum = 0, iMax = 0, pressureSum = 0;
    const relValues = [];
    const sampleStep = Math.max(1, Math.floor(this.n / 768));
    for (let i = 0; i < this.n; i++) {
      const p = f.phase[i];
      pSin += Math.sin(p);
      pCos += Math.cos(p);
      rSum += f.relation[i];
      mSum += Math.abs(f.memory[i]);
      cSum += f.crystal[i];
      iSum += f.intensity[i];
      pressureSum += f.pressure[i];
      if (f.intensity[i] > iMax) iMax = f.intensity[i];
      if (i % sampleStep === 0) relValues.push(f.relation[i] * 0.62 + f.memory[i] * 0.25 + f.crystal[i] * 0.13);
    }
    const median = medianOf(relValues);
    const coherence = clamp(Math.hypot(pSin, pCos) / this.n);
    const memoryMean = mSum / this.n;
    const crystalMean = cSum / this.n;
    const intensityMean = iSum / this.n;
    const pressureMean = pressureSum / this.n;
    const vaultScore = this.vault.graphs.length ? this.vault.graphs.reduce((a, g) => a + graphKeepScore(g), 0) / this.vault.graphs.length : 0;
    const score = this.medianScore({ coherence, memoryMean, crystalMean, pressureMean, intensityMean, vaultScore });
    const phaseMean = Math.atan2(pSin, pCos);
    const signature = {
      median,
      coherence,
      memory: clamp(memoryMean),
      crystal: clamp(crystalMean),
      pressure: clamp(pressureMean),
      phaseMean: (phaseMean + Math.PI) / TAU,
      continuityDebt: this.continuityDebt,
      cancellationDebt: this.cancellationDebt
    };
    return {
      coherence,
      relationMean: rSum / this.n,
      memoryMean,
      crystalMean,
      intensityMean,
      intensityMax: iMax,
      pressureMean,
      phaseMean,
      unfold: this.unfold,
      fold: this.fold,
      median,
      score,
      vaultScore,
      signature,
      cancellationDebt: this.cancellationDebt,
      continuityDebt: this.continuityDebt,
      graphs: this.vault.graphs.length,
      memoryPressure: this.vault.memoryPressure,
      lastInsertedGraph: this.vault.lastInsertedId,
      lastReenteredGraph: null,
      compressionCount: this.compressionCount,
      sleepCount: this.compressionCount,
      samples: this.n,
      edges: this.edgeCount
    };
  }

  medianScore(cache = null) {
    const s = cache || this.computeStats();
    // Do not target a magic coherence value. Favor non-collapse, compression, low debt, and usable variation.
    const coherenceAlive = 1 - Math.abs((s.coherence || 0) - 0.42) / 0.85;
    const pressureAlive = 1 - Math.abs((s.pressureMean || 0) - 0.18) / 0.55;
    const memoryUse = clamp((s.memoryMean || 0) * 2.2);
    const crystalUse = clamp((s.crystalMean || 0) * 2.6);
    const intensityUse = clamp((s.intensityMean || 0) * 1.8);
    const debtPenalty = clamp(this.cancellationDebt * 8 + this.continuityDebt * 0.45);
    return clamp(
      0.20 * clamp(coherenceAlive) +
      0.18 * clamp(pressureAlive) +
      0.18 * memoryUse +
      0.18 * crystalUse +
      0.12 * intensityUse +
      0.14 * (s.vaultScore || 0) -
      0.24 * debtPenalty,
      0,
      1
    );
  }

  buildMomentGraph() {
    const stats = this.computeStats();
    const nodes = this.extractNodes(24);
    const edges = this.buildEdges(nodes, 64);
    const graph = {
      version: CHRYSALIS_VERSION,
      id: null,
      time: round(this.time, 3),
      cycle: this.cycle,
      epoch: this.epoch,
      phase: 'compression',
      depth: inferDepthFromNodes(nodes, this.vault.maxDepth),
      nodes,
      edges,
      signature: stats.signature,
      summary: {
        coherence: round(stats.coherence),
        median: round(stats.median),
        memory: round(stats.memoryMean),
        crystal: round(stats.crystalMean),
        pressure: round(stats.pressureMean),
        cancellationDebt: round(this.cancellationDebt),
        continuityDebt: round(this.continuityDebt)
      },
      compressionScore: round(this.estimateCompression(nodes, edges, stats)),
      recurrenceScore: 0.01,
      reentryScore: 0,
      precisionDebt: round(this.cancellationDebt),
      continuityDebt: round(this.continuityDebt),
      foldRule: {
        type: 'passive-relation-compression',
        maxNodes: 24,
        maxEdges: 64
      },
      unfoldRule: {
        type: 'none-in-0.2-passive-vault',
        active: false
      }
    };
    this.lastCompression = graph.compressionScore;
    return graph;
  }

  extractNodes(maxNodes = 24) {
    const f = this.field;
    const candidates = [];
    for (let i = 0; i < this.n; i++) {
      const score = f.intensity[i] * 0.36 + Math.abs(f.memory[i]) * 0.22 + f.crystal[i] * 0.28 + f.pressure[i] * 0.14;
      if (score > 0.045) candidates.push({ i, score });
    }
    candidates.sort((a, b) => b.score - a.score);
    const nodes = [];
    const minD = 0.038;
    for (const cand of candidates) {
      if (nodes.length >= maxNodes) break;
      const i = cand.i;
      let ok = true;
      for (const n of nodes) {
        const dx = wrapDelta(n._x, f.x[i]);
        const dy = wrapDelta(n._y, f.y[i]);
        if (dx * dx + dy * dy < minD * minD) { ok = false; break; }
      }
      if (!ok) continue;
      nodes.push({
        source: i,
        _x: f.x[i],
        _y: f.y[i],
        x: round(f.x[i] * 2 - 1),
        y: round(f.y[i] * 2 - 1),
        w: round(cand.score),
        p: round(f.phase[i]),
        m: round(f.memory[i]),
        c: round(f.crystal[i]),
        pressure: round(f.pressure[i])
      });
    }
    for (const n of nodes) { delete n._x; delete n._y; }
    return nodes;
  }

  buildEdges(nodes, maxEdges = 64) {
    if (!nodes.length) return [];
    const sourceToNode = new Map(nodes.map((n, i) => [n.source, i]));
    const out = [];
    const e = this.edges;
    for (let k = 0; k < this.edgeCount; k++) {
      const ia = sourceToNode.get(e.a[k]);
      const ib = sourceToNode.get(e.b[k]);
      if (ia == null || ib == null || ia === ib) continue;
      const lag = Math.abs(phaseWrap(nodes[ia].p - nodes[ib].p - e.lag[k]));
      out.push({ a: ia, b: ib, w: e.w[k] * (1 - lag / Math.PI), lag });
    }
    if (out.length < Math.min(8, nodes.length * 2)) {
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const affinity = 1 - Math.abs(phaseWrap(nodes[i].p - nodes[j].p)) / Math.PI;
          const pressure = (nodes[i].pressure + nodes[j].pressure) * 0.5;
          out.push({ a: i, b: j, w: affinity * 0.5 + pressure * 0.5, lag: 0 });
        }
      }
    }
    out.sort((a, b) => b.w - a.w);
    const used = new Set();
    const edges = [];
    for (const item of out) {
      const key = item.a < item.b ? `${item.a}:${item.b}` : `${item.b}:${item.a}`;
      if (used.has(key)) continue;
      used.add(key);
      edges.push({ a: item.a, b: item.b, w: round(Math.max(0, item.w)), lag: round(item.lag) });
      if (edges.length >= maxEdges) break;
    }
    return edges;
  }

  estimateCompression(nodes, edges, stats) {
    const structure = clamp(nodes.length / 24 * 0.30 + edges.length / 64 * 0.22);
    const stability = clamp(stats.crystalMean * 2.4 + stats.memoryMean * 1.1);
    const pressure = 1 - clamp(Math.abs(stats.pressureMean - 0.18) / 0.55);
    const debt = clamp(this.cancellationDebt * 7 + this.continuityDebt * 0.35);
    return clamp(structure + stability * 0.32 + pressure * 0.16 + stats.coherence * 0.10 - debt * 0.22);
  }

  ensureRenderBuffers(pixels) {
    if (!this.renderBuffers || this.renderBuffers.pixels !== pixels) {
      this.renderBuffers = {
        pixels,
        rAcc: new Float32Array(pixels),
        gAcc: new Float32Array(pixels),
        bAcc: new Float32Array(pixels),
        aAcc: new Float32Array(pixels)
      };
    }
    const rb = this.renderBuffers;
    rb.rAcc.fill(0);
    rb.gAcc.fill(0);
    rb.bAcc.fill(0);
    rb.aAcc.fill(0);
    return rb;
  }

  renderToImageData(imageData) {
    const data = imageData.data;
    const w = this.w, h = this.h;
    const pixels = w * h;
    const rb = this.ensureRenderBuffers(pixels);
    const rAcc = rb.rAcc, gAcc = rb.gAcc, bAcc = rb.bAcc, aAcc = rb.aAcc;
    this.field.rasterIntensity.fill(0);

    const f = this.field;
    // 0.3b: Quality is reference/detail intent, not a giant paint brush.
    // High quality used to inflate splat radius up to 18 px on the low-res
    // internal canvas, which filled/blurred true aperture deficits. Keep the
    // visualization kernel bounded so dark ruptures remain diagnostic.
    const visualQ = clamp(this.quality, 0.15, 1.0);
    const radiusBase = 0.95 + Math.sqrt(visualQ) * 1.35;
    for (let i = 0; i < this.n; i++) {
      const px = Math.floor(wrap01(f.x[i]) * w);
      const py = Math.floor(wrap01(f.y[i]) * h);
      const glow = clamp(f.intensity[i] * 0.7 + Math.abs(f.memory[i]) * 0.28 + f.crystal[i] * 0.55 + f.pressure[i] * 0.22);
      const rad = Math.max(1, Math.min(7, Math.round(radiusBase + glow * 2.1)));
      const [rr, gg, bb] = phaseColor(f.phase[i], glow, Math.abs(f.memory[i]), f.crystal[i], f.pressure[i]);
      for (let dy = -rad; dy <= rad; dy++) {
        for (let dx = -rad; dx <= rad; dx++) {
          const d2 = dx * dx + dy * dy;
          if (d2 > rad * rad) continue;
          const fall = (1 - Math.sqrt(d2) / (rad + 1e-6));
          const x = (px + dx + w) % w;
          const y = (py + dy + h) % h;
          const k = y * w + x;
          const a = fall * (0.20 + glow * 0.95);
          rAcc[k] += rr * a;
          gAcc[k] += gg * a;
          bAcc[k] += bb * a;
          aAcc[k] += a;
          this.field.rasterIntensity[k] += glow * a;
        }
      }
    }

    for (let k = 0; k < pixels; k++) {
      const a = aAcc[k];
      const off = k * 4;
      if (a > 0) {
        const lift = clamp(a * 0.02);
        data[off] = Math.min(255, Math.round(rAcc[k] / a + 10 * lift));
        data[off + 1] = Math.min(255, Math.round(gAcc[k] / a + 8 * lift));
        data[off + 2] = Math.min(255, Math.round(bAcc[k] / a + 18 * lift));
      } else {
        data[off] = 2;
        data[off + 1] = 4;
        data[off + 2] = 7;
      }
      data[off + 3] = 255;
    }
    return imageData;
  }


  findSourceCandidate(preferredIndex = null) {
    const f = this.field;
    const n = this.n;
    const degree = new Uint16Array(n);
    const e = this.edges;
    for (let k = 0; k < this.edgeCount; k++) {
      degree[e.a[k]] += 1;
      degree[e.b[k]] += 1;
    }
    let bestIndex = preferredIndex != null && preferredIndex >= 0 && preferredIndex < n ? preferredIndex : 0;
    let bestScore = -Infinity;
    const meanDeg = Math.max(1, (this.edgeCount * 2) / n);
    for (let i = 0; i < n; i++) {
      const lowPressure = 1 - clamp(f.pressure[i] * 6.0);
      const nearMedianRelation = 1 - clamp(Math.abs(f.relation[i]) * 2.2);
      const phaseAlign = (Math.cos(f.phase[i] - this.computeStats().phaseMean) + 1) * 0.5;
      const localDegree = clamp(degree[i] / (meanDeg * 2.8));
      const score =
        f.crystal[i] * 0.26 +
        f.intensity[i] * 0.22 +
        Math.abs(f.memory[i]) * 0.16 +
        lowPressure * 0.14 +
        nearMedianRelation * 0.10 +
        phaseAlign * 0.06 +
        localDegree * 0.06;
      if (preferredIndex == null) {
        if (score > bestScore) { bestScore = score; bestIndex = i; }
      } else if (i === preferredIndex) {
        bestScore = score;
        bestIndex = i;
        break;
      }
    }
    return {
      index: bestIndex,
      score: bestScore,
      x: f.x[bestIndex],
      y: f.y[bestIndex],
      phase: f.phase[bestIndex],
      relation: f.relation[bestIndex],
      memory: f.memory[bestIndex],
      crystal: f.crystal[bestIndex],
      pressure: f.pressure[bestIndex],
      intensity: f.intensity[bestIndex],
      degree: degree[bestIndex]
    };
  }

  makeSourceCavityProbe(options = {}) {
    const preferred = Number.isInteger(options.sourceIndex) ? options.sourceIndex : null;
    const depth = clamp(options.depth ?? 0.5, 0, 1);
    const mode = options.mode || 'ridge';
    const source = this.findSourceCandidate(preferred);
    const f = this.field;
    const n = this.n;
    const stats = this.computeStats();
    const candidates = [];
    let minD = Infinity, maxD = 0, dSum = 0;
    for (let i = 0; i < n; i++) {
      const phaseD = Math.abs(phaseWrap(f.phase[i] - source.phase)) / Math.PI;
      const relationD = Math.abs(f.relation[i] - source.relation);
      const memoryD = Math.abs(f.memory[i] - source.memory);
      const crystalD = Math.abs(f.crystal[i] - source.crystal);
      const pressureD = Math.abs(f.pressure[i] - source.pressure);
      const relationDepth = clamp(
        phaseD * 0.34 +
        relationD * 0.24 +
        memoryD * 0.16 +
        crystalD * 0.10 +
        pressureD * 0.16
      );
      minD = Math.min(minD, relationDepth);
      maxD = Math.max(maxD, relationDepth);
      dSum += relationDepth;
      const inward = -Math.log10(relationDepth + 1e-9);
      const brightness = clamp(f.crystal[i] * 0.28 + f.intensity[i] * 0.34 + Math.abs(f.memory[i]) * 0.20 + (1 - f.pressure[i]) * 0.18);
      const phaseOffset = phaseWrap(f.phase[i] - source.phase);
      const ridge = clamp(inward / 7.5);
      // Depth narrows the chart into the source. This is view-only.
      const aperture = 0.92 - depth * 0.64;
      if (relationDepth <= aperture || brightness > 0.62) {
        candidates.push({
          i,
          relationDepth,
          inward,
          ridge,
          phaseOffset,
          relationOffset: f.relation[i] - source.relation,
          memoryOffset: f.memory[i] - source.memory,
          crystal: f.crystal[i],
          pressure: f.pressure[i],
          intensity: f.intensity[i],
          brightness,
          x: f.x[i],
          y: f.y[i]
        });
      }
    }
    candidates.sort((a, b) => (b.ridge + b.brightness) - (a.ridge + a.brightness));
    const kept = candidates.slice(0, Math.min(900, candidates.length));
    const sourceCoherence = clamp(
      stats.coherence * 0.44 +
      source.crystal * 0.24 +
      (1 - source.pressure) * 0.18 +
      (1 - this.continuityDebt) * 0.08 +
      (1 - Math.min(1, this.cancellationDebt * 5000)) * 0.06
    );
    return {
      version: CHRYSALIS_VERSION,
      mode,
      depth,
      source,
      stats: {
        sourceCoherence,
        coherence: stats.coherence,
        crystalMean: stats.crystalMean,
        pressureMean: stats.pressureMean,
        cancellationDebt: this.cancellationDebt,
        continuityDebt: this.continuityDebt,
        minRelationDepth: minD,
        maxRelationDepth: maxD,
        meanRelationDepth: dSum / n,
        samples: kept.length,
        totalSamples: n,
        passiveGraphs: this.vault.graphs.length,
        lastInsertedGraph: this.vault.lastInsertedId
      },
      points: kept.map(p => ({
        d: round(p.relationDepth, 6),
        inward: round(p.inward, 5),
        ridge: round(p.ridge, 5),
        phase: round(p.phaseOffset, 5),
        rel: round(p.relationOffset, 5),
        mem: round(p.memoryOffset, 5),
        crystal: round(p.crystal, 5),
        pressure: round(p.pressure, 5),
        intensity: round(p.intensity, 5),
        brightness: round(p.brightness, 5),
        x: round(p.x, 6),
        y: round(p.y, 6)
      }))
    };
  }

  exportSave() {
    const stats = this.computeStats();
    return {
      type: 'chrysalis-vault.save',
      version: CHRYSALIS_VERSION,
      created: new Date().toISOString(),
      seed: this.seed,
      epoch: this.epoch,
      cycle: this.cycle,
      time: this.time,
      phaseCursor: this.phaseCursor,
      phase: this.phase,
      unfold: this.unfold,
      fold: this.fold,
      quality: this.quality,
      timeScale: this.timeScale,
      width: this.w,
      height: this.h,
      samples: this.n,
      edgeCount: this.edgeCount,
      stats,
      debts: {
        cancellationDebt: this.cancellationDebt,
        continuityDebt: this.continuityDebt,
        cancelEvents: this.cancelEvents
      },
      field: {
        x: toPlainArray(this.field.x, 6),
        y: toPlainArray(this.field.y, 6),
        phase: toPlainArray(this.field.phase, 5),
        relation: toPlainArray(this.field.relation, 5),
        memory: toPlainArray(this.field.memory, 5),
        crystal: toPlainArray(this.field.crystal, 5),
        intensity: toPlainArray(this.field.intensity, 5),
        pressure: toPlainArray(this.field.pressure, 5)
      },
      edges: {
        a: Array.from(this.edges.a),
        b: Array.from(this.edges.b),
        w: toPlainArray(this.edges.w, 5),
        lag: toPlainArray(this.edges.lag, 5)
      },
      vault: this.vault.serialize()
    };
  }

  loadSave(save) {
    if (!save || !save.field || !save.samples) throw new Error('Invalid Chrysalis Vault 0.2 save');
    this.seed = save.seed || this.seed;
    this.rng = xorshift32(hashString(`${this.seed}:${save.cycle || 0}:0.2`));
    this.epoch = save.epoch || 0;
    this.cycle = save.cycle || 0;
    this.time = save.time || 0;
    this.phaseCursor = save.phaseCursor || 0;
    this.phase = save.phase || 'unfold';
    this.unfold = save.unfold || 0;
    this.fold = save.fold || 0;
    this.quality = save.quality || this.quality;
    this.w = save.width || this.w;
    this.h = save.height || this.h;
    this.n = save.samples;
    this.edgeCount = save.edgeCount || Math.round(this.n * 3.4);
    this.field = {
      x: fromArray(save.field.x, this.n),
      y: fromArray(save.field.y, this.n),
      vx: makeArray(this.n),
      vy: makeArray(this.n),
      phase: fromArray(save.field.phase, this.n),
      relation: fromArray(save.field.relation, this.n),
      memory: fromArray(save.field.memory, this.n),
      crystal: fromArray(save.field.crystal, this.n),
      intensity: fromArray(save.field.intensity, this.n),
      pressure: fromArray(save.field.pressure, this.n),
      phaseDelta: makeArray(this.n),
      relationDelta: makeArray(this.n),
      pressureScratch: makeArray(this.n),
      rasterIntensity: makeArray(this.w * this.h)
    };
    this.edges = {
      a: new Uint32Array((save.edges?.a || []).slice(0, this.edgeCount)),
      b: new Uint32Array((save.edges?.b || []).slice(0, this.edgeCount)),
      w: fromArray(save.edges?.w, this.edgeCount, 0.1),
      lag: fromArray(save.edges?.lag, this.edgeCount)
    };
    if (!save.edges?.a?.length) this.initializeEdges();
    this.vault = GraphVault.from(save.vault || {});
    this.cancellationDebt = save.debts?.cancellationDebt || 0;
    this.continuityDebt = save.debts?.continuityDebt || 0;
    this.cancelEvents = save.debts?.cancelEvents || 0;
    this.compressionCount = save.stats?.compressionCount || save.stats?.sleepCount || 0;
    this.renderDirty = true;
  }
}

function inferDepthFromNodes(nodes, maxDepth) {
  if (!nodes?.length) return 0;
  const mean = nodes.reduce((a, n) => a + Math.abs(n.m || 0) + Math.abs(n.c || 0) + Math.abs(n.pressure || 0), 0) / nodes.length;
  return Math.min(maxDepth, Math.floor(mean * maxDepth));
}
