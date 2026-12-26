// Export everything to one ZIP, and bring it back without ever risking what is already there.
import { tx, getMany } from './db.js';
import { state, load } from './store.js';
import { ZipWriter, ZipReader } from './zip.js';
import { COLOURS, friendlyError, norm, uid } from './util.js';
import { refKey } from './refkey.js';
import { pause } from './csv.js';
import { eachPage, compare, putAll, catalogueChanged } from './reference.js';

const FORMAT = 'mes-capsules';
const MAX_PHOTO = 2e7;
const MAX_JSON = 1e8;
const MAX_CATALOGUE = 4e8;
const CATALOGUE = 'referentiel.jsonl'; // one entry per line, since format version 3
const BATCH = 12;

export async function exportAll(onProgress = () => {}) {
  const exportedAt = Date.now();
  const caps = [...state.caps.values()];
  const wanted = [...state.wanted.values()];
  const doc = { format: FORMAT, version: 3, exportedAt, referenceCount: state.refCount, collections: [...state.collections.values()], caps, wanted };
  const ids = [...caps, ...wanted].map((r) => r.photoId).filter(Boolean);
  const zip = new ZipWriter();
  zip.add('collection.json', new TextEncoder().encode(JSON.stringify(doc)));
  const lines = [];
  let entries = 0;
  await eachPage(async (rows) => {
    lines.push(rows.map((r) => `${JSON.stringify(r)}\n`).join(''));
    entries += rows.length;
    await pause();
  });
  if (entries !== doc.referenceCount) throw friendlyError('Le référentiel a changé pendant la préparation. Recommencer.');
  zip.add(CATALOGUE, await new Blob(lines).arrayBuffer());
  zip.flush();
  for (let i = 0; i < ids.length; i += BATCH) {
    const some = ids.slice(i, i + BATCH);
    const [photos, thumbs] = await Promise.all([getMany('photos', some), getMany('thumbs', some)]);
    some.forEach((id, j) => {
      if (!photos[j] || !thumbs[j]) throw friendlyError('La collection a changé pendant la préparation. Recommencer.');
      zip.add(`photos/${id}.jpg`, photos[j].data);
      zip.add(`miniatures/${id}.jpg`, thumbs[j].data);
    });
    zip.flush();
    onProgress(Math.min(1, (i + BATCH) / ids.length));
  }
  const day = new Date(exportedAt);
  const stamp = [day.getFullYear(), day.getMonth() + 1, day.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
  const blob = zip.finish('application/zip');
  return { exportedAt, file: new File([blob], `mes-capsules-${stamp}.zip`, { type: 'application/zip' }) };
}

/* ---- validation: every row is rebuilt field by field, nothing is copied blindly ---- */

const bad = () => { throw friendlyError('Ce fichier de sauvegarde contient des informations illisibles.'); };
const str = (v, max) => (v === undefined || v === null ? '' : typeof v === 'string' && v.length <= max ? v : bad());
const id = (v) => (typeof v === 'string' && /^[\w-]{1,64}$/.test(v) ? v : bad());
const num = (v, min, max) => (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : bad());
const int = (v, min, max) => (Number.isInteger(v) ? num(v, min, max) : bad());
const maybe = (v, check) => (v === undefined || v === null ? null : check(v));
const time = (v) => int(v, 0, 8e15);
const list = (v) => (Array.isArray(v) ? v : bad());
const row = (v) => (v && typeof v === 'object' ? v : bad());
const year = (v) => maybe(v, (n) => int(n, 1000, 3000));
const unique = (rows) => (new Set(rows.map((r) => r.id)).size === rows.length ? rows : bad());

function clean(doc) {
  row(doc);
  if (doc.format !== FORMAT) throw friendlyError("Ce fichier n'est pas une sauvegarde de Mes Capsules.");
  if (![1, 2, 3].includes(doc.version)) throw friendlyError("Cette sauvegarde vient d'une version plus récente de l'application.");
  const base = (r) => ({ id: id(row(r).id), createdAt: time(r.createdAt), updatedAt: time(r.updatedAt) });
  const collections = unique(list(doc.collections).map((r) => ({ ...base(r), nom: str(r.nom, 200) || bad() })));
  const known = new Set(collections.map((c) => c.id));
  const caps = unique(list(doc.caps).map((r) => ({
    ...base(r),
    maison: str(r.maison, 500), numero: str(r.numero, 200), nom: str(r.nom, 1000), annee: year(r.annee),
    couleur: r.couleur && !COLOURS.some(([k]) => k === r.couleur) ? bad() : r.couleur || '',
    collections: [...new Set(list(r.collections).map(id))].filter((c) => known.has(c)),
    quantite: int(r.quantite, 1, 99999), valeur: maybe(r.valeur, (n) => num(n, 0, 1e9)),
    notes: str(r.notes, 20000), photoId: id(r.photoId), wantedId: maybe(r.wantedId, id),
  })));
  const wanted = unique(list(doc.wanted).map((r) => ({
    ...base(r), maison: str(r.maison, 500), nom: str(r.nom, 1000), annee: year(r.annee),
    notes: str(r.notes, 20000), photoId: maybe(r.photoId, id),
  })));
  // Files before version 3 carry no catalogue: null means "says nothing about it".
  const referenceCount = doc.version < 3 ? null : int(doc.referenceCount, 0, 1e7);
  return { exportedAt: time(doc.exportedAt), collections, caps, wanted, referenceCount };
}

const euroValue = (v) => maybe(v, (n) => num(n, 0, 1e9));
function cleanRef(r) {
  row(r);
  const maison = str(r.maison, 500);
  const numero = str(r.numero, 200);
  return {
    key: refKey(maison, numero) || bad(), maison, numero, description: str(r.description, 2000),
    cote: euroValue(r.cote), edition: str(r.edition, 200),
    history: list(r.history).map((h) => ({ cote: euroValue(row(h).cote) ?? bad(), edition: str(h.edition, 200) })),
    updatedAt: time(r.updatedAt),
  };
}

async function readCatalogue(bytes, expected) {
  const rows = [];
  const seen = new Set();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let rest = '';
  const STEP = 1 << 20;
  for (let at = 0; at < bytes.byteLength; at += STEP) {
    let lines;
    try {
      const piece = new Uint8Array(bytes, at, Math.min(STEP, bytes.byteLength - at));
      lines = (rest + decoder.decode(piece, { stream: true })).split('\n');
      rest = lines.pop();
      lines = lines.map((l) => JSON.parse(l));
    } catch { bad(); }
    for (const l of lines) {
      const r = cleanRef(l);
      if (seen.has(r.key)) bad();
      seen.add(r.key);
      rows.push(r);
    }
    await pause();
  }
  if (rest || rows.length !== expected) bad();
  return rows;
}

const isJpeg = (buf) => {
  const b = new Uint8Array(buf);
  return b.length > 100 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
};

/** Read and check the whole file. Writes nothing. */
export async function readBackup(file, onProgress = () => {}) {
  const zip = await ZipReader.open(file);
  // A file unzipped and zipped again by hand may have gained a top folder.
  const main = [...zip.entries.keys()].find((n) => /(^|\/)collection\.json$/.test(n) && !n.startsWith('__MACOSX'));
  if (!main) throw friendlyError("Ce fichier n'est pas une sauvegarde de Mes Capsules.");
  const prefix = main.slice(0, -'collection.json'.length);
  let doc;
  try {
    doc = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await zip.read(main, MAX_JSON)));
  } catch (e) {
    throw e.friendly ? e : friendlyError('Ce fichier est abîmé ou incomplet.');
  }
  const data = clean(doc);
  data.reference = data.referenceCount === null
    ? null
    : await readCatalogue(await zip.read(`${prefix}${CATALOGUE}`, MAX_CATALOGUE), data.referenceCount);
  const photo = async (photoId) => ({
    full: await zip.read(`${prefix}photos/${photoId}.jpg`, MAX_PHOTO),
    thumb: await zip.read(`${prefix}miniatures/${photoId}.jpg`, MAX_PHOTO),
  });
  const ids = [...data.caps, ...data.wanted].map((r) => r.photoId).filter(Boolean);
  if (new Set(ids).size !== ids.length) bad();
  for (let i = 0; i < ids.length; i++) {
    const p = await photo(ids[i]);
    if (!isJpeg(p.full) || !isJpeg(p.thumb)) throw friendlyError('Une photo de ce fichier est abîmée.');
    if (i % 10 === 0) onProgress(i / ids.length);
  }
  onProgress(1);
  return { ...data, photo };
}

