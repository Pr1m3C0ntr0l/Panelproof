// Export / import of local data. Files are created on the device; nothing is uploaded.
import { db } from './db.js';
import { analyse, visualStatus, CONFIDENCE_LABEL, SAFETY_LABEL } from './calc.js';

function download(name, blob) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

const blobToDataURL = (b) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(b); });
const dataURLToBlob = async (u) => (await fetch(u)).blob();
const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');

export async function exportJSON() {
  const [records, photos, kv] = await Promise.all([db.getAll('records'), db.getAll('photos'), db.getAll('kv')]);
  const out = {
    app: 'PanelProof', format: 1, exportedAt: new Date().toISOString(),
    kv, records,
    photos: await Promise.all(photos.map(async (p) => ({ id: p.id, at: p.at, dataUrl: await blobToDataURL(p.blob) }))),
  };
  download(`panelproof-backup-${stamp()}.json`, new Blob([JSON.stringify(out)], { type: 'application/json' }));
}

export async function importJSON(file) {
  const data = JSON.parse(await file.text());
  if (data.app !== 'PanelProof' || !Array.isArray(data.records)) throw new Error('Not a PanelProof backup');
  let n = 0;
  for (const p of data.photos || []) {
    if (!(await db.get('photos', p.id))) await db.put('photos', { id: p.id, at: p.at, blob: await dataURLToBlob(p.dataUrl) });
  }
  for (const r of data.records) {
    const cur = await db.get('records', r.id);
    if (!cur || (r.updatedAt || '') > (cur.updatedAt || '')) { await db.put('records', r); n++; }
  }
  for (const item of data.kv || []) {
    if (item.k.startsWith('counter-')) {
      const cur = await db.kvGet(item.k, 0);
      await db.kvSet(item.k, Math.max(cur, item.v));
    } else if (item.k === 'profiles') {
      const cur = (await db.kvGet('profiles', [])) || [];
      const ids = new Set(cur.map((p) => p.id));
      await db.kvSet('profiles', [...cur, ...item.v.filter((p) => !ids.has(p.id))]);
    }
  }
  // Make sure the ID counter is past any imported record IDs
  for (const r of data.records) {
    const m = /^PP-(\d{4})-(\d+)$/.exec(r.id);
    if (m) { const k = 'counter-' + m[1]; const cur = await db.kvGet(k, 0); if (+m[2] > cur) await db.kvSet(k, +m[2]); }
  }
  return n;
}

const csvCell = (v) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};

export async function exportCSV(settings) {
  const recs = await db.getAll('records');
  const head = ['record_id', 'status', 'tested_at', 'lot', 'manufacturer', 'model', 'serial', 'rated_pmax_w', 'rated_voc_v', 'rated_isc_a', 'gamma_p_per_c',
    'irradiance_w_m2', 'panel_temp_c', 'live_pmax_w', 'est_ref_condition_power_w', 'pct_of_rated', 'confidence', 'confidence_reasons',
    'visual_inspection', 'safety_status', 'price_aud', 'price_per_est_w'];
  const rows = recs.sort((a, b) => a.id.localeCompare(b.id)).map((r) => {
    const a = analyse(r, settings); const v = visualStatus(r.inspection || {}); const p = r.panel || {};
    const u = (k) => (p.unknown?.[k] ? 'Unknown' : p[k] ?? '');
    const price = parseFloat(r.price);
    return [r.id, r.status, r.measurement?.datetime || '', r.lot || '', u('manufacturer'), u('model'), u('serial'), u('pmax'), u('voc'), u('isc'), p.unknown?.gammaP ? 'Unknown' : p.gammaP ?? '',
      a.irr?.toFixed(0) ?? '', a.temp?.toFixed(1) ?? '', a.livePmax ?? '', a.estimate?.toFixed(1) ?? '', a.pct?.toFixed(1) ?? '', CONFIDENCE_LABEL[a.confidence], a.reasons.join(' '),
      v.label, SAFETY_LABEL[r.safety?.status || 'not_tested'], Number.isFinite(price) ? price : '', Number.isFinite(price) && a.estimate ? (price / a.estimate).toFixed(3) : ''];
  });
  const csv = [head, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n');
  download(`panelproof-results-${stamp()}.csv`, new Blob(['﻿' + csv], { type: 'text/csv' }));
}
