// App state: metadata lives in memory, image bytes stay in IndexedDB until they are shown.
import { tx, getAll, setKV } from './db.js';
import { norm, uid } from './util.js';
import { loadCotes, valueOf, catalogueChanged } from './reference.js';

export const state = { caps: new Map(), collections: new Map(), wanted: new Map(), lastBackupAt: null, snoozeUntil: 0,
  cotes: new Map(), refCount: 0 }; // cotes: only the catalogue entries that caps refer to

const channel = 'BroadcastChannel' in window ? new BroadcastChannel('mes-capsules') : null;
let onExternalChange = () => {};
export const whenChangedElsewhere = (fn) => { onExternalChange = fn; };
if (channel) channel.onmessage = async () => { await load(); onExternalChange(); };
export const announce = () => channel?.postMessage('changed');

const byId = (rows) => new Map(rows.map((r) => [r.id, r]));

export async function load() {
  const [caps, collections, wanted, kv] = await Promise.all(['caps', 'collections', 'wanted', 'kv'].map(getAll));
  state.caps = byId(caps);
  state.collections = byId(collections);
  state.wanted = byId(wanted);
  const settings = new Map(kv.map((r) => [r.key, r.value]));
  state.lastBackupAt = settings.get('lastBackupAt') ?? null;
  state.snoozeUntil = settings.get('snoozeUntil') ?? 0;
  await loadCotes();
  return settings;
}

const putPhoto = (t, id, photo) => {
  t.objectStore('photos').put({ id, mime: photo.mime, data: photo.full });
  t.objectStore('thumbs').put({ id, mime: photo.mime, data: photo.thumb });
};
const dropPhoto = (t, id) => {
  if (!id) return;
  t.objectStore('photos').delete(id);
  t.objectStore('thumbs').delete(id);
};

/** Create or update a cap, its photo, and the clean-up that goes with it, all in one transaction. */
export async function saveCap(fields, { photo = null, clearDraft = false, reference = null } = {}) {
  const now = Date.now();
  const before = fields.id ? state.caps.get(fields.id) : null;
  const cap = { ...before, ...fields, id: before?.id ?? uid(), createdAt: before?.createdAt ?? now, updatedAt: now };
  const found = !before && cap.wantedId ? state.wanted.get(cap.wantedId) : null;
  if (photo) cap.photoId = uid();
  await tx(['caps', 'wanted', 'photos', 'thumbs', 'kv', 'reference'], 'readwrite', (t) => {
    if (reference) t.objectStore('reference').put(reference);
    if (photo) {
      putPhoto(t, cap.photoId, photo);
      dropPhoto(t, before?.photoId);
    }
    t.objectStore('caps').put(cap);
    if (found) {
      t.objectStore('wanted').delete(found.id);
      dropPhoto(t, found.photoId);
    }
    if (clearDraft) ['draft', 'draftPhoto'].forEach((k) => t.objectStore('kv').delete(k));
  });
  state.caps.set(cap.id, cap);
  if (found) state.wanted.delete(found.id);
  if (reference) await catalogueChanged();
  else await loadCotes();
  announce();
  return cap;
}

export async function deleteCap(id) {
  const cap = state.caps.get(id);
  await tx(['caps', 'photos', 'thumbs'], 'readwrite', (t) => {
    t.objectStore('caps').delete(id);
    dropPhoto(t, cap.photoId);
  });
  state.caps.delete(id);
  announce();
}

export async function saveWanted(fields, photo) {
  const now = Date.now();
  const before = fields.id ? state.wanted.get(fields.id) : null;
  const item = { ...before, ...fields, id: before?.id ?? uid(), createdAt: before?.createdAt ?? now, updatedAt: now };
  if (photo) item.photoId = uid();
  await tx(['wanted', 'photos', 'thumbs'], 'readwrite', (t) => {
    if (photo) {
      putPhoto(t, item.photoId, photo);
      dropPhoto(t, before?.photoId);
    }
    t.objectStore('wanted').put(item);
  });
  state.wanted.set(item.id, item);
  announce();
  return item;
}

export async function deleteWanted(id) {
  const item = state.wanted.get(id);
  await tx(['wanted', 'photos', 'thumbs'], 'readwrite', (t) => {
    t.objectStore('wanted').delete(id);
    dropPhoto(t, item.photoId);
  });
  state.wanted.delete(id);
  announce();
}

