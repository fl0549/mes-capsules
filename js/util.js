export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

/** Clone a <template> and return its single root element. */
export function tpl(id) {
  return document.getElementById(id).content.firstElementChild.cloneNode(true);
}

/** Put text into [data-f=name] slots. Empty values hide their slot. Always textContent, never HTML. */
export function fill(root, values) {
  for (const [name, value] of Object.entries(values)) {
    for (const el of $$(`[data-f="${name}"]`, root)) {
      const empty = value === null || value === undefined || value === '';
      el.textContent = empty ? '' : String(value);
      el.hidden = empty;
    }
  }
  return root;
}

export function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  use.setAttribute('href', `#i-${name}`);
  svg.append(use);
  return svg;
}

/** Accent- and case-insensitive form used for search and for comparing names. */
export function norm(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function uid() {
  return [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export const plural = (n, one, many = `${one}s`) => `${n.toLocaleString('fr-FR')} ${n > 1 ? many : one}`;
export const euros = (n) =>
  n.toLocaleString('fr-FR', { style: 'currency', currency: 'EUR', minimumFractionDigits: Number.isInteger(n) ? 0 : 2 });
/** A price as typed in a field: 3.5 becomes "3,50". */
export const priceField = (n) => (n == null ? '' : (Number.isInteger(n) ? String(n) : n.toFixed(2)).replace('.', ','));
export const longDate = (t) =>
  new Date(t).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
export const megabytes = (bytes) =>
  `${Math.max(0.1, bytes / 1e6).toLocaleString('fr-FR', { maximumFractionDigits: bytes > 1e7 ? 0 : 1 })} Mo`;

export const isIOS =
  /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const isStandalone = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;

export const COLOURS = [
  ['or', 'Or'], ['argent', 'Argent'], ['blanc', 'Blanc'], ['creme', 'Crème'], ['jaune', 'Jaune'],
  ['orange', 'Orange'], ['rouge', 'Rouge'], ['bordeaux', 'Bordeaux'], ['rose', 'Rose'], ['violet', 'Violet'],
  ['bleu', 'Bleu'], ['vert', 'Vert'], ['marron', 'Marron'], ['noir', 'Noir'], ['multicolore', 'Multicolore'],
];
export const colourName = (key) => COLOURS.find(([k]) => k === key)?.[1] ?? '';

/** Turn storage errors into plain French. */
export function explain(error) {
  const name = error?.name ?? '';
  if (name === 'QuotaExceededError' || /quota/i.test(error?.message ?? '')) {
    return "Il n'y a plus assez de place sur cet appareil. Libérer un peu d'espace, puis réessayer.";
  }
  if (error?.friendly) return error.message;
  return "L'enregistrement n'a pas fonctionné. Rien n'a été modifié. Réessayer dans un instant.";
}

export function friendlyError(message) {
  const e = new Error(message);
  e.friendly = true;
  return e;
}
