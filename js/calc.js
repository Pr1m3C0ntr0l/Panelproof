// PanelProof calculation and screening logic.
// Pure functions only — no DOM, no storage — so they can be unit-tested in Node.

export const REF_IRRADIANCE = 1000; // W/m², reference used for the estimate
export const REF_TEMP = 25; // °C, reference used for the estimate

// App quality-screening defaults. These are app settings, NOT a formal standard.
export const DEFAULT_SETTINGS = {
  stabilityThreshold: 0.05, // 5 % variation between repeat readings
  lowIrradiance: 400, // below this: "Limited confidence"
  minIrradiance: 200, // below this: estimate unavailable
  nearLimitRatio: 0.9, // within 10 % of a tester limit: caution
  bands: { strong: 90, reduced: 80 }, // buyer guidance bands (%)
};

export const num = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : parseFloat(String(v).replace(',', '.').replace('−', '-'));
  return Number.isFinite(n) ? n : null;
};

// Convert a datasheet value in %/°C (e.g. -0.35) to the stored signed decimal (-0.0035).
export const gammaFromPercent = (pct) => {
  const n = num(pct);
  return n === null ? null : +(n / 100).toPrecision(6);
};

// First-order estimate. Returns null if any input is missing.
export function estimateRefPower(pmax, irradiance, tempC, gammaP) {
  const P = num(pmax), G = num(irradiance), T = num(tempC), g = num(gammaP);
  if (P === null || G === null || T === null || g === null) return null;
  if (G <= 0) return null;
  const tempFactor = 1 + g * (T - REF_TEMP);
  if (tempFactor <= 0) return null;
  return (P * (REF_IRRADIANCE / G)) / tempFactor;
}

export const percentOfRated = (est, rated) => {
  const e = num(est), r = num(rated);
  if (e === null || r === null || r <= 0) return null;
  return (e / r) * 100;
};

export function moduleEfficiency(est, widthMm, heightMm) {
  const e = num(est), w = num(widthMm), h = num(heightMm);
  if (e === null || w === null || h === null || w <= 0 || h <= 0) return null;
  const area = (w / 1000) * (h / 1000);
  return (e / (REF_IRRADIANCE * area)) * 100;
}

// Spread between repeat readings as a fraction of their mean: (max - min) / mean.
export function variation(values) {
  const v = values.map(num).filter((x) => x !== null);
  if (v.length < 2) return null;
  const mean = v.reduce((a, b) => a + b, 0) / v.length;
  if (mean === 0) return null;
  return (Math.max(...v) - Math.min(...v)) / Math.abs(mean);
}

// ---- Tester limit checks -------------------------------------------------
// Returns { state: 'ok'|'caution'|'block'|'unknown', items: [...] }
export function checkTesterLimits(panel, equip, settings = DEFAULT_SETTINGS) {
  const items = [];
  const near = settings.nearLimitRatio ?? DEFAULT_SETTINGS.nearLimitRatio;
  if (!equip) {
    return { state: 'unknown', items: [{ key: 'equip', level: 'unknown', text: 'No equipment profile selected. Choose your tester on the Equipment screen.' }] };
  }
  const pairs = [
    ['voc', 'Rated Voc', 'V', equip.maxV, 'maximum voltage'],
    ['isc', 'Rated Isc', 'A', equip.maxA, 'maximum current'],
    ['pmax', 'Rated Pmax', 'W', equip.maxW, 'power limit'],
  ];
  for (const [key, label, unit, limitRaw, limitName] of pairs) {
    const val = panel?.unknown?.[key] ? null : num(panel?.[key]);
    const limit = num(limitRaw);
    if (limit === null) {
      items.push({ key, level: 'unknown', text: `Tester ${limitName} not entered — check the tester manual.` });
    } else if (val === null) {
      items.push({ key, level: 'unknown', text: `${label} unknown — cannot confirm it is within the tester's ${limitName} (${limit} ${unit}). Read the panel label first.` });
    } else if (val > limit) {
      items.push({ key, level: 'block', text: `${label} ${val} ${unit} is over the tester's ${limitName} of ${limit} ${unit}.` });
    } else if (val >= limit * near) {
      items.push({ key, level: 'caution', text: `${label} ${val} ${unit} is close to the tester's ${limitName} of ${limit} ${unit}.` + (key === 'voc' ? ' Voc rises in cold conditions — check the manual and the cold-condition voltage.' : ' Check the tester manual before connecting.') });
    } else {
      items.push({ key, level: 'ok', text: `${label} ${val} ${unit} is within the tester's ${limitName} of ${limit} ${unit}.` });
    }
  }
  const minV = num(equip.minV);
  const voc = panel?.unknown?.voc ? null : num(panel?.voc);
  if (minV !== null && voc !== null && voc < minV) {
    items.push({ key: 'minV', level: 'caution', text: `Rated Voc ${voc} V is below the tester's published lower range of ${minV} V. The tester may not read this panel.` });
  }
  const levels = items.map((i) => i.level);
  const state = levels.includes('block') ? 'block' : levels.includes('unknown') ? 'unknown' : levels.includes('caution') ? 'caution' : 'ok';
  return { state, items };
}

