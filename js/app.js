// PanelProof — app shell, router and screens.
import { db, requestPersistence } from './db.js';
import {
  analyse, checkTesterLimits, visualStatus, INSPECTION_ITEMS, DEFAULT_SETTINGS, CONFIDENCE_LABEL,
  SAFETY_LABEL, gammaFromPercent, num, costPerWatt, REF_TEMP,
} from './calc.js';
import { esc, fmt, field, check, seg, toast, figure, getPath, setPath, photoStrip, hydratePhotos, storePhoto, forgetPhotoURL, photoURL } from './ui.js';
import { PRESETS, LINKS, blankProfile } from './equipment.js';
import { stickerData, qrSummary, qrMatrix, qrSVG, stickerHTML, stickerPDF } from './sticker.js';
import { exportJSON, importJSON, exportCSV } from './io.js';

const app = document.getElementById('app');
const state = { settings: {}, profiles: [], rec: null, profile: null, saveTimer: null, saveState: 'idle', lastSaved: null, route: [] };

const STEPS = [
  ['new', 'New Panel'], ['identify', 'Identify'], ['inspect', 'Inspect'],
  ['measure', 'Measure'], ['result', 'Review Result'], ['sticker', 'Print Sticker'],
];

const FIG = {
  A: ['img/fig-a-setup.svg', 'Side view: one unshaded panel tilted to the sun, the irradiance sensor beside it on the same tilt and parallel to the panel face, and a PV tester connected to that single panel.', '<b>Figure A — Test arrangement.</b> One clean, unshaded panel. Irradiance sensor on the same tilt as the panel face. Tester connected to this panel only.'],
  B: ['img/fig-b-temperature.svg', 'Rear of a panel with the temperature probe taped flat against the backsheet near the centre, away from the junction box and frame.', '<b>Figure B — Panel temperature.</b> Probe flat on the rear surface near the centre, held with tape, away from the junction box and frame. Not air temperature.'],
  C: ['img/fig-c-inspection.svg', 'Front and rear of a panel with eight typical reject defects numbered: cracked glass, delamination bubbles, burnt cell, bent frame, burnt junction box, cracked backsheet, cut cable insulation and melted connector.', '<b>Figure C — What to inspect.</b> Typical reject damage on the front glass, cells, encapsulant, frame, backsheet, junction box, cables and connectors.'],
  D: ['img/fig-d-safe-unsafe.svg', 'Correct: one panel connected to the tester. Wrong: three panels in series to the tester, where voltages add up. Q0967 published limits 12 to 60 V, 0 to 35 A, 5 to 800 W.', '<b>Figure D — One panel only.</b> Panels in series add their voltages and can exceed the tester. Never exceed the tester\'s voltage, current or power limits; follow its manual.'],
  E: ['img/fig-e-sequence.svg', 'Five steps: irradiance, panel temperature, live Pmax, repeat, review.', '<b>Figure E — Reading sequence.</b> Irradiance → panel temperature → live Pmax → repeat → review.'],
};
const fig = (k) => figure(...FIG[k]);

// ---------- settings ----------
const SETTINGS_DEFAULT = { stabilityPct: 5, lowIrradiance: DEFAULT_SETTINGS.lowIrradiance, minIrradiance: DEFAULT_SETTINGS.minIrradiance, bandStrong: 90, bandReduced: 80, nearLimitPct: 10, theme: 'dark', activeProfileId: null };
const calcSettings = () => {
  const s = state.settings;
  return {
    stabilityThreshold: (num(s.stabilityPct) ?? 5) / 100,
    lowIrradiance: num(s.lowIrradiance) ?? DEFAULT_SETTINGS.lowIrradiance,
    minIrradiance: num(s.minIrradiance) ?? DEFAULT_SETTINGS.minIrradiance,
    nearLimitRatio: 1 - (num(s.nearLimitPct) ?? 10) / 100,
    bands: { strong: num(s.bandStrong) ?? 90, reduced: num(s.bandReduced) ?? 80 },
  };
};

// ---------- boot ----------
async function init() {
  state.settings = { ...SETTINGS_DEFAULT, ...(await db.kvGet('settings', {})) };
  state.profiles = await db.kvGet('profiles', null);
  if (!state.profiles) { state.profiles = structuredClone(PRESETS); await db.kvSet('profiles', state.profiles); }
  applyTheme();
  requestPersistence();
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
  window.addEventListener('online', paintStatus);
  window.addEventListener('offline', paintStatus);
  window.addEventListener('hashchange', route);
  bindEvents();
  route();
}

function applyTheme() {
  document.documentElement.dataset.theme = state.settings.theme === 'sun' ? 'sun' : 'dark';
  const b = document.getElementById('theme-btn');
  if (b) { b.textContent = state.settings.theme === 'sun' ? 'Dark' : 'Sun'; b.setAttribute('aria-label', state.settings.theme === 'sun' ? 'Switch to dark mode' : 'Switch to high-glare sunlight mode'); }
}

function paintStatus() {
  const net = document.getElementById('net-pill');
  const on = navigator.onLine;
  net.className = 'pill ' + (on ? 'ok' : 'warn');
  net.innerHTML = `<span class="dot"></span>${on ? 'Online' : 'Offline'}`;
  net.title = on ? 'Online. Records are still stored only on this device.' : 'Offline. Everything still works and saves on this device.';
  const sv = document.getElementById('save-pill');
  if (!state.rec || !state.route[0] || state.route[0] !== 'r') { sv.hidden = true; return; }
  sv.hidden = false;
  const t = state.lastSaved ? new Date(state.lastSaved).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '';
  const map = { saving: ['warn', 'Saving…'], saved: ['ok', 'Saved ' + t], error: ['bad', 'Not saved'], idle: ['ok', 'Saved'] };
  const [cls, txt] = map[state.saveState] || map.idle;
  sv.className = 'pill ' + cls;
  sv.innerHTML = `<span class="dot"></span>${txt}`;
}

// ---------- persistence ----------
function scheduleSave(ctx) {
  if (ctx === 'rec' && state.rec) {
    state.rec.updatedAt = new Date().toISOString();
    state.saveState = 'saving'; paintStatus();
    clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(saveNow, 350);
  } else if (ctx === 'profile') {
    clearTimeout(state.profTimer);
    state.profTimer = setTimeout(async () => { await db.kvSet('profiles', state.profiles); }, 300);
  } else if (ctx === 'settings') {
    clearTimeout(state.setTimer);
    state.setTimer = setTimeout(async () => { await db.kvSet('settings', state.settings); }, 300);
  }
}
async function saveNow() {
  if (!state.rec) return;
  try {
    await db.put('records', structuredClone(state.rec));
    state.saveState = 'saved'; state.lastSaved = Date.now();
  } catch (e) {
    console.error(e); state.saveState = 'error';
    toast('Could not save — storage may be full. Export a backup.');
  }
  paintStatus();
}

async function nextId() {
  const y = new Date().getFullYear();
  const key = 'counter-' + y;
  const n = (await db.kvGet(key, 0)) + 1;
  await db.kvSet(key, n);
  return `PP-${y}-${String(n).padStart(4, '0')}`;
}

const localNow = () => {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
};

async function newRecord(from) {
  const id = await nextId();
  const prof = state.profiles.find((p) => p.id === state.settings.activeProfileId) || null;
  const rec = {
    id, status: 'draft', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    lot: '', price: '',
    equipmentId: prof?.id || null, equipment: prof ? structuredClone(prof) : null,
    panel: { unknown: {} }, photos: [], inspection: {},
    measurement: { datetime: localNow(), sky: '', readings: [{}, {}, {}], confirm: {} },
    safety: { status: 'not_tested' }, seller: {}, sticker: { size: '100', includeSeller: false }, report: { includeSeller: false },
  };
  if (from) {
    const keep = ['manufacturer', 'model', 'pmax', 'voc', 'vmp', 'isc', 'imp', 'gammaPct', 'gammaP', 'datasheetUrl', 'widthMm', 'heightMm', 'mfgDate', 'sellerClaim'];
    keep.forEach((k) => { if (from.panel?.[k] !== undefined) rec.panel[k] = from.panel[k]; });
    rec.panel.unknown = { ...(from.panel?.unknown || {}) };
    delete rec.panel.unknown.serial;
    rec.lot = from.lot || ''; rec.price = from.price || '';
    rec.equipmentId = from.equipmentId; rec.equipment = structuredClone(from.equipment);
    rec.seller = structuredClone(from.seller || {});
    rec.duplicatedFrom = from.id;
  }
  await db.put('records', rec);
  return rec;
}

// ---------- routing ----------
async function route() {
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  state.route = parts;
  window.scrollTo(0, 0);
  if (parts[0] === 'r' && parts[1]) {
    if (!state.rec || state.rec.id !== parts[1]) {
      if (state.rec && state.saveState === 'saving') { clearTimeout(state.saveTimer); await saveNow(); }
      state.rec = await db.get('records', decodeURIComponent(parts[1]));
      state.lastSaved = state.rec ? Date.parse(state.rec.updatedAt) : null;
      state.saveState = 'idle';
    }
    if (!state.rec) { app.innerHTML = notFound(); paintStatus(); return; }
    state.rec.photos ||= []; state.rec.inspection ||= {}; state.rec.measurement ||= { readings: [{}, {}, {}] };
    state.rec.measurement.readings ||= [{}, {}, {}]; state.rec.measurement.confirm ||= {};
    state.rec.panel ||= { unknown: {} }; state.rec.panel.unknown ||= {}; state.rec.safety ||= { status: 'not_tested' };
    state.rec.sticker ||= { size: '100' }; state.rec.report ||= {}; state.rec.seller ||= {};
  }
  render();
}

