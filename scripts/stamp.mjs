// Run before publishing: gives the service worker a version derived from the shipped files.
// Fails if a precached file is missing, or if a script was forgotten in the list.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const sw = readFileSync(new URL('sw.js', root), 'utf8');
const files = [...sw.match(/const FILES = \[([\s\S]*?)\];/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
const scripts = readdirSync(new URL('js/', root), { recursive: true }).filter((f) => f.endsWith('.js')).map((f) => `js/${f}`);
const forgotten = scripts.filter((f) => !files.includes(f));
if (forgotten.length) throw new Error(`Missing from the precache list: ${forgotten.join(', ')}`);

const hash = createHash('sha256').update(sw.replace(/const VERSION = '.*';/, ''));
for (const f of files) hash.update(f).update(readFileSync(new URL(f === './' ? 'index.html' : f, root)));
const version = hash.digest('hex').slice(0, 10);
writeFileSync(new URL('sw.js', root), sw.replace(/const VERSION = '.*';/, `const VERSION = '${version}';`));
console.log(version);