// ---- Visual inspection ---------------------------------------------------
export const INSPECTION_ITEMS = [
  { key: 'glass', label: 'Front glass', hint: 'Cracks, chips, impact damage', critical: true },
  { key: 'cells', label: 'Cell appearance', hint: 'Dark areas, obvious damage, irregular discoloration', critical: true },
  { key: 'encapsulant', label: 'Encapsulant', hint: 'Bubbles, separation, delamination', critical: true },
  { key: 'back', label: 'Back surface', hint: 'Tears, cracks, bubbling, burn marks, exposed material', critical: true },
  { key: 'frame', label: 'Frame', hint: 'Bent, loose, separated, corroded, damaged clamping areas', critical: true },
  { key: 'jbox', label: 'Junction box', hint: 'Loose, cracked, burnt, open or damaged', critical: true },
  { key: 'leads', label: 'Leads and connectors', hint: 'Cuts, melting, corrosion, looseness, mismatched parts', critical: true },
  { key: 'water', label: 'Water ingress', hint: 'Moisture, staining or corrosion inside the laminate or box', critical: true },
  { key: 'soiling', label: 'Heavy soiling or residue', hint: 'Dirt, bird droppings, residue on the glass', critical: false },
  { key: 'heat', label: 'Heat damage', hint: 'Browning, scorching, hot-spot marks', critical: true },
];

export function visualStatus(inspection = {}) {
  const vals = INSPECTION_ITEMS.map((i) => ({ ...i, v: inspection[i.key]?.value || 'nc' }));
  const criticalRejects = vals.filter((i) => i.v === 'reject' && i.critical);
  const rejects = vals.filter((i) => i.v === 'reject');
  const concerns = vals.filter((i) => i.v === 'concern');
  const unchecked = vals.filter((i) => i.v === 'nc');
  let code, label;
  if (criticalRejects.length) { code = 'reject'; label = 'Reject found'; }
  else if (rejects.length) { code = 'concern'; label = 'Reject (non-critical)'; }
  else if (concerns.length) { code = 'concern'; label = 'Concerns noted'; }
  else if (unchecked.length === vals.length) { code = 'none'; label = 'Not inspected'; }
  else if (unchecked.length) { code = 'partial'; label = 'Incomplete'; }
  else { code = 'clear'; label = 'No visible defects found'; }
  return { code, label, criticalRejects, rejects, concerns, unchecked };
}