function render() {
  const [a, b, c] = state.route;
  let html = '';
  if (!a) html = homeView();
  else if (a === 'equipment' && b) html = profileView(b);
  else if (a === 'equipment') html = equipmentView();
  else if (a === 'guide') html = guideView();
  else if (a === 'saved') { savedView(); return; }
  else if (a === 'compare') { compareView(); return; }
  else if (a === 'data') html = dataView();
  else if (a === 'r') {
    const step = c || 'new';
    const views = { new: newView, identify: identifyView, inspect: inspectView, measure: measureView, result: resultView, sticker: stickerView, report: reportView };
    html = (views[step] || newView)();
  } else html = notFound();
  app.innerHTML = html;
  paintStatus();
  hydratePhotos(app);
  afterRender();
}

function afterRender() {
  const step = state.route[2];
  if (state.route[0] === 'r' && step === 'sticker') fitStickerPreview();
  if (state.route[0] === 'r' && step === 'report') { hydratePhotos(app); }
  document.title = 'PanelProof' + (state.rec && state.route[0] === 'r' ? ' · ' + state.rec.id : '');
}

const notFound = () => `<div class="stack"><h1>Not found</h1><p class="muted">That record is not on this device. Records are stored only in this browser — if it came from a QR sticker, open it on the phone that created it or import a backup.</p><a class="btn primary" href="#/">Home</a></div>`;

// ---------- shared pieces ----------
const disclaimer = () => `<div class="banner" role="note">Field estimate only — not a safety certificate.</div>`;

function stepper(cur) {
  const idx = STEPS.findIndex(([k]) => k === cur);
  const r = state.rec;
  return `<nav class="stepper" aria-label="Test progress"><ol>${STEPS.map(([k, l], i) =>
    `<li class="${i < idx ? 'done' : i === idx ? 'current' : ''}"><a href="#/r/${esc(r.id)}/${k}" data-n="${i + 1}" ${i === idx ? 'aria-current="step"' : ''}><span>${i + 1}. ${l}</span></a></li>`).join('')}</ol>
    <div class="now">Step ${idx + 1} of 6 · ${STEPS[idx][1]} <span class="muted num">· ${esc(r.id)}</span></div></nav>`;
}

function actionbar(cur) {
  const i = STEPS.findIndex(([k]) => k === cur);
  const prev = STEPS[i - 1], next = STEPS[i + 1];
  const id = esc(state.rec.id);
  return `<div class="actionbar"><div class="actionbar-in">
    ${prev ? `<a class="btn" href="#/r/${id}/${prev[0]}">Back</a>` : `<a class="btn" href="#/">Home</a>`}
    ${next ? `<a class="btn primary" href="#/r/${id}/${next[0]}">Next: ${next[1]}</a>` : `<a class="btn primary" href="#/r/${id}/report">Full report</a>`}
  </div></div>`;
}

const recTitle = (r) => [r.panel?.manufacturer, r.panel?.model].filter(Boolean).join(' ') || 'Unidentified panel';

// ---------- HOME ----------
function homeView() {
  return `<div class="stack">
    ${disclaimer()}
    <div><div class="kicker">Used solar panel field check</div><h1>What are you doing?</h1></div>
    <div class="tiles">
      <button class="tile primary" data-act="new-test">Test a panel<small>Start a new record — about 10 minutes per panel</small></button>
      <a class="tile" href="#/saved">Continue a saved test<small>Drafts and finished records</small></a>
      <a class="tile" href="#/compare">Compare a batch<small>Same model, wattage or seller</small></a>
      <a class="tile" href="#/equipment">Equipment checklist<small>Tester limits, meters, what to bring</small></a>
      <a class="tile" href="#/guide">How to test<small>Diagrams and safe setup</small></a>
    </div>
    <div class="row"><a class="btn ghost sm" href="#/data">Backup, import &amp; settings</a></div>
    <p class="muted" style="font-size:var(--fs-xs)">No account. Records stay in this browser on this device. Works offline after the first visit.</p>
  </div>`;
}

// ---------- EQUIPMENT ----------
function equipmentView() {
  const active = state.settings.activeProfileId;
  return `<div class="stack">
    <a href="#/" class="btn ghost sm">← Home</a>
    <h1>Equipment</h1>
    ${disclaimer()}
    <section class="card stack" data-ctx="settings">
      <div class="card-head"><h2>Your equipment profiles</h2></div>
      <p class="muted">Pick the set you will actually use. Nothing is selected until you choose — the limits shown are the published limits of that specific tester, not universal limits.</p>
      <div class="list">${state.profiles.map((p) => `
        <div class="list-item">
          <div class="main"><a href="#/equipment/${esc(p.id)}">${esc(p.name)}</a>
            <div class="sub">${esc(p.testerModel || 'Tester not entered')} · ${limitText(p)}${p.manualsRead ? ' · manuals confirmed' : ' · <b>manuals not confirmed</b>'}</div></div>
          <div class="acts"><button class="btn sm ${active === p.id ? 'primary' : ''}" data-act="use-profile" data-id="${esc(p.id)}" aria-pressed="${active === p.id}">${active === p.id ? 'In use' : 'Use'}</button></div>
        </div>`).join('')}</div>
      <button class="btn block" data-act="add-profile">Add your own equipment</button>
    </section>

    <section class="card stack">
      <h2>What to bring</h2>
      <ul class="reasons">
        <li>PV tester rated for the panels you are looking at (check Voc, Isc, Pmax on the label first).</li>
        <li>Irradiance meter, and a temperature probe or contact thermometer for the panel's rear surface.</li>
        <li>Masking or aluminium tape to hold the probe on the backsheet.</li>
        <li>Soft cloth and water to clean the glass; gloves.</li>
        <li>The panel datasheet, or its model number to look it up — you need rated Pmax, Voc, Isc and the power temperature coefficient.</li>
        <li>Charged phone. Open this app once on Wi-Fi first so it works offline.</li>
      </ul>
    </section>

    <section class="card stack">
      <h2>Reference equipment</h2>
      <p class="muted">Figures below are only what the retailer pages publish (checked 28 Nov 2026). Where a figure is not published it says "Check the product manual".</p>
      <div class="stack">
        <div><h3>Altronics Q0967 — 800 W PV solar panel tester</h3>
          <table class="kv">${kvRows([['Published voltage range', '12–60 V'], ['Published current range', '0–35 A'], ['Published power range', '5–800 W'], ['Leads supplied', 'MC4 test cable and croc-clip test cable'], ['Accuracy', 'Check the product manual'], ['Note', 'These are this tester\'s limits only. Other testers differ.']])}</table>
          <a href="${LINKS.q0967}" target="_blank" rel="noopener">Altronics product page</a></div>
        <div><h3>Jaycar QM1504 — PV meter</h3>
          <table class="kv">${kvRows([['Irradiance', 'Up to 1400 W/m²'], ['Temperature', '−30 to 100 °C, 30 s response, probe with 2 m cable'], ['Also reads', 'Tilt (−90° to +90°) and compass (0–360°)'], ['Accuracy', 'Check the product manual']])}</table>
          <p><b>Using its probe on a panel:</b> the retailer page does not say whether the supplied probe is a surface-contact type. Check the product manual. If it suits surface readings, lay its tip flat against the rear backsheet near the centre, tape over it, keep it away from the junction box and frame, and wait for the reading to settle.</p>
          <a href="${LINKS.qm1504}" target="_blank" rel="noopener">Jaycar QM1504 page</a></div>
        <div><h3>Jaycar QM1582 — solar power meter (lower cost)</h3>
          <table class="kv">${kvRows([['Irradiance', '0–1999 W/m², 1 W/m² resolution'], ['Temperature', 'Not measured'], ['Accuracy', 'Check the product manual']])}</table>
          <p>Irradiance only. You will also need a separate contact thermometer or temperature probe for the panel's rear surface — air temperature is not a substitute.</p>
          <a href="${LINKS.qm1582}" target="_blank" rel="noopener">Jaycar QM1582 page</a></div>
      </div>
      <p class="muted">A basic PV tester plus an irradiance meter gives a field estimate. It is not a laboratory test or an IEC-certified I-V correction.</p>
    </section>
  </div>`;
}
const kvRows = (rows) => rows.map(([k, v]) => `<tr><th scope="row">${esc(k)}</th><td>${esc(v)}</td></tr>`).join('');
const limitText = (p) => {
  const v = (x) => (num(x) === null ? '?' : x);
  return `max ${v(p.maxV)} V / ${v(p.maxA)} A / ${v(p.maxW)} W`;
};

