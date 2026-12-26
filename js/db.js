// Thin IndexedDB layer. A write only resolves once its transaction has completed.
const NAME = 'mes-capsules';
const VERSION = 3;
let opening = null;

function open() {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(NAME, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const store of ['caps', 'collections', 'wanted', 'photos', 'thumbs']) {
        if (!db.objectStoreNames.contains(store)) db.createObjectStore(store, { keyPath: 'id' });
      }
      // The key of a reference entry is "maison|numero", normalised.
      for (const store of ['kv', 'reference']) {
        if (!db.objectStoreNames.contains(store)) db.createObjectStore(store, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      const forget = () => { opening = null; };
      db.onversionchange = () => { db.close(); forget(); };
      db.onclose = forget;
      resolve(db);
    };
    req.onerror = () => { opening = null; reject(req.error); };
  });
  return opening;
}

// iOS sometimes drops the database connection while the app is in the background.
const connectionLost = (e) =>
  e?.name === 'InvalidStateError' || (e?.name === 'UnknownError' && /lost|closed/i.test(e.message));

/**
 * Run `work(t)` inside one transaction. `work` must be synchronous in scheduling requests;
 * it may return a function, called after completion to produce the result.
 */
export async function tx(stores, mode, work, retry = true) {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const t = db.transaction(stores, mode, mode === 'readwrite' ? { durability: 'strict' } : undefined);
      let result;
      let failure = null;
      t.oncomplete = () => resolve(typeof result === 'function' ? result() : result);
      t.onabort = () => reject(failure ?? t.error ?? new Error('Transaction aborted'));
      t.onerror = (e) => { failure ??= e.target.error; };
      try {
        result = work(t);
      } catch (e) {
        failure = e;
        t.abort();
      }
    });
  } catch (e) {
    if (retry && connectionLost(e)) {
      opening = null;
      try { db.close(); } catch { /* already closed */ }
      return tx(stores, mode, work, false);
    }
    throw e;
  }
}

export const getAll = (store) =>
  tx(store, 'readonly', (t) => { const r = t.objectStore(store).getAll(); return () => r.result; });

export const get = (store, id) =>
  tx(store, 'readonly', (t) => { const r = t.objectStore(store).get(id); return () => r.result; });

export const getMany = (store, ids) =>
  tx(store, 'readonly', (t) => {
    const reqs = ids.map((id) => t.objectStore(store).get(id));
    return () => reqs.map((r) => r.result);
  });

export const setKV = (key, value) => tx('kv', 'readwrite', (t) => { t.objectStore('kv').put({ key, value }); });
export const getKV = async (key) => (await get('kv', key))?.value;