// ---- Measurement analysis ------------------------------------------------
export function analyse(record, settings = DEFAULT_SETTINGS) {
  const s = { ...DEFAULT_SETTINGS, ...settings, bands: { ...DEFAULT_SETTINGS.bands, ...(settings?.bands || {}) } };
  const panel = record.panel || {};
  const m = record.measurement || {};
  const rated = panel.unknown?.pmax ? null : num(panel.pmax);
  const gamma = panel.unknown?.gammaP ? null : num(panel.gammaP);
  const readings = (m.readings || []).map((r, i) => ({
    n: i + 1,
    irr: num(r.irr), temp: num(r.temp), pmax: num(r.pmax),
  })).filter((r) => r.irr !== null || r.temp !== null || r.pmax !== null);

  readings.forEach((r) => {
    r.est = estimateRefPower(r.pmax, r.irr, r.temp, gamma);
    r.pct = percentOfRated(r.est, rated);
  });

  const limits = checkTesterLimits(panel, record.equipment, s);
  const reasons = []; // why confidence is limited
  const missing = [];
  if (rated === null) missing.push('rated Pmax');
  if (gamma === null) missing.push('power temperature coefficient (gamma-P)');
  const first = readings[0];
  if (!first || first.pmax === null) missing.push('measured Pmax');
  if (!first || first.irr === null) missing.push('irradiance');
  if (!first || first.temp === null) missing.push('panel rear temperature');

  const complete = readings.filter((r) => r.est !== null);
  const pVar = variation(readings.map((r) => r.pmax));
  const gVar = variation(readings.map((r) => r.irr));
  const eVar = variation(complete.map((r) => r.est));
  const thr = s.stabilityThreshold;
  const unstable = [pVar, gVar, eVar].some((v) => v !== null && v > thr);

  let level = 'good';
  let unavailable = false;
  const fmtPct = (v) => (v * 100).toFixed(1) + '%';

  if (limits.state === 'block') { unavailable = true; reasons.push('Panel ratings exceed the selected tester limits — calculation blocked.'); }
  else if (limits.state === 'unknown') { unavailable = true; reasons.push('Panel ratings could not be checked against the tester limits.'); }
  if (missing.length) { unavailable = true; reasons.push('Missing: ' + missing.join(', ') + '.'); }

  const meanIrr = avg(readings.map((r) => r.irr));
  if (meanIrr !== null) {
    if (meanIrr < s.minIrradiance) { unavailable = true; reasons.push(`Irradiance ${Math.round(meanIrr)} W/m² is very low (below the app's ${s.minIrradiance} W/m² screening level).`); }
    else if (meanIrr < s.lowIrradiance) { level = 'limited'; reasons.push(`Irradiance ${Math.round(meanIrr)} W/m² is low (below the app's ${s.lowIrradiance} W/m² screening level). Scaling up from low light magnifies errors.`); }
  }
  if (m.sky === 'variable') { level = 'limited'; reasons.push('Variable cloud — irradiance can change between the meter and tester readings.'); }
  if (m.sky === 'overcast') { level = 'limited'; reasons.push('Overcast — diffuse light; the simple correction is less reliable.'); }
  if (m.sky === 'other') { level = 'limited'; reasons.push('Sky recorded as "other" — check notes.'); }
  if (!m.sky) { level = 'limited'; reasons.push('Sky conditions not recorded.'); }
  if (m.confirm && m.confirm.unshaded === false) { level = 'limited'; reasons.push('Panel not confirmed clean and unshaded.'); }
  if (m.confirm && m.confirm.coplanar === false) { level = 'limited'; reasons.push('Irradiance sensor not confirmed parallel to the panel face.'); }
  if (m.confirm && m.confirm.rearProbe === false) { level = 'limited'; reasons.push('Temperature probe not confirmed on the rear surface.'); }
  if (complete.length < 2 && !unavailable) { level = 'limited'; reasons.push('Only one complete reading — no repeat to confirm stability.'); }
  if (unstable) {
    unavailable = true;
    const parts = [];
    if (pVar !== null && pVar > thr) parts.push('Pmax ' + fmtPct(pVar));
    if (gVar !== null && gVar > thr) parts.push('irradiance ' + fmtPct(gVar));
    if (eVar !== null && eVar > thr) parts.push('estimate ' + fmtPct(eVar));
    reasons.push(`Repeat readings vary more than the ${fmtPct(thr)} app threshold (${parts.join(', ')}). Raw readings are kept below.`);
  }

  const estimate = complete.length ? avg(complete.map((r) => r.est)) : null;
  const pct = percentOfRated(estimate, rated);
  if (pct !== null && pct > 110) { level = 'limited'; reasons.push('Estimate is more than 110% of rated power — check the entered values and units.'); }
  const vmp = num(m.vmp);
  if (record.equipment && num(record.equipment.minV) !== null && vmp !== null && vmp < num(record.equipment.minV)) {
    level = 'limited'; reasons.push(`Measured Vmp ${vmp} V is below the tester's published ${record.equipment.minV} V lower range.`);
  }

  const confidence = unavailable ? 'unavailable' : level;
  const eff = !unavailable && !panel.unknown?.dims ? moduleEfficiency(estimate, panel.widthMm, panel.heightMm) : null;
  return {
    rated, gamma, readings, complete, limits,
    livePmax: first ? first.pmax : null,
    irr: meanIrr, temp: avg(readings.map((r) => r.temp)),
    estimate: unavailable ? null : estimate,
    rawEstimate: estimate,
    pct: unavailable ? null : pct,
    rawPct: pct,
    efficiency: eff,
    confidence, reasons, variations: { pVar, gVar, eVar }, threshold: thr,
    guidance: guidanceFor(unavailable ? null : pct, s.bands),
  };
}

export function guidanceFor(pct, bands = DEFAULT_SETTINGS.bands) {
  if (pct === null || pct === undefined) return null;
  if (pct >= bands.strong) return { code: 'strong', label: 'Strong output estimate' };
  if (pct >= bands.reduced) return { code: 'reduced', label: 'Reduced output — price carefully' };
  return { code: 'low', label: 'Low output — only consider at a steep discount' };
}

export const CONFIDENCE_LABEL = {
  good: 'Good conditions',
  limited: 'Limited confidence',
  unavailable: 'Estimate unavailable',
};

export const SAFETY_LABEL = {
  not_tested: 'Not tested',
  insulation: 'PV insulation test recorded',
  professional: 'Professional/lab safety test recorded',
};

export function costPerWatt(price, a) {
  const p = num(price);
  if (p === null) return null;
  if (a.estimate) return { value: p / a.estimate, basis: 'estimated reference-condition watts' };
  if (a.livePmax) return { value: p / a.livePmax, basis: 'live measured watts' };
  return null;
}

function avg(arr) {
  const v = arr.filter((x) => x !== null && x !== undefined);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}