function profileView(id) {
  const p = state.profiles.find((x) => x.id === id);
  if (!p) return notFound();
  state.profile = p;
  const ph = 'Check the product manual';
  return `<div class="stack" data-ctx="profile">
    <a href="#/equipment" class="btn ghost sm">← Equipment</a>
    <h1>${esc(p.name)}</h1>
    ${p.preset ? '<div class="banner">Pre-loaded profile. Tester limits are the Altronics Q0967 figures published by the retailer. Accuracy fields are blank because none are published — fill them from your manuals.</div>' : ''}
    <section class="card stack">
      ${field(p, { path: 'name', label: 'Profile name' })}
      <h2>PV tester</h2>
      ${field(p, { path: 'testerModel', label: 'Tester make/model' })}
      <div class="grid2">
        ${field(p, { path: 'maxV', label: 'Maximum voltage', kind: 'num', unit: 'V' })}
        ${field(p, { path: 'minV', label: 'Minimum voltage', kind: 'num', unit: 'V', hint: 'Lower end of the range, if published' })}
        ${field(p, { path: 'maxA', label: 'Maximum current', kind: 'num', unit: 'A' })}
        ${field(p, { path: 'maxW', label: 'Power limit', kind: 'num', unit: 'W' })}
      </div>
      ${field(p, { path: 'testerAccuracy', label: 'Tester accuracy (from its manual)', placeholder: ph })}
      <h2>Irradiance meter</h2>
      ${field(p, { path: 'irrModel', label: 'Irradiance meter make/model' })}
      ${field(p, { path: 'irrAccuracy', label: 'Irradiance meter accuracy (from its manual)', placeholder: ph })}
      <h2>Temperature probe</h2>
      ${field(p, { path: 'probeModel', label: 'Temperature probe make/model', hint: 'Must measure the panel surface, not the air.' })}
      ${field(p, { path: 'probeAccuracy', label: 'Probe accuracy (from its manual)', placeholder: ph })}
      ${field(p, { path: 'calibration', label: 'Calibration date', placeholder: 'Unknown', hint: 'Type a date or leave as "Unknown".' })}
      ${check(p, 'manualsRead', 'I have read the manuals for this tester, meter and probe, including connection and safety instructions.')}
    </section>
    <p class="muted">Accuracy entered here is shown in reports as a measurement-uncertainty input. It is not a guaranteed accuracy for the final estimate.</p>
    <div class="row"><a class="btn primary" href="#/equipment">Done</a>${p.preset ? '' : '<button class="btn danger" data-act="del-profile">Delete profile</button>'}</div>
  </div>`;
}

// ---------- GUIDE ----------
function guideView() {
  return `<div class="stack">
    <a href="#/" class="btn ghost sm">← Home</a>
    <h1>How to test</h1>
    ${disclaimer()}
    ${fig('E')}${fig('A')}${fig('B')}${fig('D')}${fig('C')}
    <div class="card"><h3>Why a clean visual check is not proof</h3><p>Microcracks in cells are often invisible to the eye. Reliable detection needs electroluminescence (EL) imaging. A panel can look fine and still have hidden damage.</p></div>
    <div class="card stack"><h3>Background reading</h3>
      <p><a href="${LINKS.cer}" target="_blank" rel="noopener">Clean Energy Regulator — Solar panel testing program</a><br><span class="muted">How regulators lab-test panels: STC power, EL imaging, wet leakage and more.</span></p>
      <p><a href="${LINKS.iea}" target="_blank" rel="noopener">IEA PVPS — Climatic rating of PV modules (PDF)</a><br><span class="muted">Technical background on correcting I-V measurements to reference conditions.</span></p>
    </div>
  </div>`;
}

// ---------- STEP 1: NEW PANEL ----------
function newView() {
  const r = state.rec;
  const lim = r.equipment ? limitText(r.equipment) : '';
  return `<div class="stack" data-ctx="rec">
    ${stepper('new')}
    ${disclaimer()}
    <section class="card stack">
      <h2>Equipment for this test</h2>
      ${r.equipment ? `<div class="status ok"><span class="k">Selected</span><span class="v">${esc(r.equipment.name)}</span></div><p class="muted">${esc(r.equipment.testerModel || '')} · ${lim}</p>` : '<div class="banner warn">No equipment selected. Choose the equipment you will use — the app checks panel ratings against its limits before you connect anything.</div>'}
      <div class="list">${state.profiles.map((p) => `<button class="btn block ${r.equipmentId === p.id ? 'primary' : ''}" data-act="rec-profile" data-id="${esc(p.id)}" aria-pressed="${r.equipmentId === p.id}">${esc(p.name)}</button>`).join('')}</div>
      <a class="btn ghost sm" href="#/equipment">Edit or add equipment</a>
      ${r.equipment ? check(r, 'equipment.manualsRead', 'I have read the manuals for this equipment.') : ''}
    </section>
    <section class="card stack">
      <h2>Batch details</h2>
      ${field(r, { path: 'lot', label: 'Seller / lot name', hint: 'Used to group panels for comparison, e.g. "Marketplace — Glenorchy lot".' })}
      ${field(r, { path: 'price', label: 'Asking or agreed price for this panel', kind: 'num', unit: 'AUD' })}
    </section>
    <section class="card stack">
      <h2>Seller details <span class="tag">Private</span></h2>
      <p class="muted">Kept separate from test data. Never put on the sticker, QR or report unless you choose.</p>
      ${field(r, { path: 'seller.name', label: 'Seller name' })}
      ${field(r, { path: 'seller.contact', label: 'Contact or listing link' })}
      ${field(r, { path: 'seller.location', label: 'Pick-up location' })}
    </section>
  </div>${actionbar('new')}`;
}

// ---------- STEP 2: IDENTIFY ----------
function identifyView() {
  const r = state.rec;
  const g = r.panel.gammaP;
  return `<div class="stack" data-ctx="rec">
    ${stepper('identify')}
    <section class="card stack">
      <div class="card-head"><h2>Label photo first</h2></div>
      <p class="muted">Photograph the rating label, then copy the numbers below.</p>
      ${photoStrip(r, 'label', 'Add label')}
    </section>
    <section class="card stack">
      <h2>Panel</h2>
      <div class="field"><span class="label">Test record ID</span><div class="input-wrap"><input value="${esc(r.id)}" readonly aria-readonly="true" class="num"></div></div>
      ${field(r, { path: 'panel.manufacturer', label: 'Manufacturer', unknown: 'panel.unknown.manufacturer' })}
      ${field(r, { path: 'panel.model', label: 'Model', unknown: 'panel.unknown.model' })}
      ${field(r, { path: 'panel.serial', label: 'Serial number', unknown: 'panel.unknown.serial', autocap: false })}
    </section>
    <section class="card stack">
      <h2>Ratings from label or datasheet</h2>
      <p class="muted">Rated watts (Pmax) is the panel's nominal maximum power at standard test conditions (1000 W/m², 25 °C cell temperature). Tick "Unknown" rather than guessing.</p>
      <div class="grid2">
        ${field(r, { path: 'panel.pmax', label: 'Rated Pmax', kind: 'num', unit: 'W', unknown: 'panel.unknown.pmax' })}
        ${field(r, { path: 'panel.voc', label: 'Rated Voc', kind: 'num', unit: 'V', unknown: 'panel.unknown.voc' })}
        ${field(r, { path: 'panel.vmp', label: 'Rated Vmp', kind: 'num', unit: 'V', unknown: 'panel.unknown.vmp' })}
        ${field(r, { path: 'panel.isc', label: 'Rated Isc', kind: 'num', unit: 'A', unknown: 'panel.unknown.isc' })}
        ${field(r, { path: 'panel.imp', label: 'Rated Imp', kind: 'num', unit: 'A', unknown: 'panel.unknown.imp' })}
      </div>
      <div class="field ${r.panel.unknown.gammaP ? 'is-unknown' : ''}">
        <label for="gamma">Power temperature coefficient (gamma-P)</label>
        <div class="input-wrap">
          <button type="button" class="sign" data-act="gamma-sign" aria-label="Toggle sign, currently ${String(r.panel.gammaPct ?? '').startsWith('-') ? 'negative' : 'positive'}" ${r.panel.unknown.gammaP ? 'disabled' : ''}>±</button>
          <input id="gamma" data-path="panel.gammaPct" data-kind="num" data-live="gamma" type="text" inputmode="decimal" autocomplete="off" placeholder="-0.35" value="${esc(r.panel.gammaPct ?? '')}" ${r.panel.unknown.gammaP ? 'disabled' : ''}>
          <span class="unit">%/°C</span>
        </div>
        <span class="hint" data-live-out="gamma">${gammaHint(g)}</span>
        <label class="unk"><input type="checkbox" data-unknown="panel.unknown.gammaP" ${r.panel.unknown.gammaP ? 'checked' : ''}> Unknown — the estimate will not be calculated</label>
      </div>
      ${field(r, { path: 'panel.datasheetUrl', label: 'Datasheet URL', kind: 'url' })}
    </section>
    <section class="card stack">
      <h2>Size and history</h2>
      <div class="grid2">
        ${field(r, { path: 'panel.widthMm', label: 'Width', kind: 'num', unit: 'mm', unknown: 'panel.unknown.dims' })}
        ${field(r, { path: 'panel.heightMm', label: 'Height', kind: 'num', unit: 'mm' })}
      </div>
      <p class="muted" style="font-size:var(--fs-xs)">Full external dimensions, frame included. Only used for the optional module-efficiency figure.</p>
      ${field(r, { path: 'panel.mfgDate', label: 'Manufacture date or age (optional)', placeholder: 'e.g. 2016-03 or "about 8 years"' })}
      ${field(r, { path: 'panel.sellerClaim', label: "Seller's claimed age and history", kind: 'textarea' })}
      ${field(r, { path: 'panel.notes', label: 'Your notes', kind: 'textarea' })}
    </section>
    <section class="card stack"><h2>Photos</h2>
      <div><div class="kicker">Front</div>${photoStrip(r, 'front', 'Add front')}</div>
      <div><div class="kicker">Rear</div>${photoStrip(r, 'rear', 'Add rear')}</div>
    </section>
    <details class="fold"><summary>Rated output vs efficiency — what's the difference?</summary><div class="fold-body">
      <p><b>Percentage of rated output</b> compares the panel's estimated power now with what it was rated to make new. This is the main number for buying second-hand.</p>
      <p><b>Module conversion efficiency</b> is how much of the sunlight hitting the whole panel becomes electricity (typically in the high teens to low 20s %). It describes the panel design, not its condition. Don't confuse the two.</p></div></details>
  </div>${actionbar('identify')}`;
}
function gammaHint(g) {
  if (g === null || g === undefined || g === '') return 'Copy from the datasheet, e.g. −0.35 %/°C. Usually negative. Not guessed if missing.';
  const pos = num(g) > 0 ? ' <b>This is positive — power coefficients are almost always negative. Check the sign.</b>' : '';
  return `Stored as <span class="num">${num(g)}</span> per °C.${pos}`;
}