export async function saveCollection(nom, id = null) {
  const now = Date.now();
  const before = id ? state.collections.get(id) : null;
  const row = { ...before, id: id ?? uid(), nom, createdAt: before?.createdAt ?? now, updatedAt: now };
  await tx('collections', 'readwrite', (t) => { t.objectStore('collections').put(row); });
  state.collections.set(row.id, row);
  announce();
  return row;
}

export const collectionNamed = (nom) => [...state.collections.values()].find((c) => norm(c.nom) === norm(nom));

/** Write new versions of several caps (and optionally drop a collection) atomically. */
async function updateCaps(changed, removeCollectionId = null) {
  await tx(['caps', 'collections'], 'readwrite', (t) => {
    changed.forEach((c) => t.objectStore('caps').put(c));
    if (removeCollectionId) t.objectStore('collections').delete(removeCollectionId);
  });
  changed.forEach((c) => state.caps.set(c.id, c));
  if (removeCollectionId) state.collections.delete(removeCollectionId);
  announce();
}

export function deleteCollection(id) {
  const now = Date.now();
  const changed = capsIn(id).map((c) => ({ ...c, collections: c.collections.filter((x) => x !== id), updatedAt: now }));
  return updateCaps(changed, id);
}

export function setCollectionMembers(id, members) {
  const now = Date.now();
  const changed = [];
  for (const c of state.caps.values()) {
    const has = c.collections.includes(id);
    if (has === members.has(c.id)) continue;
    changed.push({ ...c, updatedAt: now, collections: has ? c.collections.filter((x) => x !== id) : [...c.collections, id] });
  }
  return updateCaps(changed);
}

export const capsIn = (id) => [...state.caps.values()].filter((c) => c.collections.includes(id));
export const sortedCollections = () =>
  [...state.collections.values()].sort((a, b) => a.nom.localeCompare(b.nom, 'fr', { sensitivity: 'base' }));
export const doubles = () => [...state.caps.values()].filter((c) => c.quantite > 1).sort(COMPARE.maison);

const text = (a, b) => (!a && !b ? 0 : !a ? 1 : !b ? -1 : a.localeCompare(b, 'fr', { sensitivity: 'base', numeric: true }));
const numDesc = (a, b) => (a == null && b == null ? 0 : a == null ? 1 : b == null ? -1 : b - a);
const recent = (a, b) => b.createdAt - a.createdAt || (a.id < b.id ? -1 : 1);
export const COMPARE = {
  recent,
  maison: (a, b) => text(a.maison, b.maison) || text(a.nom, b.nom) || recent(a, b),
  annee: (a, b) => numDesc(a.annee, b.annee) || text(a.maison, b.maison) || recent(a, b),
  valeur: (a, b) => numDesc(valueOf(a).unit, valueOf(b).unit) || text(a.maison, b.maison) || recent(a, b),
};

/** Group caps by house, ignoring accents and case, shown under the most used spelling. */
export function houses() {
  const groups = new Map();
  for (const c of state.caps.values()) {
    const key = norm(c.maison);
    if (!key) continue;
    const g = groups.get(key) ?? { spellings: new Map(), count: 0 };
    g.count += 1;
    g.spellings.set(c.maison, (g.spellings.get(c.maison) ?? 0) + 1);
    groups.set(key, g);
  }
  return [...groups.entries()]
    .map(([key, g]) => ({ key, count: g.count, nom: [...g.spellings].sort((a, b) => b[1] - a[1])[0][0] }))
    .sort((a, b) => b.count - a.count || a.nom.localeCompare(b.nom, 'fr'));
}

const DAY = 864e5;
export const pendingBackup = () => {
  const since = state.lastBackupAt ?? 0;
  return [...state.caps.values()].filter((c) => c.updatedAt > since).length;
};
export function backupReminderDue(now = Date.now()) {
  const pending = pendingBackup();
  if (!pending || now < state.snoozeUntil) return false;
  if (state.lastBackupAt) return now - state.lastBackupAt > 14 * DAY || pending >= 25;
  const first = Math.min(...[...state.caps.values()].map((c) => c.createdAt));
  return pending >= 10 || now - first > 3 * DAY;
}
export async function snoozeReminder() {
  const until = Date.now() + 7 * DAY;
  await setKV('snoozeUntil', until);
  state.snoozeUntil = until;
}
export async function markBackup(at) {
  await setKV('lastBackupAt', at);
  state.lastBackupAt = at;
}
