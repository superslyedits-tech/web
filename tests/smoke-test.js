import { ChrysalisEngine, CHRYSALIS_VERSION } from '../src/chrysalis-core.js';

const engine = new ChrysalisEngine({ quality: 0.15, timeScale: 1, seed: 'smoke-test' });
for (let i = 0; i < 420; i++) engine.step(1);
const stats = engine.computeStats();
const save = engine.exportSave();

if (engine.version !== CHRYSALIS_VERSION) throw new Error('version mismatch');
if (!Number.isFinite(stats.score)) throw new Error('score not finite');
if (!Number.isFinite(stats.cancellationDebt)) throw new Error('cancellation debt not finite');
if (engine.vault.graphs.length < 1) throw new Error('vault did not capture graphs');
if (!save.field?.phase?.length) throw new Error('save missing field');

const rupture = engine.applyReferenceRupture({ x: 0.5, y: 0.5, radius: 0.12, strength: 0.6 });
if (!Number.isFinite(rupture.affected) || rupture.affected <= 0) throw new Error('rupture did not affect samples');
const statsAfterRupture = engine.computeStats();
if (!Number.isFinite(statsAfterRupture.score)) throw new Error('rupture score not finite');

const loaded = new ChrysalisEngine({ quality: 0.2, seed: 'other' });
loaded.loadSave(save);
if (loaded.cycle !== engine.cycle) throw new Error('load cycle mismatch');
if (loaded.vault.graphs.length !== engine.vault.graphs.length) throw new Error('load vault mismatch');

console.log('Chrysalis Vault smoke test passed');
console.log('version:', CHRYSALIS_VERSION);
console.log('graphs:', engine.vault.graphs.length, 'score:', stats.score.toFixed(4));