// ---------- STEP 3: INSPECT ----------
function inspectView() {
  const r = state.rec;
  const vs = visualStatus(r.inspection);
  return `<div class="stack" data-ctx="rec">
    ${stepper('inspect')}
    ${vs.code === 'reject' ? `<div class="banner bad" role="alert"><span class="big">Do not buy without further inspection</span>Critical reject: ${vs.criticalRejects.map((i) => esc(i.label)).join(', ')}.</div>` : ''}
    <details class="fold"><summary>Inspection diagram</summary><div class="fold-body">${fig('C')}</div></details>
    <div class="banner">A clean visual check does not prove the panel is healthy. Microcracks are often invisible and need electroluminescence (EL) imaging to detect reliably.</div>
    ${INSPECTION_ITEMS.map((it) => {
      const cur = r.inspection[it.key]?.value || 'nc';
      const flagged = cur === 'concern' || cur === 'reject';
      return `<div class="insp">
        <div class="insp-title"><strong>${esc(it.label)}</strong>${it.critical ? '<span class="tag">Critical</span>' : ''}</div>
        <div class="hint">${esc(it.hint)}</div>
        ${seg('inspection.' + it.key + '.value', cur, [['pass', 'Pass'], ['concern', 'Concern'], ['reject', 'Reject'], ['nc', 'Not checked']], it.label)}
        ${flagged ? `<div class="insp-extra">${field(r, { path: 'inspection.' + it.key + '.note', label: 'Note (optional)' })}${photoStrip(r, 'insp:' + it.key, 'Add photo')}</div>` : ''}
      </div>`;
    }).join('')}
    <div class="status-row"><div class="status ${visClass(vs.code)}"><span class="k">Visual inspection</span><span class="v">${esc(vs.label)}</span></div></div>
  </div>${actionbar('inspect')}`;
}
const visClass = (c) => ({ reject: 'bad', concern: 'warn', partial: 'warn', none: 'neutral', clear: 'ok' }[c] || 'neutral');

// ---------- STEP 4: MEASURE ----------
function measureView() {
  const r = state.rec;
  const lim = checkTesterLimits(r.panel, r.equipment, calcSettings());
  const m = r.measurement;
  let gate = '';
  let open = false;
  const limitList = `<ul class="checks">${lim.items.map((i) => `<li class="${i.level}"><span class="sym" aria-hidden="true">${{ ok: '✓', caution: '!', block: '✕', unknown: '?' }[i.level]}</span><span>${esc(i.text)}</span></li>`).join('')}</ul>`;
  if (!r.equipment) gate = `<div class="banner bad" role="alert"><span class="big">Select your equipment first</span>The app needs your tester's limits before you connect anything.</div><a class="btn primary block" href="#/r/${esc(r.id)}/new">Choose equipment</a>`;
  else if (lim.state === 'block') gate = `<div class="banner bad" role="alert"><span class="big">Do not connect this panel to this tester.</span>One or more panel ratings exceed the selected tester's published limits.</div>${limitList}`;
  else if (lim.state === 'unknown') gate = `<div class="banner bad" role="alert"><span class="big">Do not connect yet.</span>The app cannot confirm this panel is within the tester's limits. Enter rated Voc, Isc and Pmax from the label, and the tester's limits.</div>${limitList}<a class="btn block" href="#/r/${esc(r.id)}/identify">Go to Identify</a>`;
  else if (!r.equipment.manualsRead) gate = `${limitList}<div class="banner warn">Confirm you have read the equipment manuals before connecting.</div>${check(r, 'equipment.manualsRead', 'I have read the manuals for this tester, meter and probe.')}`;
  else if (lim.state === 'caution' && !m.cautionAck) gate = `<div class="banner warn" role="alert"><span class="big">Close to a tester limit</span>Check the tester manual. Panel voltage rises in cold conditions, so a panel near the voltage limit can exceed it on a cold, bright day.</div>${limitList}${check(r, 'measurement.cautionAck', 'I have checked the manual and the cold-condition voltage, and the panel stays within the tester\'s limits.')}`;
  else { open = true; gate = `<div class="banner ok"><span class="big">Within the selected tester's published limits</span>Connect only as the tester manual describes.</div>${limitList}`; }

  return `<div class="stack" data-ctx="rec">
    ${stepper('measure')}
    <section class="card stack"><h2>Tester limit check</h2>${gate}</section>
    <details class="fold" ${open ? '' : 'open'}><summary>Setup diagrams</summary><div class="fold-body stack">${fig('A')}${fig('B')}${fig('D')}${fig('E')}</div></details>
    <section class="card stack">
      <h2>Setup rules</h2>
      <ul class="reasons">
        <li>Panel clean and completely unshaded. Test one panel at a time.</li>
        <li>Irradiance sensor in the same plane and orientation as the panel face.</li>
        <li>Temperature probe against the rear of the panel near the centre.</li>
        <li>Wait for steady sun and steady readings.</li>
        <li>Connect the tester only as its manual specifies. Never connect panels in series to a single-panel tester unless its manual explicitly allows it.</li>
        <li>Never use the tester if the panel's Voc, Isc or Pmax exceeds its rating.</li>
        <li>Do not disconnect live PV connectors under load — follow the tester manual's sequence.</li>
      </ul>
    </section>
    ${open ? measureInputs(r) : '<p class="muted">Measurement entry opens once the checks above are clear.</p>'}
  </div>${actionbar('measure')}`;
}

function measureInputs(r) {
  const m = r.measurement;
  const rd = (i, full) => `<div class="reading"><h3>Reading ${i + 1}${i ? ' (optional repeat)' : ''}</h3>
    <div class="grid3">
      ${field(r, { path: `measurement.readings.${i}.irr`, label: 'Irradiance', kind: 'num', unit: 'W/m²' })}
      ${field(r, { path: `measurement.readings.${i}.temp`, label: 'Panel rear temp', kind: 'num', unit: '°C' })}
      ${field(r, { path: `measurement.readings.${i}.pmax`, label: 'Tester Pmax', kind: 'num', unit: 'W' })}
    </div>
    ${full ? `<div class="grid2" style="margin-top:var(--s3)">
      ${field(r, { path: 'measurement.vmp', label: 'Tester Vmp', kind: 'num', unit: 'V' })}
      ${field(r, { path: 'measurement.imp', label: 'Tester Imp', kind: 'num', unit: 'A' })}
      ${field(r, { path: 'measurement.voc', label: 'Tester Voc', kind: 'num', unit: 'V' })}
      ${field(r, { path: 'measurement.isc', label: 'Tester Isc', kind: 'num', unit: 'A' })}
    </div>` : ''}</div>`;
  return `<section class="card stack">
      <h2>Conditions</h2>
      ${field(r, { path: 'measurement.datetime', label: 'Date and time', kind: 'datetime' })}
      <div class="field"><span class="label">Weather / sky</span>${seg('measurement.sky', m.sky, [['clear', 'Clear'], ['variable', 'Variable cloud'], ['overcast', 'Overcast'], ['other', 'Other']], 'Weather')}</div>
      ${check(r, 'measurement.confirm.unshaded', 'Panel clean and fully unshaded')}
      ${check(r, 'measurement.confirm.onePanel', 'One panel only connected to the tester')}
      ${check(r, 'measurement.confirm.coplanar', 'Irradiance sensor parallel to the panel face')}
      ${check(r, 'measurement.confirm.rearProbe', 'Temperature probe on the rear surface near the centre (not air temperature)')}
    </section>
    <section class="stack">
      <h2>Readings</h2>
      <div class="readings">${rd(0, true)}${rd(1)}${rd(2)}</div>
    </section>
    <section class="card stack" aria-live="polite"><h2>Reading quality</h2><div data-live-out="quality">${qualityBox()}</div></section>
    <section class="card stack">
      ${field(r, { path: 'measurement.notes', label: 'Measurement notes', kind: 'textarea' })}
      <div class="kicker">Test setup photos</div>${photoStrip(r, 'setup', 'Add setup')}
    </section>`;
}

