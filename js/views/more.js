// Doubles, stats, menu and install guide.
import { $, tpl, fill, norm, plural, euros, longDate, isStandalone } from '../util.js';
import { state, doubles, houses, capsIn, sortedCollections } from '../store.js';
import { totalValue, valueOf } from '../reference.js';
import { empty, toast } from '../ui.js';
import { capLabel } from './grid.js';

const spareWorth = (caps) => {
  const v = totalValue(caps, (c) => c.quantite - 1);
  return v.none < caps.length ? `, valeur indicative ${euros(v.total)}` : '';
};
const spareValue = (c) => { const { unit } = valueOf(c); return unit === null ? '' : euros(unit * (c.quantite - 1)); };
const spares = (caps) => caps.reduce((s, c) => s + c.quantite - 1, 0);

export function doublesView(root, _params, ctx) {
  const caps = doubles();
  if (!caps.length) {
    root.append(empty('Pas encore de doubles', "Quand la quantité d'une capsule dépasse 1, elle apparaît ici, prête à être échangée.", "Voir l'album", '#/album'));
    return;
  }
  const n = spares(caps);
  const el = fill(tpl('t-doubles'), { summary: `${plural(n, 'capsule')} à échanger${spareWorth(caps)}` });
  const pairs = caps.map((c) => {
    const row = fill(tpl('t-double'), {
      maison: c.maison || c.nom || 'Sans nom', nom: c.maison ? c.nom : '', annee: c.annee, n: c.quantite - 1, label: 'à échanger', value: spareValue(c),
    });
    $('a', row).href = `#/capsule/${c.id}`;
    $('.list', el).append(row);
    return [$('img', row), c.photoId];
  });
  $('[data-a=share]', el).onclick = async () => {
    const text = [`Mes capsules en double (${n} à échanger)`, '', ...caps.map((c) => `• ${capLabel(c)} : ${c.quantite - 1}${spareValue(c) && ` (${spareValue(c)})`}`)].join('\n');
    if (navigator.share) {
      try { await navigator.share({ text }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    try { await navigator.clipboard.writeText(text); toast('Liste copiée. Il suffit de la coller dans un message.'); } catch {
      toast("La liste n'a pas pu être partagée. Réessayer.", { bad: true });
    }
  };
  root.append(el);
  ctx.photos.showMany(pairs).catch(() => {});
}

const decadesOf = (caps) => {
  const count = new Map();
  for (const c of caps) {
    const key = c.annee ? Math.floor(c.annee / 10) * 10 : null;
    count.set(key, (count.get(key) ?? 0) + 1);
  }
  return [...count].sort((a, b) => (a[0] === null ? 1 : b[0] === null ? -1 : b[0] - a[0]));
};

/** rows: [label, amount, detail, text shown for the amount] */
function bars(list, rows) {
  const max = Math.max(1, ...rows.map((r) => r[1]));
  list.replaceChildren(...rows.map(([label, n, detail = '', shown = n]) => {
    const row = fill(tpl('t-bar'), { label, n: shown, detail });
    $('.fill', row).style.setProperty('--w', `${(n / max) * 100}%`);
    return row;
  }));
}

const worth = (caps) => { const v = totalValue(caps); return v.none < caps.length ? euros(v.total) : ''; };

/** Say where the total comes from. */
function valueNote(v) {
  if (!v.rated && !v.estimated) return "Aucune capsule n'a encore de valeur. Elle vient d'une estimation personnelle, ou de la cote du référentiel.";
  const parts = [
    v.estimated && `${plural(v.estimated, 'capsule')} avec une estimation personnelle`,
    v.rated && `${plural(v.rated, 'capsule')} avec la cote du référentiel`,
    v.none && `${v.none.toLocaleString('fr-FR')} sans valeur`,
  ].filter(Boolean);
  return `Valeur : ${parts.join(', ')}. Les doubles sont comptés.${v.rated ? ' Une cote est indicative.' : ''}`;
}

export function stats(root) {
  const caps = [...state.caps.values()];
  if (!caps.length) {
    root.append(empty('Rien à compter pour le moment', 'Les chiffres arriveront avec les premières capsules.', 'Ajouter une capsule', '#/ajouter'));
    return;
  }
  const h = houses();
  const v = totalValue(caps);
  const total = caps.reduce((s, c) => s + c.quantite, 0);
  const el = fill(tpl('t-stats'), {
    total: total.toLocaleString('fr-FR'), totalLabel: total > 1 ? 'capsules en tout' : 'capsule en tout',
    distinct: caps.length.toLocaleString('fr-FR'), distinctLabel: caps.length > 1 ? 'différentes' : 'différente',
    houses: h.length.toLocaleString('fr-FR'), housesLabel: h.length > 1 ? 'maisons' : 'maison',
    value: euros(v.total), valueNote: valueNote(v),
  });
  const byHouse = new Map([['', []]]);
  for (const c of caps) {
    const k = norm(c.maison);
    if (!byHouse.has(k)) byHouse.set(k, []);
    byHouse.get(k).push(c);
  }
  const none = byHouse.get('');
  const rows = h.map((x) => [x.nom, x.count]);
  if (none.length) rows.push(['Sans maison', none.length]);
  const values = [...h.map((x) => [x.nom, byHouse.get(x.key)]), ['Sans maison', none]]
    .map(([nom, inside]) => [nom, totalValue(inside).total])
    .filter(([, sum]) => sum > 0)
    .sort((a, b) => b[1] - a[1]);
  const showAll = (n) => {
    bars(list, rows.slice(0, n));
    bars($('[data-l=values]', el), values.slice(0, n).map(([nom, sum]) => [nom, sum, '', euros(sum)]));
  };
  $('[data-s=values]', el).hidden = !values.length;
  const list = $('[data-l=houses]', el);
  const all = $('[data-a=all]', el);
  showAll(8);
  all.hidden = rows.length <= 8;
  all.onclick = () => { showAll(rows.length); all.hidden = true; };
  bars($('[data-l=decades]', el), decadesOf(caps).map(([d, n]) => [d === null ? 'Sans année' : `Années ${d}`, n]));
  const groups = sortedCollections().map((c) => [c, capsIn(c.id)]).filter(([, inside]) => inside.length);
  $('[data-s=collections]', el).hidden = !groups.length;
  bars($('[data-l=collections]', el), groups.map(([c, inside]) => [c.nom, inside.length, worth(inside)]));
  const d = doubles();
  $('[data-s=doubles]', el).hidden = !d.length;
  fill(el, { spares: `${plural(spares(d), 'capsule')} à échanger${spareWorth(d)}.` });
  root.append(el);
}

export function menu(root) {
  const n = spares(doubles());
  const el = fill(tpl('t-menu'), {
    doubles: n ? `${plural(n, 'capsule')} à échanger` : 'Les capsules à échanger',
    reference: state.refCount ? plural(state.refCount, 'fiche') : 'Les cotes, par maison et numéro',
    backup: state.lastBackupAt ? `Dernière le ${longDate(state.lastBackupAt)}` : 'Pas encore faite',
  });
  if (isStandalone()) $('[data-only=browser]', el).remove();
  root.append(el);
}

export function install(root, _params, ctx) {
  const el = tpl('t-install');
  $('[data-a=continue]', el).onclick = () => { ctx.skipInstall(); ctx.go('#/album', { replace: true }); };
  root.append(el);
}
