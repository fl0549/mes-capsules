// The cap being added. Kept on disk too, so that a phone call or an update never loses it.
import { tx, setKV } from './db.js';

let current = null;
export const draft = () => current;

export function restoreDraft(settings) {
  const photo = settings.get('draftPhoto');
  current = photo ? { photo, fields: settings.get('draft') ?? {} } : null;
  return current;
}
export function startDraft(photo, fields = {}) {
  current = { photo, fields };
  return tx('kv', 'readwrite', (t) => {
    t.objectStore('kv').put({ key: 'draftPhoto', value: photo });
    t.objectStore('kv').put({ key: 'draft', value: fields });
  });
}
export function keepFields(fields) {
  if (!current) return Promise.resolve();
  current.fields = fields;
  return setKV('draft', fields);
}
export const forgetDraft = () => { current = null; };
export function dropDraft() {
  current = null;
  return tx('kv', 'readwrite', (t) => ['draft', 'draftPhoto'].forEach((k) => t.objectStore('kv').delete(k)));
}
