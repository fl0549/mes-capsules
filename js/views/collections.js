import { $, $$, tpl, fill, plural, euros, explain } from '../util.js';
import { state, sortedCollections, capsIn, saveCollection, deleteCollection, collectionNamed, setCollectionMembers, COMPARE } from '../store.js';
import { ask, askText, empty, toast } from '../ui.js';
import { mountGrid } from './grid.js';
import { totalValue } from '../reference.js';

const COVERS = 6;
// A stable colour per collection, drawn from its id.
const cover = (id) => [...id].reduce((s, ch) => (s * 31 + ch.charCodeAt(0)) >>> 0, 7) % COVERS;

const worth = (caps, before = ', valeur ') => { const v = totalValue(caps); return v.none < caps.length ? before + euros(v.total) : ''; };

const nameTaken = (exceptId) => (nom) => {
  const same = collectionNamed(nom);
  return same && same.id !== exceptId ? 'Une collection porte déjà ce nom.' : '';
};

export function collections(root, _params, ctx) {
  const create = async () => {
    const nom = await askText({ title: 'Nouvelle collection', label: 'Nom', ok: 'Créer', check: nameTaken() });
    if (!nom) return;
    try { ctx.go(`#/collection/${(await saveCollection(nom)).id}`); } catch (e) { toast(explain(e), { bad: true }); }
  };
  const el = tpl('t-collections');
  const all = sortedCollections();
  $('[data-a=new]', el).onclick = create;
  if (!all.length) {
    $('.shelf-grid', el).replaceWith(empty('Ranger par thème', 'Les rosés, les grands millésimes, les cadeaux des amis... Une capsule peut aller dans plusieurs collections.', ''));
  }
  const pairs = [];
  all.forEach((c) => {
    const caps = capsIn(c.id).sort(COMPARE.recent);
    const book = fill(tpl('t-book'), { nom: c.nom, count: plural(caps.length, 'capsule') + worth(caps, ', ') });
    book.href = `#/collection/${c.id}`;
    book.dataset.cover = cover(c.id);
    $$('img', book).forEach((img, i) => pairs.push([img, caps[i]?.photoId]));
    $('.shelf-grid', el).append(book);
  });
  root.append(el);
  ctx.photos.showMany(pairs).catch(() => {});
}

export function collection(root, [id], ctx) {
  const c = state.collections.get(id);
  if (!c) return ctx.go('#/collections', { replace: true });
  ctx.title(c.nom);
  const caps = capsIn(id).sort(COMPARE.maison);
  const el = fill(tpl('t-collection'), { count: caps.length ? plural(caps.length, 'capsule') + worth(caps) : '' });
  const choose = $('[data-a=choose]', el);
  choose.href = `#/collection/${id}/choisir`;
  choose.hidden = !state.caps.size;
  $('[data-a=rename]', el).onclick = async () => {
    const nom = await askText({ title: 'Renommer la collection', label: 'Nom', value: c.nom, check: nameTaken(id) });
    if (!nom || nom === c.nom) return;
    try { await saveCollection(nom, id); ctx.title(nom); toast('Collection renommée'); } catch (e) { toast(explain(e), { bad: true }); }
  };
  $('[data-a=delete]', el).onclick = async () => {
    const ok = await ask({
      title: `Supprimer « ${c.nom} » ?`, text: "Les capsules ne sont pas effacées. Elles restent toutes dans l'album.",
      buttons: [['yes', 'Supprimer la collection', 'danger'], ['', 'Garder']],
    });
    if (!ok) return;
    try { await deleteCollection(id); toast('Collection supprimée'); ctx.back('#/collections'); } catch (e) { toast(explain(e), { bad: true }); }
  };
  root.append(el);
  if (caps.length) ctx.onLeave(mountGrid($('.sheets', el), caps));
  else {
    $('.sheets', el).append(state.caps.size
      ? empty('Cette collection est vide', 'Toucher « Choisir les capsules » pour y ranger celles de l\'album.', '')
      : empty('Cette collection est vide', "Ajouter d'abord une capsule à l'album.", 'Ajouter une capsule', '#/ajouter'));
  }
}

export function chooseCaps(root, [id], ctx) {
  const c = state.collections.get(id);
  if (!c) return ctx.go('#/collections', { replace: true });
  ctx.title(c.nom);
  const before = new Set(capsIn(id).map((x) => x.id));
  const picked = new Set(before);
  const el = tpl('t-choose');
  const label = () => fill(el, { done: `Enregistrer (${plural(picked.size, 'capsule')})` });
  picked.onchange = label;
  label();
  $('[data-a=done]', el).onclick = async (e) => {
    e.target.disabled = true;
    try { await setCollectionMembers(id, picked); ctx.guard(null); ctx.back(`#/collection/${id}`); toast('Collection enregistrée'); } catch (err) {
      e.target.disabled = false;
      toast(explain(err), { bad: true });
    }
  };
  root.append(el);
  ctx.onLeave(mountGrid($('.sheets', el), [...state.caps.values()].sort(COMPARE.maison), picked));
  ctx.guard(async () => {
    const same = picked.size === before.size && [...picked].every((x) => before.has(x));
    return same || Boolean(await ask({ title: 'Quitter sans enregistrer ?', buttons: [['yes', 'Quitter', 'danger'], ['', 'Continuer']] }));
  });
}
