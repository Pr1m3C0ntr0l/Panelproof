// Run: node tests/calc.test.mjs
import assert from 'node:assert/strict';
import { estimateRefPower, percentOfRated, gammaFromPercent, checkTesterLimits, analyse, moduleEfficiency, visualStatus } from '../js/calc.js';

let passed = 0;
const t = (name, fn) => { fn(); passed++; console.log('ok -', name); };

t('spec sanity example: 300 W rated, 220 W @ 800 W/m², 45 °C, -0.004/°C', () => {
  const est = estimateRefPower(220, 800, 45, -0.004);
  assert.ok(Math.abs(est - 298.913) < 0.01, `est=${est}`);
  const pct = percentOfRated(est, 300);
  assert.ok(Math.abs(pct - 99.64) < 0.01, `pct=${pct}`);
});

t('gamma-P conversion: -0.35 %/°C -> -0.0035', () => {
  assert.equal(gammaFromPercent(-0.35), -0.0035);
});

t('no temperature correction at 25 °C', () => {
  assert.equal(estimateRefPower(250, 1000, 25, -0.004), 250);
});

t('missing gamma-P returns null (never guessed)', () => {
  assert.equal(estimateRefPower(220, 800, 45, null), null);
});

const q0967 = { maxV: 60, maxA: 35, maxW: 800, minV: 12 };

t('limits: block when Voc over tester max', () => {
  const r = checkTesterLimits({ voc: 75, isc: 9, pmax: 400 }, q0967);
  assert.equal(r.state, 'block');
});

t('limits: caution when Voc within 10 % of max', () => {
  const r = checkTesterLimits({ voc: 55, isc: 9, pmax: 400 }, q0967);
  assert.equal(r.state, 'caution');
});

t('limits: unknown Voc cannot be cleared', () => {
  const r = checkTesterLimits({ voc: '', isc: 9, pmax: 400, unknown: { voc: true } }, q0967);
  assert.equal(r.state, 'unknown');
});

t('limits: ok for typical 300 W 60-cell panel', () => {
  const r = checkTesterLimits({ voc: 39.8, isc: 9.7, pmax: 300 }, q0967);
  assert.equal(r.state, 'ok');
});

t('analyse: stable repeats -> good conditions', () => {
  const rec = {
    equipment: q0967,
    panel: { pmax: 300, voc: 39.8, isc: 9.7, gammaP: -0.004 },
    measurement: { sky: 'clear', confirm: { unshaded: true, coplanar: true, rearProbe: true },
      readings: [{ irr: 800, temp: 45, pmax: 220 }, { irr: 805, temp: 45, pmax: 221 }] },
  };
  const a = analyse(rec);
  assert.equal(a.confidence, 'good');
  assert.ok(a.estimate > 297 && a.estimate < 300);
  assert.equal(a.guidance.code, 'strong');
});

t('analyse: unstable repeats -> estimate unavailable, raw kept', () => {
  const rec = {
    equipment: q0967,
    panel: { pmax: 300, voc: 39.8, isc: 9.7, gammaP: -0.004 },
    measurement: { sky: 'clear', readings: [{ irr: 800, temp: 45, pmax: 220 }, { irr: 700, temp: 44, pmax: 180 }] },
  };
  const a = analyse(rec);
  assert.equal(a.confidence, 'unavailable');
  assert.equal(a.estimate, null);
  assert.equal(a.readings.length, 2);
  assert.ok(a.rawEstimate !== null);
});

t('analyse: blocked tester limits -> unavailable', () => {
  const rec = { equipment: q0967, panel: { pmax: 450, voc: 49, isc: 11.5, gammaP: -0.0035 },
    measurement: { sky: 'clear', readings: [{ irr: 900, temp: 40, pmax: 380 }] } };
  // 450 W within 800 W; 49 V ok... make it block:
  rec.panel.voc = 65;
  assert.equal(analyse(rec).confidence, 'unavailable');
});

t('module efficiency: 300 W on 1650 x 992 mm ≈ 18.3 %', () => {
  const e = moduleEfficiency(300, 992, 1650);
  assert.ok(Math.abs(e - 18.33) < 0.05, `eff=${e}`);
});

t('visual: any critical reject -> reject', () => {
  assert.equal(visualStatus({ glass: { value: 'reject' } }).code, 'reject');
  assert.equal(visualStatus({ soiling: { value: 'reject' } }).code, 'concern');
});

console.log(`\n${passed} tests passed`);
