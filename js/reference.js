// The reference catalogue. It can hold hundreds of thousands of entries, so it is never loaded
// whole: caps keep the few entries they need in memory, everything else goes through the key.
import { tx, get, getMany } from './db.js';
import { state, announce } from './store.js';
import { norm } from './util.js';
import { refKey, houseKey, numberKey } from './refkey.js';
import { pause } from './csv.js';

const PAGE = 4000;
const PUTS = 1500;

export const getRef = (key) => (key ? get('reference', key) : Promise.resolve(undefined));

const page = (range, n) =>
  tx('reference', 'readonly', (t) => { const r = t.objectStore('reference').getAll(range, n); return () => r.result; });

export const browse = (afterKey, n) => page(afterKey ? IDBKeyRange.lowerBound(afterKey, true) : null, n);

/** Catalogue houses that start with what was typed. Jumps from house to house along the key. */
export async function housesStartingWith(text, limit = 4) {
  const q = houseKey(text);
  if (!q) return [];
  const found = [];
  await tx('reference', 'readonly', (t) => {
    const req = t.objectStore('reference').openCursor(IDBKeyRange.bound(q, `${q}\uffff`));
    req.onsuccess = () => {
      const c = req.result;
      if (!c) return;
      found.push(c.value.maison);
      if (found.length < limit) c.continue(`${c.key.split('|')[0]}|\uffff`);
    };
  });
  return found;
}

/* ---- editions ---- */

const yearOf = (edition) => Number(/\b(1[89]|20)\d\d\b/.exec(edition ?? '')?.[0] ?? 0);
const same = (a, b) => a.cote === b.cote && a.edition === b.edition;

/** Combine an entry with new information. Returns null when nothing changes. */
export function revise(old, next, now = Date.now()) {
  if (!old) return { ...next, history: next.history ?? [], updatedAt: now };
  const out = { ...old, description: next.description || old.description };
  const incoming = { cote: next.cote, edition: next.edition || '' };
  const current = { cote: old.cote, edition: old.edition || '' };
  if (incoming.cote !== null && !same(incoming, current)) {
    const sameEdition = incoming.edition && incoming.edition === current.edition;
    const older = yearOf(incoming.edition) && yearOf(incoming.edition) < yearOf(current.edition) && current.cote !== null;
    if (older) {
      // An older book never replaces a newer cote, it only completes the history.
      if (!old.history.some((h) => same(h, incoming))) out.history = [...old.history, incoming];
    } else {
      if (current.cote !== null && !sameEdition) out.history = [current, ...old.history.filter((h) => !same(h, current))];
      out.cote = incoming.cote;
      out.edition = incoming.edition;
    }
  }
  if (out.description === old.description && same(out, old) && out.history === old.history) return null;
  out.updatedAt = now;
  return out;
}

/* ---- bulk work ---- */

/**
 * Walk sorted rows and the stored catalogue side by side, a page at a time.
 * `combine(old, row)` returns the row to write, or null to leave things as they are.
 */
export async function compare(rows, combine, onProgress = () => {}) {
  rows.sort((a, b) => (a.key < b.key ? -1 : 1));
  const write = [];
  let added = 0;
  let stored = [];
  let p = 0;
  let exhausted = false;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    while (!exhausted && (p >= stored.length || stored[stored.length - 1].key < row.key)) {
      stored = await page(IDBKeyRange.lowerBound(row.key), PAGE);
      p = 0;
      exhausted = !stored.length;
    }
    while (p < stored.length && stored[p].key < row.key) p++;
    const old = stored[p]?.key === row.key ? stored[p] : null;
    const next = combine(old, row);
    if (next) { write.push(next); if (!old) added += 1; }
    if (i % 5000 === 4999) { onProgress(i / rows.length); await pause(); }
  }
  return { write, added, updated: write.length - added, unchanged: rows.length - write.length };
}

/** Queue many puts inside an open transaction, a slice at a time so the screen stays alive. */
export function putAll(t, rows, onProgress = () => {}) {
  const store = t.objectStore('reference');
  let i = 0;
  const more = () => {
    const end = Math.min(rows.length, i + PUTS);
    let last;
    for (; i < end; i++) last = store.put(rows[i]);
    onProgress(rows.length ? i / rows.length : 1);
    if (last && i < rows.length) last.onsuccess = more;
  };
  more();
}

