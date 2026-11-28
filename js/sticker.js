// Sticker rendering (HTML at true mm size), QR summary and PDF output.
import { esc, fmt } from './ui.js';
import { SAFETY_LABEL } from './calc.js';

const qrcode = () => window.qrcode; // vendored global (vendor/qrcode.js)

export function stickerData(rec, a, vis) {
  const p = rec.panel || {};
  const make = [p.manufacturer, p.model].filter(Boolean).join(' ') || 'Unknown make/model';
  const date = (rec.measurement?.datetime || rec.createdAt || '').slice(0, 10);
  const safety = rec.safety?.status && rec.safety.status !== 'not_tested' ? 'RECORDED SEPARATELY' : 'NOT TESTED';
  return {
    id: rec.id,
    date,
    make,
    serial: p.unknown?.serial ? '' : (p.serial || ''),
    rated: a.rated !== null ? fmt(a.rated, 0) + ' W' : 'Unknown',
    est: a.estimate !== null ? fmt(a.estimate, 0) + ' W' : 'Unavailable',
    pct: a.pct !== null ? fmt(a.pct, 1) + ' %' : 'Unavailable',
    live: a.livePmax !== null ? fmt(a.livePmax, 1) + ' W' : '—',
    visual: vis.label.toUpperCase(),
    safety,
    safetyDetail: SAFETY_LABEL[rec.safety?.status || 'not_tested'],
  };
}

// Compact, offline QR payload. Seller details only if explicitly chosen.
export function qrSummary(rec, d, includeSeller) {
  const parts = [
    'PANELPROOF', d.id, d.date, d.make.slice(0, 40),
    d.serial ? 'SN ' + d.serial : 'SN -',
    'RATED ' + d.rated, 'EST REF ' + d.est, 'PCT ' + d.pct, 'LIVE ' + d.live,
    'VISUAL ' + d.visual, 'SAFETY ' + d.safety, 'FIELD ESTIMATE ONLY',
  ];
  if (includeSeller && rec.seller?.name) parts.push('SELLER ' + rec.seller.name.slice(0, 40));
  return parts.join('|');
}

export function qrMatrix(text) {
  const q = qrcode()(0, 'M');
  q.addData(text);
  q.make();
  const n = q.getModuleCount();
  const m = [];
  for (let r = 0; r < n; r++) { const row = []; for (let c = 0; c < n; c++) row.push(q.isDark(r, c)); m.push(row); }
  return m;
}

export function qrSVG(matrix) {
  const n = matrix.length;
  let path = '';
  matrix.forEach((row, r) => row.forEach((d, c) => { if (d) path += `M${c} ${r}h1v1h-1z`; }));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-2 -2 ${n + 4} ${n + 4}" shape-rendering="crispEdges" role="img" aria-label="QR code with record summary"><rect x="-2" y="-2" width="${n + 4}" height="${n + 4}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
}

export function stickerHTML(d, qrsvg, size = '100') {
  const rows = size === '100'
    ? [
      ['Make/model', d.make], ['Serial', d.serial || '—'], ['Rated power', d.rated],
      ['Est. ref-condition power', d.est, true], ['Est. rated output', d.pct, true], ['Live Pmax', d.live],
      ['Visual inspection', d.visual], ['Safety status', d.safety, true],
    ]
    : [
      ['Model', d.make], ['SN', d.serial || '—'], ['Rated', d.rated], ['Est. ref power', d.est, true],
      ['Est. output', d.pct, true], ['Live Pmax', d.live], ['Visual', d.visual], ['Safety', d.safety, true],
    ];
  return `<div class="sticker s${size}" role="img" aria-label="Test sticker ${esc(d.id)}">
    <div class="st-main">
      <div class="st-head"><span class="st-brand">PANELPROOF</span><span class="st-date">TESTED ${esc(d.date)}</span></div>
      <div class="st-rows">${rows.map(([k, v, em]) => `<span class="k">${esc(k)}</span><span class="v ${em ? 'em' : ''}">${esc(v)}</span>`).join('')}</div>
    </div>
    <div class="st-side"><div class="st-qr">${qrsvg}</div><div class="st-id">${esc(d.id)}</div></div>
    <div class="st-disc">Field estimate only — not a certified STC test or safety certificate.</div>
  </div>`;
}

// Vector PDF at true physical size using jsPDF.
export function stickerPDF(d, matrix, size = '100') {
  const { jsPDF } = window.jspdf;
  const W = size === '100' ? 100 : 70, H = size === '100' ? 50 : 35;
  const k = W / 100; // scale factor
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: [W, H] });
  const pad = 3 * k;
  const qrSize = 22 * k;
  const qrX = W - pad - qrSize;
  doc.setTextColor(0);
  doc.setFont('helvetica', 'bold'); doc.setFontSize(10 * k);
  doc.text('PANELPROOF', pad, pad + 3.2 * k);
  doc.setFontSize(7.5 * k);
  doc.text('TESTED ' + d.date, qrX - 2 * k, pad + 3.2 * k, { align: 'right' });
  doc.setLineWidth(0.5 * k); doc.line(pad, pad + 4.6 * k, qrX - 2 * k, pad + 4.6 * k);
  const rows = [
    ['Make/model', d.make], ['Serial', d.serial || '—'], ['Rated power', d.rated],
    ['Est. ref-condition power', d.est, 1], ['Est. rated output', d.pct, 1], ['Live Pmax', d.live],
    ['Visual inspection', d.visual], ['Safety status', d.safety, 1],
  ];
  let y = pad + 8 * k;
  const keyW = 30 * k;
  const maxValW = qrX - 2 * k - (pad + keyW);
  rows.forEach(([key, val, em]) => {
    doc.setFont('helvetica', 'normal'); doc.setFontSize(6.8 * k);
    doc.text(key, pad, y);
    doc.setFont('helvetica', 'bold');
    let v = String(val);
    while (doc.getTextWidth(v) > maxValW && v.length > 4) v = v.slice(0, -2);
    if (v !== String(val)) v = v.slice(0, -1) + '…';
    doc.text(v, pad + keyW, y);
    y += 3.25 * k;
  });
  // QR
  const n = matrix.length;
  const cell = qrSize / (n + 4);
  matrix.forEach((row, r) => row.forEach((dark, c) => { if (dark) doc.rect(qrX + (c + 2) * cell, pad + (r + 2) * cell, cell, cell, 'F'); }));
  doc.setFont('helvetica', 'bold'); doc.setFontSize(6.5 * k);
  doc.text(d.id, qrX + qrSize / 2, pad + qrSize + 3 * k, { align: 'center' });
  // disclaimer
  doc.setLineWidth(0.3 * k); doc.line(pad, H - 5 * k, W - pad, H - 5 * k);
  doc.setFontSize(5.6 * k);
  doc.text('Field estimate only — not a certified STC test or safety certificate.', pad, H - 2.4 * k);
  return doc;
}
