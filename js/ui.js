// Small UI helpers: escaping, form fields, toasts, photo handling.
import { db } from './db.js';

export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const getPath = (obj, path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
export function setPath(obj, path, val) {
  const keys = path.split('.');
  let o = obj;
  keys.slice(0, -1).forEach((k) => { if (o[k] == null || typeof o[k] !== 'object') o[k] = {}; o = o[k]; });
  o[keys[keys.length - 1]] = val;
}

export const fmt = (v, dp = 0) => (v === null || v === undefined || !Number.isFinite(+v) ? '—' : (+v).toFixed(dp));

let uid = 0;
// Generic field. opts: { path, label, kind: 'num'|'text'|'url'|'textarea'|'select'|'date'|'datetime', unit, hint, unknown, options, placeholder }
export function field(rec, o) {
  const id = 'f' + (++uid);
  const val = getPath(rec, o.path) ?? '';
  const unkKey = o.unknown;
  const isUnk = unkKey ? !!getPath(rec, unkKey) : false;
  let input;
  const common = `id="${id}" data-path="${esc(o.path)}" ${o.placeholder ? `placeholder="${esc(o.placeholder)}"` : ''} ${isUnk ? 'disabled' : ''} ${o.describedby ? `aria-describedby="${o.describedby}"` : ''}`;
  if (o.kind === 'num') input = `<input ${common} type="text" inputmode="decimal" autocomplete="off" enterkeyhint="next" data-kind="num" value="${esc(val)}">`;
  else if (o.kind === 'textarea') input = `<textarea ${common}>${esc(val)}</textarea>`;
  else if (o.kind === 'select') input = `<select ${common}>${o.options.map(([v, l]) => `<option value="${esc(v)}" ${String(val) === String(v) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  else if (o.kind === 'date') input = `<input ${common} type="date" value="${esc(val)}">`;
  else if (o.kind === 'datetime') input = `<input ${common} type="datetime-local" value="${esc(val)}">`;
  else if (o.kind === 'url') input = `<input ${common} type="url" inputmode="url" autocomplete="off" value="${esc(val)}">`;
  else input = `<input ${common} type="text" autocomplete="off" ${o.autocap === false ? 'autocapitalize="off"' : ''} value="${esc(val)}">`;
  return `<div class="field ${isUnk ? 'is-unknown' : ''}">
    <label for="${id}">${esc(o.label)}</label>
    <div class="input-wrap">${input}${o.unit ? `<span class="unit">${esc(o.unit)}</span>` : ''}</div>
    ${o.hint ? `<span class="hint">${o.hint}</span>` : ''}
    ${unkKey ? `<label class="unk"><input type="checkbox" data-unknown="${esc(unkKey)}" ${isUnk ? 'checked' : ''}> Unknown</label>` : ''}
  </div>`;
}

export function check(rec, path, label) {
  const v = !!getPath(rec, path);
  return `<label class="check"><input type="checkbox" data-check="${esc(path)}" ${v ? 'checked' : ''}><span>${label}</span></label>`;
}

export function seg(path, value, options, aria) {
  return `<div class="seg" role="group" aria-label="${esc(aria)}">${options.map(([v, l]) =>
    `<button type="button" data-seg="${esc(path)}" data-v="${esc(v)}" aria-pressed="${String(value) === String(v)}">${esc(l)}</button>`).join('')}</div>`;
}

export function toast(msg, ms = 2200) {
  const t = document.createElement('div');
  t.className = 'toast'; t.setAttribute('role', 'status'); t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), ms);
}

export function figure(src, alt, caption) {
  return `<figure class="plate"><img src="${src}" alt="${esc(alt)}" loading="lazy" decoding="async"><figcaption>${caption}</figcaption></figure>`;
}

// ---- Photos --------------------------------------------------------------
const urlCache = new Map();
export async function photoURL(id) {
  if (urlCache.has(id)) return urlCache.get(id);
  const p = await db.get('photos', id);
  if (!p) return null;
  const u = URL.createObjectURL(p.blob);
  urlCache.set(id, u);
  return u;
}

export async function storePhoto(file) {
  const blob = await downscale(file, 1600, 0.82);
  const id = 'ph-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  await db.put('photos', { id, blob, type: blob.type, at: new Date().toISOString() });
  return id;
}

async function downscale(file, max, quality) {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale);
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    c.getContext('2d').drawImage(bmp, 0, 0, w, h);
    return await new Promise((res) => c.toBlob((b) => res(b || file), 'image/jpeg', quality));
  } catch {
    return file;
  }
}

export function photoStrip(rec, scope, label = 'Add photo') {
  const list = (rec.photos || []).filter((p) => p.scope === scope);
  return `<div class="photos" data-photo-strip="${esc(scope)}">
    ${list.map((p) => `<div class="thumb" data-photo-id="${esc(p.id)}"><img alt="${esc(p.tag || scope)} photo" data-photo-src="${esc(p.id)}"><span class="cap">${esc(p.tag || '')}</span><button type="button" data-photo-del="${esc(p.id)}" aria-label="Remove photo">×</button></div>`).join('')}
    <label class="addphoto"><input type="file" accept="image/*" capture="environment" data-photo-add="${esc(scope)}" data-photo-tag="${esc(label.replace(/^Add /, ''))}"><span aria-hidden="true" style="font-size:1.4rem">＋</span>${esc(label)}</label>
  </div>`;
}

export async function hydratePhotos(root) {
  for (const img of root.querySelectorAll('img[data-photo-src]')) {
    const u = await photoURL(img.dataset.photoSrc);
    if (u) img.src = u;
  }
}

export function forgetPhotoURL(id) {
  const u = urlCache.get(id);
  if (u) URL.revokeObjectURL(u);
  urlCache.delete(id);
}