/** One transaction: either every row is written, or none. */
export async function writeCatalogue(rows, onProgress) {
  await tx('reference', 'readwrite', (t) => putAll(t, rows, onProgress));
  await catalogueChanged();
}

export async function catalogueChanged() {
  index = null;
  await loadCotes();
  announce();
}

export async function clearCatalogue() {
  await tx('reference', 'readwrite', (t) => { t.objectStore('reference').clear(); });
  await catalogueChanged();
}

export async function deleteRef(key) {
  await tx('reference', 'readwrite', (t) => { t.objectStore('reference').delete(key); });
  await catalogueChanged();
}

/** Save one entry by hand. Its key changes when the house or number does. */
export async function saveRef(entry, previousKey = null) {
  await tx('reference', 'readwrite', (t) => {
    if (previousKey && previousKey !== entry.key) t.objectStore('reference').delete(previousKey);
    t.objectStore('reference').put(entry);
  });
  await catalogueChanged();
}

export async function eachPage(visit) {
  let after = null;
  for (;;) {
    const rows = await browse(after, PAGE);
    if (!rows.length) return;
    await visit(rows);
    after = rows[rows.length - 1].key;
  }
}

/* ---- what the caps need ---- */

export const capKey = (cap) => refKey(cap.maison, cap.numero);

export async function loadCotes() {
  const keys = [...new Set([...state.caps.values()].map(capKey).filter(Boolean))];
  const cotes = new Map();
  for (let i = 0; i < keys.length; i += PAGE) {
    for (const row of await getMany('reference', keys.slice(i, i + PAGE))) if (row) cotes.set(row.key, row);
  }
  state.cotes = cotes;
  state.refCount = await tx('reference', 'readonly', (t) => { const r = t.objectStore('reference').count(); return () => r.result; });
}

/** Value of one cap: the hand-typed estimate first, then the catalogue. */
export function valueOf(cap) {
  if (cap.valeur != null) return { unit: cap.valeur, source: 'estimation' };
  const ref = state.cotes.get(capKey(cap));
  if (ref?.cote != null) return { unit: ref.cote, source: 'cote', edition: ref.edition };
  return { unit: null, source: null };
}

/** Totals in cents to stay exact. `count` says how many copies of each cap to include. */
export function totalValue(caps, count = (c) => c.quantite) {
  const out = { total: 0, estimated: 0, rated: 0, none: 0 };
  for (const c of caps) {
    const v = valueOf(c);
    if (v.unit === null) { out.none += 1; continue; }
    out.total += Math.round(v.unit * 100) * count(c);
    out[v.source === 'cote' ? 'rated' : 'estimated'] += 1;
  }
  out.total /= 100;
  return out;
}

/* ---- search: a compact text index, built the first time it is needed ---- */

let index = null;
export function searchIndex() {
  index ??= (async () => {
    const keys = [];
    const texts = [];
    await eachPage(async (rows) => {
      for (const r of rows) { keys.push(r.key); texts.push(`${r.key} ${norm(`${r.description} ${r.edition}`)}`); }
      await pause();
    });
    return { keys, texts };
  })();
  const mine = index;
  mine.catch(() => { if (index === mine) index = null; });
  return index;
}

export async function searchRefs(query) {
  const { keys, texts } = await searchIndex();
  const words = query.split(/\s+/).filter(Boolean).map((w) => ({ text: norm(w), number: numberKey(w) })).filter((w) => w.text || w.number);
  const exact = [];
  const rest = [];
  for (let i = 0; i < keys.length; i++) {
    let hit = true;
    let precise = false;
    for (const w of words) {
      const isNumber = w.number && keys[i].endsWith(`|${w.number}`);
      if (isNumber) precise = true;
      else if (!w.text || !texts[i].includes(w.text)) { hit = false; break; }
    }
    if (hit) (precise ? exact : rest).push(keys[i]);
  }
  return exact.concat(rest);
}