/* ---- import ----
 * Photos go in first, in small batches, under new ids that nothing refers to yet.
 * One last transaction then switches the collection over. If anything fails before it
 * completes, the current collection is exactly as it was. */

export async function importBackup(backup, mode, onProgress = () => {}) {
  const plan = mode === 'replace' ? planReplace(backup) : planMerge(backup);
  const refs = !backup.reference ? [] : mode === 'replace' ? backup.reference
    : (await compare(backup.reference, (old, r) => (!old || old.updatedAt < r.updatedAt ? r : null))).write;
  const rows = [...plan.caps, ...plan.wanted].filter((r) => r.photoId);
  const staged = new Map(rows.map((r) => [r.photoId, uid()]));
  const jobs = [...staged];
  try {
    await tx('kv', 'readwrite', (t) => { t.objectStore('kv').put({ key: 'staging', value: { at: Date.now(), ids: [...staged.values()] } }); });
    for (let i = 0; i < jobs.length; i += BATCH) {
      const some = await Promise.all(jobs.slice(i, i + BATCH).map(async ([from, to]) => ({ to, ...(await backup.photo(from)) })));
      await tx(['photos', 'thumbs'], 'readwrite', (t) => {
        for (const p of some) {
          t.objectStore('photos').put({ id: p.to, mime: 'image/jpeg', data: p.full });
          t.objectStore('thumbs').put({ id: p.to, mime: 'image/jpeg', data: p.thumb });
        }
      });
      onProgress(Math.min(1, (i + BATCH) / jobs.length));
    }
    await tx(['caps', 'collections', 'wanted', 'photos', 'thumbs', 'kv', 'reference'], 'readwrite', (t) => {
      if (mode === 'replace') ['caps', 'collections', 'wanted'].forEach((s) => t.objectStore(s).clear());
      const put = (store, r) => t.objectStore(store).put(r.photoId ? { ...r, photoId: staged.get(r.photoId) } : r);
      plan.collections.forEach((r) => put('collections', r));
      plan.caps.forEach((r) => put('caps', r));
      plan.wanted.forEach((r) => put('wanted', r));
      for (const old of plan.dropPhotos) {
        t.objectStore('photos').delete(old);
        t.objectStore('thumbs').delete(old);
      }
      if (mode === 'replace') t.objectStore('kv').put({ key: 'lastBackupAt', value: backup.exportedAt });
      t.objectStore('kv').delete('staging');
      if (mode === 'replace' && backup.reference) t.objectStore('reference').clear();
      putAll(t, refs);
    });
  } catch (e) {
    await dropStaged([...staged.values()]).catch(() => {});
    throw e;
  }
  await load();
  await catalogueChanged();
  return plan;
}

