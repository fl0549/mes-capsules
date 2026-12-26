import { $, $$, isIOS, isStandalone } from './util.js';
import { state, load, whenChangedElsewhere } from './store.js';
import { closeDialogs, toast } from './ui.js';
import { PhotoScope } from './photos.js';
import { sweepStaging } from './backup.js';
import { restoreDraft } from './draft.js';
import { album } from './views/album.js';
import { capView } from './views/cap.js';
import { addPhoto, addDetails, editCap, editWanted } from './views/form.js';
import { collections, collection, chooseCaps } from './views/collections.js';
import { wanted } from './views/wanted.js';
import { doublesView, stats, menu, install } from './views/more.js';
import { backup } from './views/backup.js';
import { catalogue, editRef } from './views/reference.js';

// pattern, view, title, tab, parent screen, form (hides the tab bar)
const ID = '([\\w-]+)';
const ROUTES = [
  ['album', album, 'Mes Capsules', 'album'],
  [`capsule/${ID}`, capView, 'Capsule', 'album', '#/album'],
  [`capsule/${ID}/modifier`, editCap, 'Modifier', null, '#/album', true],
  ['ajouter', addPhoto, 'Nouvelle capsule', 'ajouter'],
  [`ajouter/trouvee/${ID}`, addPhoto, 'Trouvée !', null, '#/recherchees', true],
  ['ajouter/fiche', addDetails, 'Nouvelle capsule', null, '#/album', true],
  ['collections', collections, 'Collections', 'collections'],
  [`collection/${ID}`, collection, 'Collection', 'collections', '#/collections'],
  [`collection/${ID}/choisir`, chooseCaps, 'Collection', null, '#/collections', true],
  ['recherchees', wanted, 'Recherchées', 'recherchees'],
  ['recherchees/nouvelle', (root, _p, ctx) => editWanted(root, [], ctx), 'Nouvelle recherche', null, '#/recherchees', true],
  [`recherchees/${ID}`, editWanted, 'Recherche', null, '#/recherchees', true],
  ['menu', menu, 'Menu', 'menu'],
  ['doubles', doublesView, 'Doubles', 'menu', '#/menu'],
  ['stats', stats, 'Statistiques', 'menu', '#/menu'],
  ['sauvegarde', backup, 'Sauvegarde', 'menu', '#/menu'],
  ['referentiel', catalogue, 'Référentiel', 'menu', '#/menu'],
  ['referentiel/nouvelle', (root, _p, ctx) => editRef(root, [], ctx), 'Nouvelle cote', null, '#/referentiel', true],
  ['referentiel/([^/]+)', editRef, 'Cote', null, '#/referentiel', true],
  ['installer', install, 'Mes Capsules', 'menu', null, true],
].map(([p, ...rest]) => [new RegExp(`^#/${p}$`), ...rest]);

const main = $('#view');
const scrolls = new Map();
let shown = null; // { hash, index, parent, scope, leave, guard }
let replacing = false;
let asking = false;
let skipInstall = false;

const setTitle = (t) => {
  $('#title').textContent = t;
  document.title = t === 'Mes Capsules' ? t : `${t} · Mes Capsules`;
};

function go(hash, { replace = false } = {}) {
  if (hash === location.hash) return render();
  replacing = replace;
  if (replace) location.replace(hash);
  else location.hash = hash;
}
function back(fallback) {
  if (shown.index > 0) history.back();
  else go(fallback ?? '#/album', { replace: true });
}