function qualityBox() {
  const a = analyse(state.rec, calcSettings());
  const cls = { good: 'ok', limited: 'warn', unavailable: 'bad' }[a.confidence];
  return `<div class="status ${cls}"><span class="k">Estimate confidence</span><span class="v">${CONFIDENCE_LABEL[a.confidence]}</span></div>
    ${a.reasons.length ? `<ul class="reasons" style="margin-top:var(--s3)">${a.reasons.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p style="margin-top:var(--s3)">Readings look steady.</p>'}
    <p class="muted" style="font-size:var(--fs-xs);margin-top:var(--s2)">Stability threshold: ${fmt(a.threshold * 100, 1)}% variation between repeat readings — an app screening setting, not a formal standard. Change it in Settings.</p>`;
}

// ---------- STEP 5: RESULT ----------
function resultView() {
  const r = state.rec;
  const a = analyse(r, calcSettings());
  const vs = visualStatus(r.inspection);
  const conf = a.confidence;
  const confCls = { good: 'ok', limited: 'warn', unavailable: 'bad' }[conf];
  const safety = r.safety.status || 'not_tested';
  const max = Math.max(a.rated || 0, a.estimate || a.rawEstimate || 0, a.livePmax || 0, 1);
  const bar = (label, v, cls) => `<div class="bar"><span>${label}</span><span class="track"><span class="fill ${cls}" style="width:${v ? Math.min(100, (v / max) * 100) : 0}%"></span></span><span class="v">${fmt(v, 0)} W</span></div>`;
  const overridden = vs.code === 'reject';
  const guidance = a.guidance;
  return `<div class="stack" data-ctx="rec">
    ${stepper('result')}
    ${overridden ? `<div class="banner bad" role="alert"><span class="big">Do not buy without further inspection</span>Visual reject: ${vs.criticalRejects.map((i) => esc(i.label)).join(', ')}. A good output reading does not override this.</div>` : ''}
    <section class="hero" aria-label="Result">
      <div class="hero-top">
        <div class="lbl">Estimated reference-condition power</div>
        ${a.estimate !== null ? `<div class="big">${fmt(a.estimate, 0)}<small>W</small></div>` : `<div class="big" style="font-size:var(--fs-xl)">Estimate unavailable</div>`}
        <div style="margin-top:var(--s3)" class="lbl">Percentage of rated output</div>
        <div class="big" style="font-size:var(--fs-xl)">${a.pct !== null ? fmt(a.pct, 1) + '<small>%</small>' : '—'}</div>
        <div class="bars">${bar('Rated', a.rated, '')}${bar('Estimated', a.estimate, 'est')}${bar('Live', a.livePmax, 'live')}</div>
      </div>
      <div class="hero-grid">
        <div><div class="k">Live measured Pmax</div><div class="v">${fmt(a.livePmax, 1)} W</div></div>
        <div><div class="k">Rated Pmax</div><div class="v">${fmt(a.rated, 0)} W</div></div>
        <div><div class="k">Irradiance</div><div class="v">${fmt(a.irr, 0)} W/m²</div></div>
        <div><div class="k">Panel temperature</div><div class="v">${fmt(a.temp, 1)} °C</div></div>
      </div>
    </section>
    <div class="status-row">
      <div class="status ${visClass(vs.code)}"><span class="k">Visual inspection</span><span class="v">${esc(vs.label)}</span></div>
      <div class="status ${confCls}"><span class="k">Estimate confidence</span><span class="v">${CONFIDENCE_LABEL[conf]}</span></div>
      <div class="status ${safety === 'not_tested' ? 'warn' : 'ok'}"><span class="k">Safety status</span><span class="v">${esc(SAFETY_LABEL[safety])}</span></div>
    </div>
    ${a.reasons.length ? `<section class="card"><h3>Why confidence is ${conf === 'good' ? 'noted' : 'limited'}</h3><ul class="reasons">${a.reasons.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></section>` : ''}
    <section class="card stack">
      <h2>Buyer guidance</h2>
      ${overridden ? '<div class="status bad"><span class="k">Guidance</span><span class="v">Do not buy without further inspection</span></div>'
        : guidance ? `<div class="status ${guidance.code === 'strong' ? 'ok' : guidance.code === 'reduced' ? 'warn' : 'bad'}"><span class="k">Output guide</span><span class="v">${esc(guidance.label)}</span></div>`
          : '<p class="muted">No output guide — the estimate is unavailable.</p>'}
      <p><b>These are buying guides, not safety or certification thresholds.</b> Bands: ≥${state.settings.bandStrong}% strong · ${state.settings.bandReduced}–${state.settings.bandStrong}% reduced · below ${state.settings.bandReduced}% low. Edit them in Settings.</p>
      ${safety === 'not_tested' ? '<p class="muted">Electrical safety has not been tested. Output readings say nothing about insulation or leakage safety.</p>' : ''}
    </section>
    ${calcDetail(a, r)}
    ${a.readings.length > 1 ? `<section class="card stack"><h2>Each reading</h2>${readingTable(a)}</section>` : ''}
    ${a.efficiency !== null ? `<section class="card"><h3>Estimated module efficiency: <span class="num">${fmt(a.efficiency, 1)}%</span></h3><p class="muted">Estimated reference-condition watts ÷ (1000 W/m² × panel area). Uses full external dimensions (${esc(r.panel.widthMm)} × ${esc(r.panel.heightMm)} mm); approximate. This is not the same as percentage of rated output.</p></section>` : ''}
    <section class="card stack">
      <h2>Electrical safety status</h2>
      <p class="muted">Recorded separately. Never inferred from output readings. Insulation and leakage testing involves high test voltages — have a qualified person do it.</p>
      ${seg('safety.status', safety, [['not_tested', 'Not tested'], ['insulation', 'PV insulation test recorded'], ['professional', 'Professional / lab test recorded']], 'Safety status')}
      ${safety !== 'not_tested' ? `${field(r, { path: 'safety.tester', label: 'Tested by / instrument' })}${field(r, { path: 'safety.date', label: 'Test date', kind: 'date' })}${field(r, { path: 'safety.result', label: 'Result as recorded by the tester', kind: 'textarea' })}` : ''}
    </section>
    <section class="card stack">
      ${field(r, { path: 'price', label: 'Price for this panel', kind: 'num', unit: 'AUD' })}
      ${(() => { const c = costPerWatt(r.price, a); return c ? `<p>Cost: <b class="num">$${fmt(c.value, 2)}</b> per watt, based on ${c.basis}.</p>` : ''; })()}
      <button class="btn block ${r.status === 'complete' ? '' : 'primary'}" data-act="toggle-complete">${r.status === 'complete' ? 'Marked complete — reopen as draft' : 'Mark test complete'}</button>
    </section>
  </div>${actionbar('result')}`;
}

function calcDetail(a, r) {
  const first = a.complete[0] || a.readings[0];
  if (!first) return '';
  const g = a.gamma;
  const T = first.temp, G = first.irr, P = first.pmax;
  let sentence = '';
  if (first.est !== null && first.est !== undefined) {
    const lightScaled = P * (1000 / G);
    const hotter = T > REF_TEMP;
    sentence = `The panel produced ${fmt(P, 1)} W in ${fmt(G, 0)} W/m² of sunlight. Scaling to 1000 W/m² gives about ${fmt(lightScaled, 0)} W. `
      + (Math.abs(T - REF_TEMP) < 0.05 ? 'The panel was at 25 °C, so no temperature adjustment was needed.'
        : `The panel was ${fmt(Math.abs(T - REF_TEMP), 1)} °C ${hotter ? 'hotter' : 'cooler'} than 25 °C. Using the datasheet coefficient (${fmt(g * 100, 2)} %/°C), the app ${hotter ? 'adds back the power lost to heat' : 'removes the extra power gained from the cooler panel'}, giving about ${fmt(first.est, 0)} W.`);
  }
  return `<details class="fold"><summary>Calculation detail</summary><div class="fold-body stack">
    <div class="calc">Values (reading 1)
  Measured Pmax  P  = ${fmt(P, 1)} W
  Irradiance     G  = ${fmt(G, 0)} W/m²
  Panel temp     T  = ${fmt(T, 1)} °C
  Gamma-P        γ  = ${g === null ? 'unknown' : g} /°C
  Rated Pmax        = ${fmt(a.rated, 0)} W

Formula
  Estimate = P × (1000 ÷ G) ÷ [1 + γ × (T − 25)]
  Percent  = Estimate ÷ Rated × 100

Result
  Estimate = ${first.est != null ? `${fmt(P, 1)} × ${fmt(1000 / G, 4)} ÷ ${fmt(1 + g * (T - 25), 4)} = ${fmt(first.est, 1)} W` : 'not calculated'}
  ${a.complete.length > 1 ? `Mean of ${a.complete.length} readings = ${fmt(a.rawEstimate, 1)} W\n  ` : ''}Percent  = ${a.rawPct != null ? fmt(a.rawPct, 1) + ' %' : 'not calculated'}${a.confidence === 'unavailable' && a.rawEstimate != null ? '\n  (Shown for reference only — estimate withheld, see reasons.)' : ''}</div>
    ${sentence ? `<p>${esc(sentence)}</p>` : ''}
    <div class="banner warn">Approximate field estimate. A first-order correction for light level and panel temperature only. It does not correct for spectrum, sun angle, sensor mismatch, tester or meter accuracy, or module effects, and is not an IEC 60891 correction or a laboratory STC measurement.</div>
    ${r.equipment ? `<p class="muted">Equipment accuracy inputs (uncertainty, not a guaranteed final accuracy): tester ${esc(r.equipment.testerAccuracy || 'Check the product manual')}; irradiance meter ${esc(r.equipment.irrAccuracy || 'Check the product manual')}; probe ${esc(r.equipment.probeAccuracy || 'Check the product manual')}. Calibration: ${esc(r.equipment.calibration || 'Unknown')}.</p>` : ''}
  </div></details>`;
}

function readingTable(a) {
  return `<div class="calc">#  Irr     Temp   Pmax    Estimate  %Rated
${a.readings.map((x) => `${x.n}  ${pad(fmt(x.irr, 0), 6)}  ${pad(fmt(x.temp, 1), 5)}  ${pad(fmt(x.pmax, 1), 6)}  ${pad(fmt(x.est, 1), 8)}  ${fmt(x.pct, 1)}`).join('\n')}
Variation: Pmax ${pctv(a.variations.pVar)} · irradiance ${pctv(a.variations.gVar)} · estimate ${pctv(a.variations.eVar)}</div>`;
}
const pad = (s, n) => String(s).padEnd(n, ' ');
const pctv = (v) => (v === null ? '—' : (v * 100).toFixed(1) + '%');

// ---------- STEP 6: STICKER ----------
function stickerView() {
  const r = state.rec;
  const a = analyse(r, calcSettings());
  const vs = visualStatus(r.inspection);
  const d = stickerData(r, a, vs);
  const size = r.sticker.size || '100';
  const qr = qrSVG(qrMatrix(qrSummary(r, d, r.sticker.includeSeller)));
  return `<div class="stack" data-ctx="rec">
    ${stepper('sticker')}
    <section class="card stack">
      <h2>Sticker size</h2>
      ${seg('sticker.size', size, [['100', '100 × 50 mm'], ['70', '70 × 35 mm']], 'Sticker size')}
      ${r.seller?.name ? check(r, 'sticker.includeSeller', 'Include seller name in the QR code (off by default)') : ''}
    </section>
    <div class="sticker-preview-wrap" aria-label="Sticker preview"><div class="sticker-scale" id="sticker-scale">${stickerHTML(d, qr, size)}</div></div>
    <div class="grid2">
      <button class="btn primary" data-act="print-sticker">Print sticker</button>
      <button class="btn" data-act="pdf-sticker">Download PDF</button>
    </div>
    <a class="btn block" href="#/r/${esc(r.id)}/report">Full test report</a>
    <div class="banner"><b>Print at 100% / Actual size.</b> Turn off "Fit to page" and headers/footers in the print dialog, and choose the ${size === '100' ? '100 × 50 mm' : '70 × 35 mm'} label size on your label printer. The PDF is already the exact label size.</div>
    <section class="card"><h3>About the QR code</h3><p class="muted">It holds a short text summary (ID, model, results, visual and safety status) so any phone camera can read it offline. The full record — photos, readings, notes — exists only on the device that created it, or wherever you import a backup. Seller details are left out unless you tick the box above.</p></section>
  </div>${actionbar('sticker')}`;
}

function fitStickerPreview() {
  const wrap = document.querySelector('.sticker-preview-wrap');
  const el = document.getElementById('sticker-scale');
  if (!wrap || !el) return;
  const st = el.firstElementChild;
  const avail = wrap.clientWidth - 32;
  const w = st.offsetWidth, h = st.offsetHeight;
  const s = Math.min(3, avail / w);
  el.style.transform = `scale(${s})`;
  el.style.height = h * s + 'px';
  el.style.width = w * s + 'px';
}
window.addEventListener('resize', () => { if (state.route[2] === 'sticker') fitStickerPreview(); });

// ---------- REPORT ----------
function reportView() {
  const r = state.rec;
  return `<div class="stack" data-ctx="rec">
    <div class="row"><a class="btn ghost sm" href="#/r/${esc(r.id)}/sticker">← Sticker</a><button class="btn primary sm" data-act="print-report">Print report</button></div>
    ${r.seller?.name || r.seller?.contact ? check(r, 'report.includeSeller', 'Include seller details in this report (off by default)') : ''}
    <div class="report report-screen" id="report">${reportHTML(r)}</div>
  </div>`;
}

function reportHTML(r) {
  const a = analyse(r, calcSettings());
  const vs = visualStatus(r.inspection);
  const p = r.panel; const e = r.equipment || {}; const m = r.measurement;
  const val = (k, unit = '') => (p.unknown?.[k] ? 'Unknown' : p[k] ? `${p[k]}${unit}` : '—');
  const photoGroups = {};
  (r.photos || []).forEach((ph) => { (photoGroups[ph.scope] ||= []).push(ph); });
  const sky = { clear: 'Clear', variable: 'Variable cloud', overcast: 'Overcast', other: 'Other' }[m.sky] || 'Not recorded';
  return `
    <h1>PANELPROOF TEST REPORT</h1>
    <div><b>${esc(r.id)}</b> · ${esc(recTitle(r))} · tested ${esc((m.datetime || '').replace('T', ' '))} · status ${esc(r.status)}</div>
    <div class="disc">Field estimate only — not a certified STC test, electrical safety test or certification. Buyer guidance bands are buying guides, not safety or certification thresholds.</div>
    ${vs.code === 'reject' ? '<div class="disc">VISUAL REJECT — do not buy without further inspection.</div>' : ''}
    <div class="cols">
      <div><h2>Result</h2><table>${kvRows([
        ['Estimated reference-condition power', a.estimate !== null ? fmt(a.estimate, 1) + ' W' : 'Unavailable'],
        ['Percentage of rated output', a.pct !== null ? fmt(a.pct, 1) + ' %' : 'Unavailable'],
        ['Live measured Pmax', fmt(a.livePmax, 1) + ' W'],
        ['Rated Pmax', fmt(a.rated, 0) + ' W'],
        ['Estimate confidence', CONFIDENCE_LABEL[a.confidence]],
        ['Buyer guide', vs.code === 'reject' ? 'Do not buy without further inspection' : a.guidance?.label || '—'],
        ['Visual inspection', vs.label],
        ['Safety status', SAFETY_LABEL[r.safety.status || 'not_tested']],
        ['Estimated module efficiency', a.efficiency !== null ? fmt(a.efficiency, 1) + ' % (approximate)' : '—'],
        ['Price / cost per watt', (() => { const c = costPerWatt(r.price, a); return r.price ? `$${r.price}${c ? ` · $${fmt(c.value, 2)}/W (${c.basis})` : ''}` : '—'; })()],
      ])}</table></div>
      <div><h2>Panel</h2><table>${kvRows([
        ['Manufacturer / model', `${val('manufacturer')} / ${val('model')}`], ['Serial', val('serial')],
        ['Rated Pmax / Voc / Vmp', `${val('pmax', ' W')} / ${val('voc', ' V')} / ${val('vmp', ' V')}`],
        ['Rated Isc / Imp', `${val('isc', ' A')} / ${val('imp', ' A')}`],
        ['Gamma-P', p.unknown?.gammaP ? 'Unknown' : p.gammaP != null ? `${p.gammaPct} %/°C (${p.gammaP} /°C)` : '—'],
        ['Dimensions', p.unknown?.dims ? 'Unknown' : p.widthMm ? `${p.widthMm} × ${p.heightMm} mm` : '—'],
        ['Datasheet', p.datasheetUrl || '—'], ['Age / manufacture', p.mfgDate || '—'],
        ["Seller's claimed history", p.sellerClaim || '—'], ['Notes', p.notes || '—'], ['Lot', r.lot || '—'],
      ])}</table></div>
    </div>
    <h2>Measurement</h2>
    <table>${kvRows([
      ['Date/time', (m.datetime || '').replace('T', ' ')], ['Sky', sky],
      ['Setup confirmed', ['unshaded', 'onePanel', 'coplanar', 'rearProbe'].map((k) => `${k}: ${m.confirm?.[k] ? 'yes' : 'no'}`).join(' · ')],
      ['Tester Vmp / Imp / Voc / Isc', `${m.vmp || '—'} V / ${m.imp || '—'} A / ${m.voc || '—'} V / ${m.isc || '—'} A`],
      ['Notes', m.notes || '—'],
    ])}</table>
    <pre style="margin-top:2mm">${esc(readingTable(a).replace(/<\/?div[^>]*>/g, ''))}</pre>
    <h2>Calculation</h2>
    <pre>Estimate = P × (1000 ÷ G) ÷ [1 + γ × (T − 25)]   ·   Percent = Estimate ÷ Rated × 100
Reference conditions used: 1000 W/m², 25 °C. Panel temperature = measured rear surface.</pre>
    <h2>Confidence and warnings</h2>
    <ul>${(a.reasons.length ? a.reasons : ['No limiting conditions flagged by the app.']).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
    <h2>Visual inspection</h2>
    <table>${INSPECTION_ITEMS.map((it) => { const v = r.inspection[it.key] || {}; return `<tr><th>${esc(it.label)}${it.critical ? ' (critical)' : ''}</th><td>${esc({ pass: 'Pass', concern: 'Concern', reject: 'Reject' }[v.value] || 'Not checked')}${v.note ? ' — ' + esc(v.note) : ''}</td></tr>`; }).join('')}</table>
    <h2>Equipment</h2>
    <table>${kvRows([
      ['Profile', e.name || 'None'], ['PV tester', `${e.testerModel || '—'} (max ${e.maxV ?? '?'} V / ${e.maxA ?? '?'} A / ${e.maxW ?? '?'} W)`],
      ['Tester accuracy', e.testerAccuracy || 'Check the product manual'], ['Irradiance meter', `${e.irrModel || '—'} · accuracy ${e.irrAccuracy || 'Check the product manual'}`],
      ['Temperature probe', `${e.probeModel || '—'} · accuracy ${e.probeAccuracy || 'Check the product manual'}`],
      ['Calibration', e.calibration || 'Unknown'], ['Manuals read', e.manualsRead ? 'Confirmed' : 'Not confirmed'],
      ['Tester limit check', checkTesterLimits(p, r.equipment, calcSettings()).state],
    ])}</table>
    <h2>Electrical safety</h2>
    <table>${kvRows([['Status', SAFETY_LABEL[r.safety.status || 'not_tested']], ['Tested by', r.safety.tester || '—'], ['Date', r.safety.date || '—'], ['Result', r.safety.result || '—']])}</table>
    ${r.report?.includeSeller ? `<h2>Seller (included by user)</h2><table>${kvRows([['Name', r.seller.name || '—'], ['Contact', r.seller.contact || '—'], ['Location', r.seller.location || '—']])}</table>` : ''}
    <h2>Limitations</h2>
    <ul>
      <li>Single on-site field measurement with a handheld tester; not a laboratory I-V test.</li>
      <li>First-order light and temperature correction only; spectral, angular, sensor-mismatch and module effects are not corrected.</li>
      <li>Device accuracy is only as entered; no confidence interval is claimed.</li>
      <li>Visual inspection cannot detect microcracks; EL imaging is needed.</li>
      <li>Output readings say nothing about insulation or leakage safety.</li>
    </ul>
    ${Object.keys(photoGroups).length ? `<h2>Photos</h2><div class="photos-r">${Object.entries(photoGroups).flatMap(([scope, list]) => list.map((ph) => `<figure><img data-photo-src="${esc(ph.id)}" alt="${esc(scope)} photo"><figcaption>${esc(scope.replace('insp:', 'Inspect: '))}</figcaption></figure>`)).join('')}</div>` : ''}
  `;
}

// ---------- SAVED ----------
async function savedView() {
  const recs = (await db.getAll('records')).sort((x, y) => (y.updatedAt || '').localeCompare(x.updatedAt || ''));
  app.innerHTML = `<div class="stack">
    <a href="#/" class="btn ghost sm">← Home</a>
    <h1>Saved tests</h1>
    ${recs.length ? `<div class="list">${recs.map((r) => {
      const a = analyse(r, calcSettings()); const vs = visualStatus(r.inspection || {});
      return `<div class="list-item"><div class="main"><a href="#/r/${esc(r.id)}/${r.status === 'complete' ? 'result' : 'identify'}">${esc(r.id)} · ${esc(recTitle(r))}</a>
        <div class="sub">${r.status === 'complete' ? 'Complete' : 'Draft'} · ${a.pct !== null ? fmt(a.pct, 1) + '% est.' : 'no estimate'} · ${esc(vs.label)}${r.lot ? ' · ' + esc(r.lot) : ''}</div></div>
        <div class="acts"><button class="btn sm" data-act="dup" data-id="${esc(r.id)}" aria-label="Duplicate ${esc(r.id)} for next panel">Next panel</button><button class="btn sm danger" data-act="del-rec" data-id="${esc(r.id)}" aria-label="Delete ${esc(r.id)}">Delete</button></div></div>`;
    }).join('')}</div>` : '<p class="muted">No tests yet.</p>'}
    <p class="muted" style="font-size:var(--fs-xs)">"Next panel" copies the model, ratings, lot and equipment into a new record, and clears serial, photos, inspection and readings.</p>
  </div>`;
  paintStatus();
}

// ---------- COMPARE ----------
async function compareView() {
  const recs = await db.getAll('records');
  const by = state.settings.compareBy || 'model';
  const sort = state.settings.compareSort || 'safe';
  const keyOf = (r) => by === 'model' ? (recTitle(r)) : by === 'watts' ? (r.panel?.pmax ? r.panel.pmax + ' W rated' : 'Rated watts unknown') : (r.lot || 'No lot name');
  const groups = {};
  recs.forEach((r) => { (groups[keyOf(r)] ||= []).push(r); });
  const rank = (r) => {
    const vs = visualStatus(r.inspection || {}); const a = analyse(r, calcSettings());
    return [vs.code === 'reject' ? 1 : 0, a.confidence === 'unavailable' ? 1 : 0, -(a.pct ?? -1)];
  };
  const cmp = (x, y) => { const a = rank(x), b = rank(y); for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i]; return 0; };
  app.innerHTML = `<div class="stack" data-ctx="settings">
    <a href="#/" class="btn ghost sm">← Home</a>
    <h1>Compare panels</h1>
    <div class="field"><span class="label">Group by</span>${seg('compareBy', by, [['model', 'Make/model'], ['watts', 'Rated watts'], ['lot', 'Seller/lot']], 'Group by')}</div>
    <div class="field"><span class="label">Order</span>${seg('compareSort', sort, [['safe', 'Visual rejects last'], ['id', 'Record ID']], 'Order')}</div>
    <p class="muted" style="font-size:var(--fs-xs)">Output is never the only ordering: visual rejects and withheld estimates go last, and every card shows damage and safety status.</p>
    ${Object.keys(groups).length ? Object.entries(groups).sort().map(([g, list]) => `
      <section class="stack"><h2>${esc(g)} <span class="muted num" style="font-size:var(--fs-sm)">· ${list.length}</span></h2>
      <div class="cmp">${list.sort(sort === 'id' ? (x, y) => x.id.localeCompare(y.id) : cmp).map(cmpCard).join('')}</div></section>`).join('') : '<p class="muted">No tests yet.</p>'}
  </div>`;
  paintStatus();
}
function cmpCard(r) {
  const a = analyse(r, calcSettings()); const vs = visualStatus(r.inspection || {});
  const c = costPerWatt(r.price, a);
  const safety = r.safety?.status || 'not_tested';
  return `<div class="cmp-card">
    <div class="top"><a href="#/r/${esc(r.id)}/result" style="color:var(--text);font-weight:800">${esc(r.id)}</a><span class="pill ${visClass(vs.code) === 'ok' ? 'ok' : visClass(vs.code) === 'bad' ? 'bad' : 'warn'}"><span class="dot"></span>${esc(vs.label)}</span></div>
    <dl>
      <div><dt>Est. ref power</dt><dd>${a.estimate !== null ? fmt(a.estimate, 0) + ' W' : '—'}</dd></div>
      <div><dt>% rated</dt><dd>${a.pct !== null ? fmt(a.pct, 1) + '%' : '—'}</dd></div>
      <div><dt>Live Pmax</dt><dd>${fmt(a.livePmax, 1)} W</dd></div>
      <div><dt>Irradiance</dt><dd>${fmt(a.irr, 0)}</dd></div>
      <div><dt>Panel temp</dt><dd>${fmt(a.temp, 1)} °C</dd></div>
      <div><dt>Confidence</dt><dd style="font-family:var(--sans);font-size:0.85rem">${CONFIDENCE_LABEL[a.confidence]}</dd></div>
      <div><dt>Concerns</dt><dd>${vs.concerns.length + vs.rejects.length}</dd></div>
      <div><dt>Safety</dt><dd style="font-family:var(--sans);font-size:0.85rem">${safety === 'not_tested' ? 'Not tested' : 'Recorded'}</dd></div>
      <div><dt>$ / W</dt><dd>${c ? '$' + fmt(c.value, 2) : '—'}</dd></div>
    </dl>
    ${c && c.basis.startsWith('live') ? '<p class="muted" style="font-size:var(--fs-xs);margin:6px 0 0">Cost based on live measured watts.</p>' : ''}
  </div>`;
}

// ---------- DATA / SETTINGS ----------
function dataView() {
  const s = state.settings;
  return `<div class="stack" data-ctx="settings">
    <a href="#/" class="btn ghost sm">← Home</a>
    <h1>Backup and settings</h1>
    <section class="card stack">
      <h2>Backup</h2>
      <p class="muted">Records live only in this browser. Clearing browser data deletes them. Export a backup after each buying trip.</p>
      <button class="btn block" data-act="export-json">Export backup (JSON, with photos)</button>
      <button class="btn block" data-act="export-csv">Export results table (CSV)</button>
      <label class="btn block">Import backup (JSON)<input type="file" accept="application/json,.json" data-act-file="import-json" hidden></label>
    </section>
    <section class="card stack">
      <h2>App screening settings</h2>
      <p class="muted">These are this app's quality-screening choices, not formal standards.</p>
      <div class="grid2">
        ${field(s, { path: 'stabilityPct', label: 'Stability threshold', kind: 'num', unit: '%', hint: 'Max variation between repeat readings.' })}
        ${field(s, { path: 'nearLimitPct', label: 'Near-limit caution', kind: 'num', unit: '%', hint: 'Caution within this % of a tester limit.' })}
        ${field(s, { path: 'lowIrradiance', label: 'Low irradiance', kind: 'num', unit: 'W/m²', hint: 'Below: limited confidence.' })}
        ${field(s, { path: 'minIrradiance', label: 'Minimum irradiance', kind: 'num', unit: 'W/m²', hint: 'Below: estimate unavailable.' })}
      </div>
      <h3>Buyer guidance bands</h3>
      <div class="grid2">
        ${field(s, { path: 'bandStrong', label: '"Strong" from', kind: 'num', unit: '%' })}
        ${field(s, { path: 'bandReduced', label: '"Reduced" from', kind: 'num', unit: '%' })}
      </div>
      <p class="muted" style="font-size:var(--fs-xs)">These are buying guides, not safety or certification thresholds.</p>
    </section>
    <section class="card stack">
      <h2>Delete</h2>
      <button class="btn danger block" data-act="delete-all">Delete all records and photos</button>
    </section>
    <p class="muted" style="font-size:var(--fs-xs)">PanelProof v1.0 · no account, analytics or uploads · QR: qrcode-generator (MIT) · PDF: jsPDF (MIT)</p>
  </div>`;
}

// ---------- events ----------
function ctxObj(el) {
  const c = el.closest('[data-ctx]')?.dataset.ctx;
  if (c === 'profile') return ['profile', state.profile];
  if (c === 'settings') return ['settings', state.settings];
  return ['rec', state.rec];
}

function bindEvents() {
  document.addEventListener('input', (ev) => {
    const el = ev.target;
    if (!el.dataset.path) return;
    const [ctx, obj] = ctxObj(el);
    if (!obj) return;
    let v = el.value;
    if (el.dataset.kind === 'num') v = v.replace(',', '.');
    setPath(obj, el.dataset.path, v);
    if (el.dataset.path === 'panel.gammaPct') {
      state.rec.panel.gammaP = gammaFromPercent(v);
      const out = document.querySelector('[data-live-out="gamma"]');
      if (out) out.innerHTML = gammaHint(state.rec.panel.gammaP);
    }
    if (ctx === 'profile' && el.dataset.path === 'name') { /* name only */ }
    scheduleSave(ctx);
    const q = document.querySelector('[data-live-out="quality"]');
    if (q) q.innerHTML = qualityBox();
  });

  document.addEventListener('change', async (ev) => {
    const el = ev.target;
    if (el.dataset.unknown) {
      setPath(state.rec, el.dataset.unknown, el.checked);
      scheduleSave('rec'); keepScroll(render);
    } else if (el.dataset.check) {
      const [ctx, obj] = ctxObj(el);
      setPath(obj, el.dataset.check, el.checked);
      scheduleSave(ctx);
      if (ctx === 'profile' && el.dataset.check === 'manualsRead') return;
      keepScroll(render);
    } else if (el.dataset.photoAdd) {
      const file = el.files?.[0];
      if (!file) return;
      try {
        const id = await storePhoto(file);
        state.rec.photos.push({ id, scope: el.dataset.photoAdd, tag: el.dataset.photoTag || '' });
        scheduleSave('rec'); keepScroll(render);
      } catch (e) { console.error(e); toast('Photo could not be saved — storage may be full.'); }
    } else if (el.dataset.actFile === 'import-json') {
      const file = el.files?.[0]; if (!file) return;
      try {
        const n = await importJSON(file);
        state.settings = { ...SETTINGS_DEFAULT, ...(await db.kvGet('settings', {})) };
        state.profiles = await db.kvGet('profiles', state.profiles);
        toast(`Imported ${n} record${n === 1 ? '' : 's'}.`);
      } catch (e) { console.error(e); toast('Import failed — not a PanelProof backup.'); }
      el.value = '';
    }
  });

  document.addEventListener('click', async (ev) => {
    const segBtn = ev.target.closest('[data-seg]');
    if (segBtn) {
      const [ctx, obj] = ctxObj(segBtn);
      setPath(obj, segBtn.dataset.seg, segBtn.dataset.v);
      scheduleSave(ctx);
      if (ctx === 'settings') { await db.kvSet('settings', state.settings); }
      keepScroll(render);
      return;
    }
    const del = ev.target.closest('[data-photo-del]');
    if (del) {
      if (!confirm('Remove this photo?')) return;
      const id = del.dataset.photoDel;
      state.rec.photos = state.rec.photos.filter((p) => p.id !== id);
      await db.del('photos', id); forgetPhotoURL(id);
      scheduleSave('rec'); keepScroll(render);
      return;
    }
    const b = ev.target.closest('[data-act]');
    if (!b || b.dataset.actFile) return;
    const act = b.dataset.act;
    if (act === 'theme') { state.settings.theme = state.settings.theme === 'sun' ? 'dark' : 'sun'; applyTheme(); db.kvSet('settings', state.settings); }
    else if (act === 'new-test') { const r = await newRecord(); state.rec = r; state.saveState = 'saved'; state.lastSaved = Date.now(); location.hash = `#/r/${r.id}/new`; }
    else if (act === 'dup') {
      const src = await db.get('records', b.dataset.id);
      const r = await newRecord(src); state.rec = r; toast(`${r.id} created from ${src.id}`); location.hash = `#/r/${r.id}/identify`;
    } else if (act === 'del-rec') {
      if (!confirm(`Delete ${b.dataset.id} and its photos? This cannot be undone.`)) return;
      const r = await db.get('records', b.dataset.id);
      for (const p of r?.photos || []) { await db.del('photos', p.id); forgetPhotoURL(p.id); }
      await db.del('records', b.dataset.id);
      if (state.rec?.id === b.dataset.id) state.rec = null;
      savedView();
    } else if (act === 'use-profile') {
      state.settings.activeProfileId = state.settings.activeProfileId === b.dataset.id ? null : b.dataset.id;
      await db.kvSet('settings', state.settings); render();
    } else if (act === 'add-profile') {
      const p = blankProfile(); state.profiles.push(p); await db.kvSet('profiles', state.profiles); location.hash = '#/equipment/' + p.id;
    } else if (act === 'del-profile') {
      if (!confirm('Delete this equipment profile? Past test records keep their own copy.')) return;
      state.profiles = state.profiles.filter((p) => p.id !== state.profile.id);
      if (state.settings.activeProfileId === state.profile.id) state.settings.activeProfileId = null;
      await db.kvSet('profiles', state.profiles); await db.kvSet('settings', state.settings); location.hash = '#/equipment';
    } else if (act === 'rec-profile') {
      const p = state.profiles.find((x) => x.id === b.dataset.id);
      state.rec.equipmentId = p.id; state.rec.equipment = structuredClone(p);
      state.settings.activeProfileId = p.id; db.kvSet('settings', state.settings);
      scheduleSave('rec'); keepScroll(render);
    } else if (act === 'gamma-sign') {
      const p = state.rec.panel; let v = String(p.gammaPct ?? '').trim();
      v = v.startsWith('-') ? v.slice(1) : '-' + v;
      p.gammaPct = v; p.gammaP = gammaFromPercent(v);
      scheduleSave('rec'); keepScroll(render);
      document.getElementById('gamma')?.focus();
    } else if (act === 'toggle-complete') {
      state.rec.status = state.rec.status === 'complete' ? 'draft' : 'complete';
      scheduleSave('rec'); keepScroll(render);
    } else if (act === 'print-sticker') printSticker();
    else if (act === 'pdf-sticker') pdfSticker();
    else if (act === 'print-report') printReport();
    else if (act === 'export-json') { await exportJSON(); }
    else if (act === 'export-csv') { await exportCSV(calcSettings()); }
    else if (act === 'delete-all') {
      const t = prompt('This deletes every record and photo on this device. Export a backup first.\n\nType DELETE to confirm.');
      if (t !== 'DELETE') return;
      await db.clear('records'); await db.clear('photos'); state.rec = null; toast('All records deleted.');
    }
  });
}