const photosOf = (rows) => rows.map((r) => r.photoId).filter(Boolean);

function planReplace(b) {
  const dropPhotos = photosOf([...state.caps.values(), ...state.wanted.values()]);
  return { collections: b.collections, caps: b.caps, wanted: b.wanted, dropPhotos, added: b.caps.length };
}

/** Merge adds what is missing. For an item present on both sides, the most recent version wins. */
function planMerge(b) {
  const sameName = new Map([...state.collections.values()].map((c) => [norm(c.nom), c.id]));
  const remap = new Map();
  const collections = [];
  for (const c of b.collections) {
    const target = state.collections.has(c.id) ? c.id : sameName.get(norm(c.nom));
    remap.set(c.id, target ?? c.id);
    if (!target) collections.push(c);
  }
  const newer = (r, map) => !map.has(r.id) || map.get(r.id).updatedAt < r.updatedAt;
  const caps = b.caps
    .filter((r) => newer(r, state.caps))
    .map((r) => ({ ...r, collections: [...new Set(r.collections.map((c) => remap.get(c)))] }));
  const found = new Set([...state.caps.values(), ...b.caps].map((c) => c.wantedId).filter(Boolean));
  const wanted = b.wanted.filter((r) => newer(r, state.wanted) && !found.has(r.id));
  const dropPhotos = photosOf([...caps.map((r) => state.caps.get(r.id)), ...wanted.map((r) => state.wanted.get(r.id))].filter(Boolean));
  return { collections, caps, wanted, dropPhotos, added: caps.filter((r) => !state.caps.has(r.id)).length };
}

const dropStaged = (ids) =>
  tx(['photos', 'thumbs', 'kv'], 'readwrite', (t) => {
    ids.forEach((x) => { t.objectStore('photos').delete(x); t.objectStore('thumbs').delete(x); });
    t.objectStore('kv').delete('staging');
  });

/** Photos left behind by an import that was cut short (app closed halfway) are swept at the next start. */
export async function sweepStaging(marker) {
  if (marker && Date.now() - marker.at > 6e5) await dropStaged(marker.ids).catch(() => {});
}