function render({ keepScroll = false } = {}) {
  let hash = location.hash;
  let match = null;
  if (isIOS && !isStandalone() && !skipInstall && !state.caps.size && hash !== '#/installer') hash = null;
  const route = ROUTES.find(([re]) => (match = re.exec(hash ?? '')));
  if (!route) {
    replacing = true;
    location.replace(hash === null ? '#/installer' : '#/album');
    return;
  }
  const [, view, title, tab, parent, form] = route;
  const index = history.state?.i ?? 0;
  if (shown) {
    shown.leave.forEach((fn) => fn());
    shown.scope.dispose();
  }
  const scope = new PhotoScope();
  shown = { hash, index, parent, scope, leave: [], guard: null };
  const mine = shown;
  main.replaceChildren();
  main.className = form ? 'is-form' : '';
  document.body.classList.toggle('no-tabs', Boolean(form));
  setTitle(title);
  $('#back').hidden = !parent;
  for (const a of $$('#tabs a')) {
    if (a.dataset.tab === tab) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  view(main, match.slice(1), {
    go, back, photos: scope, title: setTitle,
    onLeave: (fn) => mine.leave.push(fn),
    guard: (fn) => { mine.guard = fn; },
    alive: () => shown === mine,
    skipInstall: () => { skipInstall = true; },
  });
  if (shown !== mine) return;
  showUpdate();
  if (!keepScroll) scrollTo(0, scrolls.get(index)?.hash === hash ? scrolls.get(index).y : 0);
}

async function onHashChange() {
  if (asking) {
    // Navigation while the "leave?" question is open: stay where we are.
    if (location.hash !== shown.hash) history.pushState({ i: shown.index }, '', shown.hash);
    return;
  }
  const target = location.hash;
  if (target === shown.hash) return;
  const wasReplace = replacing;
  replacing = false;
  // Entries carry their position, so we know whether "back" stays inside the app.
  if (history.state?.i === undefined) history.replaceState({ i: wasReplace ? shown.index : shown.index + 1 }, '');
  const index = history.state.i;
  closeDialogs();
  if (shown.guard && !wasReplace) {
    const goingBack = index < shown.index;
    const guard = shown.guard;
    const from = shown;
    if (goingBack) history.pushState({ i: from.index }, '', from.hash);
    else history.back();
    asking = !goingBack;
    if (!goingBack) {
      await new Promise((r) => addEventListener('hashchange', r, { once: true }));
      asking = false;
    }
    if (!(await guard()) || shown !== from) return;
    from.guard = null;
    if (goingBack) history.back();
    else go(target);
    return;
  }
  scrolls.set(shown.index, { hash: shown.hash, y: scrollY });
  if (index > shown.index) scrolls.delete(index);
  render();
}

/* ---- updates: a new version waits for a tap, and never interrupts a form ---- */

let waiting = null;
function showUpdate() {
  $('#update').hidden = !waiting || document.body.classList.contains('no-tabs');
}
async function registerWorker() {
  if (!('serviceWorker' in navigator)) return;
  const reg = await navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' });
  const watch = (worker) => {
    if (!worker) return;
    const ready = () => {
      if (worker.state === 'installed' && navigator.serviceWorker.controller) { waiting = worker; showUpdate(); }
    };
    worker.addEventListener('statechange', ready);
    ready();
  };
  watch(reg.waiting);
  watch(reg.installing);
  reg.addEventListener('updatefound', () => watch(reg.installing));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
}
$('#update button').onclick = () => {
  navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true });
  waiting.postMessage('activate');
};

/* ---- start ---- */

$('#back').onclick = () => back(shown.parent);
// Tapping the tab that is already open goes back to the top.
$('#tabs').addEventListener('click', (e) => {
  if (e.target.closest('a')?.hash === location.hash) scrollTo({ top: 0, behavior: 'smooth' });
});
document.addEventListener('touchstart', () => {}, { passive: true }); // enables :active on iOS

async function start() {
  history.scrollRestoration = 'manual';
  let settings;
  try {
    settings = await load();
  } catch {
    const { empty } = await import('./ui.js');
    main.append(empty("L'album n'a pas pu s'ouvrir", "Fermer complètement l'application, puis la rouvrir. En navigation privée, l'album ne peut pas être enregistré.", ''));
    return;
  }
  const resumed = restoreDraft(settings);
  if (resumed && location.hash !== '#/ajouter/fiche') {
    history.replaceState({ i: 0 }, '', '#/album');
    history.pushState({ i: 1 }, '', '#/ajouter/fiche');
  } else if (history.state?.i === undefined) {
    history.replaceState({ i: 0 }, '', location.hash || '#/album');
  }
  addEventListener('hashchange', onHashChange);
  // The very first render has nothing to leave, so redirects are handled here.
  shown = { hash: '', index: 0, leave: [], scope: new PhotoScope(), guard: null };
  render();
  if (resumed) toast('La fiche en cours a été retrouvée');
  whenChangedElsewhere(() => { if (!shown.guard) render({ keepScroll: true }); });
  navigator.storage?.persist?.().catch(() => {});
  sweepStaging(settings.get('staging'));
}
start();
registerWorker().catch(() => {});
