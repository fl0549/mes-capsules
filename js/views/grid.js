// The binder: pages of twelve wells. A page only exists in the DOM while it is near the screen.
import { tpl, fill, plural } from '../util.js';
import { PhotoScope } from '../photos.js';

const PER_SHEET = 12;

export const capTitle = (c) => c.maison || c.nom || 'Sans nom';
export const capLabel = (c) => [c.maison, c.numero && `n° ${c.numero}`, c.nom, c.annee].filter(Boolean).join(', ') || 'Capsule sans nom';

function cell(cap, selection) {
  const el = tpl('t-cell');
  const many = cap.quantite > 1;
  fill(el, { name: capTitle(cap), sub: cap.annee ?? (cap.maison ? cap.nom : ''), badge: many ? `×${cap.quantite}` : '' });
  el.setAttribute('aria-label', capLabel(cap) + (many ? `, ${plural(cap.quantite, 'exemplaire')}` : ''));
  if (selection) {
    el.setAttribute('role', 'checkbox');
    el.tabIndex = 0;
    const mark = () => el.setAttribute('aria-checked', String(selection.has(cap.id)));
    const toggle = (e) => {
      e.preventDefault();
      if (!selection.delete(cap.id)) selection.add(cap.id);
      mark();
      selection.onchange?.();
    };
    el.addEventListener('click', toggle);
    el.addEventListener('keydown', (e) => { if (e.key === ' ' || e.key === 'Enter') toggle(e); });
    mark();
  } else {
    el.href = `#/capsule/${cap.id}`;
  }
  return el;
}

/** Renders caps into `box`. Returns a function that frees everything. */
export function mountGrid(box, caps, selection = null) {
  const live = new Map();
  const show = (sheet) => {
    if (live.has(sheet)) return;
    const scope = new PhotoScope();
    live.set(sheet, scope);
    const start = Number(sheet.dataset.start);
    const some = caps.slice(start, start + PER_SHEET);
    const cells = some.map((c) => cell(c, selection));
    const spare = (3 - (cells.length % 3)) % 3; // empty wells, waiting for the next caps
    sheet.replaceChildren(...cells, ...Array.from({ length: spare }, () => tpl('t-well')));
    scope.showMany(cells.map((el, i) => [el.querySelector('img'), some[i].photoId])).catch(() => {});
  };
  const hide = (sheet) => {
    const scope = live.get(sheet);
    if (!scope || sheet.contains(document.activeElement)) return;
    live.delete(sheet);
    sheet.replaceChildren();
    scope.dispose();
  };
  const watcher = new IntersectionObserver(
    (entries) => entries.forEach((e) => (e.isIntersecting ? show(e.target) : hide(e.target))),
    { rootMargin: '900px 0px' },
  );
  const sheets = [];
  for (let start = 0; start < caps.length; start += PER_SHEET) {
    const sheet = tpl('t-sheet');
    sheet.dataset.start = start;
    // The height is known in advance, so the page never jumps and scroll position can be restored.
    sheet.style.setProperty('--rows', Math.ceil(Math.min(PER_SHEET, caps.length - start) / 3));
    sheet.setAttribute('aria-label', `Page ${start / PER_SHEET + 1}`);
    sheets.push(sheet);
  }
  box.replaceChildren(...sheets);
  sheets.slice(0, 2).forEach(show); // no blank frame when the album opens
  sheets.forEach((s) => watcher.observe(s));
  return () => {
    watcher.disconnect();
    live.forEach((scope) => scope.dispose());
    live.clear();
  };
}