function keepScroll(fn) { const y = window.scrollY; fn(); window.scrollTo(0, y); }

// ---------- print / pdf ----------
function setPageStyle(css) {
  let s = document.getElementById('page-style');
  if (!s) { s = document.createElement('style'); s.id = 'page-style'; document.head.appendChild(s); }
  s.textContent = css;
}
function printRoot(html) {
  let root = document.getElementById('print-root');
  root.innerHTML = html;
  return root;
}
function currentSticker() {
  const r = state.rec; const a = analyse(r, calcSettings()); const vs = visualStatus(r.inspection);
  const d = stickerData(r, a, vs); const size = r.sticker.size || '100';
  const matrix = qrMatrix(qrSummary(r, d, r.sticker.includeSeller));
  return { d, size, matrix };
}
function printSticker() {
  const { d, size, matrix } = currentSticker();
  setPageStyle(`@page { size: ${size === '100' ? '100mm 50mm' : '70mm 35mm'}; margin: 0; } @media print { html, body { width: ${size === '100' ? '100mm' : '70mm'}; height: ${size === '100' ? '50mm' : '35mm'}; margin: 0; } }`);
  printRoot(stickerHTML(d, qrSVG(matrix), size));
  setTimeout(() => window.print(), 50);
}
function pdfSticker() {
  const { d, size, matrix } = currentSticker();
  try {
    const doc = stickerPDF(d, matrix, size);
    doc.save(`${d.id}-sticker-${size === '100' ? '100x50' : '70x35'}mm.pdf`);
  } catch (e) { console.error(e); toast('PDF could not be created.'); }
}
async function printReport() {
  setPageStyle('@page { size: A4; margin: 10mm; }');
  const root = printRoot(`<div class="report">${reportHTML(state.rec)}</div>`);
  for (const img of root.querySelectorAll('img[data-photo-src]')) { const u = await photoURL(img.dataset.photoSrc); if (u) img.src = u; }
  await Promise.all([...root.querySelectorAll('img')].map((i) => (i.complete ? null : new Promise((r) => { i.onload = i.onerror = r; }))));
  window.print();
}
window.addEventListener('afterprint', () => { document.getElementById('print-root').innerHTML = ''; });

init();
