import { $, tpl, fill, plural, euros, priceField, explain, friendlyError } from '../util.js';
import { state } from '../store.js';
import { getMany } from '../db.js';
import { ask, askText, openDialog, empty, toast } from '../ui.js';
import { readCatalogueCsv, parseEuros } from '../csv.js';
import { refKey } from '../refkey.js';
import { browse, searchRefs, compare, revise, writeCatalogue, clearCatalogue, saveRef, deleteRef, getRef, capKey } from '../reference.js';

const SHOWN = 40;
let query = '';

export const priceText = (r) => (r.cote == null ? '' : euros(r.cote));

export function catalogue(root, _params, ctx) {
  const el = tpl('t-catalogue');
  const list = $('.list', el);
  const more = $('.more', el);
  const input = $('input[type=search]', el);
  const picker = $('[data-a=import]', el);
  const bar = $('progress', el);
  let run = 0;
  let next = null;
  const stay = async () => { toast("Un instant, l'importation se termine."); return false; };

  const row = (r) => {
    const item = fill(tpl('t-ref'), { maison: r.maison, numero: `N° ${r.numero}`, description: r.description, cote: priceText(r) || 'Sans cote', edition: r.edition });
    $('a', item).href = `#/referentiel/${encodeURIComponent(r.key)}`;
    return item;
  };
  const show = async () => {
    const mine = ++run;
    const q = query.trim();
    let count;
    next = null;
    try {
      if (q) {
        fill(el, { count: 'Recherche...' });
        const keys = await searchRefs(q);
        if (mine !== run) return;
        let at = 0;
        next = async () => {
          const rows = (await getMany('reference', keys.slice(at, at + SHOWN))).filter(Boolean);
          at += SHOWN;
          return { rows, end: at >= keys.length };
        };
        count = plural(keys.length, 'fiche trouvée', 'fiches trouvées');
      } else {
        let after = null;
        next = async () => {
          const rows = await browse(after, SHOWN);
          after = rows.at(-1)?.key ?? after;
          return { rows, end: rows.length < SHOWN };
        };
        count = plural(state.refCount, 'fiche');
      }
      const first = await next();
      if (mine !== run) return;
      fill(el, { count });
      list.replaceChildren(...first.rows.map(row));
      more.hidden = first.end;
      $('[data-a=clear]', el).hidden = !state.refCount || Boolean(q);
      if (!state.refCount) list.replaceChildren(empty('Le référentiel est vide', "Les cotes se remplissent en ajoutant des capsules, ou d'un coup avec un fichier CSV.", ''));
      $('.tools', el).hidden = !state.refCount;
    } catch (e) { if (mine === run) toast(explain(e), { bad: true }); }
  };
  more.onclick = async () => {
    const mine = run;
    more.disabled = true;
    try {
      const got = await next();
      if (mine === run) { list.append(...got.rows.map(row)); more.hidden = got.end; }
    } catch (e) { toast(explain(e), { bad: true }); }
    more.disabled = false;
  };
  let timer;
  input.value = query;
  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => { query = input.value; show(); }, 200); });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.blur(); });

  picker.addEventListener('change', async () => {
    const file = picker.files[0];
    if (!file) return;
    ctx.guard(stay);
    picker.closest('label').classList.add('busy');
    bar.hidden = false;
    const step = (text) => { fill(el, { working: text }); bar.value = 0; };
    const progress = (p) => { bar.value = p; };
    try {
      step('Lecture du fichier...');
      const { rows, rejected, reasons } = await readCatalogueCsv(file, progress);
      const orphans = rows.filter((r) => r.cote !== null && !r.edition).length;
      if (orphans) {
        const edition = await askText({
          title: 'De quelle édition ?', label: 'Édition (facultatif)', ok: 'Continuer', optional: true,
          text: `${plural(orphans, 'cote')} sans édition dans ce fichier. Exemple : Lambert 2024.`,
        });
        if (edition === null) return;
        rows.forEach((r) => { if (r.cote !== null) r.edition ||= edition; });
      }
      step('Comparaison avec le référentiel...');
      const now = Date.now();
      const plan = await compare(rows, (old, r) => revise(old, r, now), progress);
      if (!(await preview(plan, rejected, reasons))) return;
      step("Enregistrement. Laisser l'application ouverte.");
      await writeCatalogue(plan.write, progress);
      toast(`${plural(plan.write.length, 'fiche enregistrée', 'fiches enregistrées')}`);
      await show();
    } catch (e) {
      toast(e.friendly ? `${e.message} Le référentiel n'a pas été modifié.` : explain(e), { bad: true });
    } finally {
      ctx.guard(null);
      picker.value = '';
      picker.closest('label').classList.remove('busy');
      bar.hidden = true;
      fill(el, { working: '' });
    }
  });

  $('[data-a=clear]', el).onclick = async () => {
    const ok = await ask({
      title: 'Vider le référentiel ?', text: `Les ${plural(state.refCount, 'fiche')} et leurs cotes seront effacées. Les capsules et les estimations personnelles restent.`,
      buttons: [['yes', 'Tout vider', 'danger'], ['', 'Garder']],
    });
    if (!ok) return;
    try { await clearCatalogue(); query = input.value = ''; await show(); toast('Référentiel vidé'); } catch (e) { toast(explain(e), { bad: true }); }
  };
  fill(el, { working: '', count: '' });
  root.append(el);
  show();
  ctx.onLeave(() => { run = -1; clearTimeout(timer); });
}

