import { $, tpl, fill, norm, plural, colourName } from '../util.js';
import { state, COMPARE, sortedCollections, backupReminderDue, pendingBackup, snoozeReminder } from '../store.js';
import { empty, colourOptions, toast } from '../ui.js';
import { explain } from '../util.js';
import { mountGrid } from './grid.js';

const NONE = { q: '', sort: 'recent', collection: '', couleur: '', doubles: false };
let wish = { ...NONE };
let filtersOpen = false;

const haystack = (c) =>
  norm([c.maison, c.numero, c.nom, c.annee, colourName(c.couleur), c.notes, ...c.collections.map((id) => state.collections.get(id)?.nom)].join(' '));

export function select(w) {
  const words = norm(w.q).split(' ').filter(Boolean);
  return [...state.caps.values()]
    .filter((c) => (!w.collection || c.collections.includes(w.collection))
      && (!w.couleur || c.couleur === w.couleur)
      && (!w.doubles || c.quantite > 1))
    .filter((c) => { const h = words.length ? haystack(c) : ''; return words.every((x) => h.includes(x)); })
    .sort(COMPARE[w.sort]);
}

export function album(root, _params, ctx) {
  if (!state.caps.size) {
    wish = { ...NONE };
    root.append(empty("L'album attend sa première capsule", 'Une photo suffit pour commencer. Les détails pourront être ajoutés plus tard.', 'Ajouter une capsule', '#/ajouter'));
    return;
  }
  const el = tpl('t-album');
  const panel = $('.filters', el);
  const opener = $('.filter-button', el);
  const search = $('input[type=search]', el);
  const field = (name) => $(`[name="${name}"]`, panel);
  for (const c of sortedCollections()) field('collection').append(new Option(c.nom, c.id));
  colourOptions(field('couleur'));
  if (wish.collection && !state.collections.has(wish.collection)) wish.collection = '';

  const reminder = $('.reminder', el);
  if (backupReminderDue()) {
    const n = pendingBackup();
    fill(reminder, { reminder: `${plural(n, 'capsule')} ${n > 1 ? 'ne sont pas encore sauvegardées' : "n'est pas encore sauvegardée"}.` });
    reminder.hidden = false;
    $('[data-a=later]', reminder).onclick = () =>
      snoozeReminder().then(() => { reminder.hidden = true; }, (e) => toast(explain(e), { bad: true }));
  }

  let unmount = () => {};
  const refresh = () => {
    unmount();
    const caps = select(wish);
    const active = [wish.collection, wish.couleur, wish.doubles, wish.sort !== 'recent'].filter(Boolean).length;
    const narrowed = wish.q || wish.collection || wish.couleur || wish.doubles;
    fill(el, { active: active || '', count: narrowed ? `${plural(caps.length, 'capsule')} sur ${state.caps.size}` : plural(caps.length, 'capsule') });
    const box = $('.sheets', el);
    if (caps.length) unmount = mountGrid(box, caps);
    else {
      unmount = () => {};
      box.replaceChildren(empty('Aucune capsule trouvée', 'Essayer un autre mot, ou retirer les filtres.', ''));
    }
  };
  const sync = () => {
    search.value = wish.q;
    for (const k of ['sort', 'collection', 'couleur']) field(k).value = wish[k];
    field('doubles').checked = wish.doubles;
  };
  const toggle = () => { panel.hidden = !filtersOpen; opener.setAttribute('aria-expanded', String(filtersOpen)); };

  let timer;
  search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => { wish.q = search.value; refresh(); }, 120);
  });
  search.addEventListener('keydown', (e) => { if (e.key === 'Enter') search.blur(); });
  panel.addEventListener('change', (e) => {
    const t = e.target;
    wish[t.name] = t.type === 'checkbox' ? t.checked : t.value;
    refresh();
  });
  opener.onclick = () => { filtersOpen = !filtersOpen; toggle(); };
  $('[data-a=reset]', el).onclick = () => { wish = { ...NONE }; sync(); refresh(); };

  sync();
  toggle();
  root.append(el);
  refresh();
  ctx.onLeave(() => { clearTimeout(timer); unmount(); });
}