async function preview(plan, rejected, reasons) {
  const n = plan.write.length;
  const dialog = fill(tpl('t-import-preview'), {
    added: plan.added.toLocaleString('fr-FR'), updated: plan.updated.toLocaleString('fr-FR'),
    unchanged: plan.unchanged.toLocaleString('fr-FR'), rejected: rejected.toLocaleString('fr-FR'),
    more: rejected > reasons.length ? `et ${plural(rejected - reasons.length, 'autre')}` : '',
    ok: `Enregistrer ${plural(n, 'fiche')}`,
  });
  const box = $('.rejects ul', dialog);
  for (const r of reasons) { const li = document.createElement('li'); li.textContent = r; box.append(li); }
  $('.rejects', dialog).hidden = !rejected;
  $('[data-value=ok]', dialog).hidden = !n;
  return openDialog(dialog);
}

export async function editRef(root, [encoded], ctx) {
  const key = encoded ? decodeURIComponent(encoded) : null;
  let old = null;
  if (key) {
    old = await getRef(key).catch(() => null);
    if (!ctx.alive()) return;
    if (!old) return ctx.go('#/referentiel', { replace: true });
  }
  const el = tpl('t-ref-form');
  const f = el.elements;
  let dirty = false;
  if (old) {
    f.maison.value = old.maison; f.numero.value = old.numero; f.description.value = old.description;
    f.cote.value = priceField(old.cote); f.edition.value = old.edition;
    const linked = [...state.caps.values()].filter((c) => capKey(c) === key).length;
    fill(el, { linked: linked ? `${plural(linked, 'capsule')} de l'album ${linked > 1 ? 'utilisent' : 'utilise'} cette fiche. Changer la cote met leur valeur à jour.` : '' });
    $('[data-l=history]', el).hidden = !old.history.length;
    for (const h of old.history) $('.history', el).append(fill(tpl('t-history'), { edition: h.edition || 'Sans édition', cote: euros(h.cote) }));
    const remove = $('[data-a=delete]', el);
    remove.hidden = false;
    remove.onclick = async () => {
      const ok = await ask({
        title: 'Supprimer cette fiche ?',
        text: linked ? `${plural(linked, 'capsule')} de l'album ${linked > 1 ? 'perdront' : 'perdra'} cette cote. ${linked > 1 ? 'Elles restent' : 'Elle reste'} dans l'album.` : '',
        buttons: [['yes', 'Supprimer', 'danger'], ['', 'Garder']],
      });
      if (!ok) return;
      try { await deleteRef(key); ctx.guard(null); ctx.back('#/referentiel'); toast('Fiche supprimée'); } catch (e) { toast(explain(e), { bad: true }); }
    };
  } else fill(el, { linked: '' });
  el.addEventListener('input', () => { dirty = true; });
  el.addEventListener('submit', async (e) => {
    e.preventDefault();
    const button = $('[type=submit]', el);
    if (button.disabled) return;
    button.disabled = true;
    try {
      const next = { maison: f.maison.value.trim(), numero: f.numero.value.trim(), description: f.description.value.trim(), edition: f.edition.value.trim(), cote: parseEuros(f.cote.value) };
      next.key = refKey(next.maison, next.numero);
      if (!next.key) throw friendlyError('La maison et le numéro sont nécessaires.');
      if (Number.isNaN(next.cote)) { f.cote.focus(); throw friendlyError('Écrire la cote comme 3,50.'); }
      if (next.key !== key && (await getRef(next.key))) throw friendlyError('Cette maison et ce numéro sont déjà dans le référentiel.');
      let { history = [] } = old ?? {};
      // Same edition: a correction. New edition: the previous cote moves to the history.
      if (old?.cote != null && next.edition !== old.edition) history = [{ cote: old.cote, edition: old.edition }, ...history];
      await saveRef({ ...next, history, updatedAt: Date.now() }, key);
      ctx.guard(null);
      ctx.back('#/referentiel');
      toast('Fiche enregistrée');
    } catch (err) { button.disabled = false; toast(explain(err), { bad: true }); }
  });
  root.append(el);
  ctx.guard(async () => !dirty || Boolean(await ask({
    title: 'Quitter sans enregistrer ?', buttons: [['yes', 'Quitter', 'danger'], ['', 'Continuer la fiche']],
  })));
}
