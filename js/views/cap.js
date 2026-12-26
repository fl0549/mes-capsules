import { $, $$, tpl, fill, plural, euros, longDate, colourName, explain } from '../util.js';
import { state, deleteCap } from '../store.js';
import { valueOf, capKey } from '../reference.js';
import { ask, toast } from '../ui.js';

export function capView(root, [id], ctx) {
  const cap = state.caps.get(id);
  if (!cap) return ctx.go('#/album', { replace: true });
  const el = fill(tpl('t-cap'), {
    maison: cap.maison || cap.nom || 'Capsule sans nom', nom: cap.maison ? cap.nom : '', notes: cap.notes,
    source: '', added: `Ajoutée le ${longDate(cap.createdAt)}`,
  });
  const value = valueOf(cap);
  const ref = state.cotes.get(capKey(cap));
  const cote = ref?.cote != null ? `${euros(ref.cote)}${ref.edition ? `, ${ref.edition}` : ''}` : '';
  const facts = [
    ['N° Lambert', cap.numero],
    ['Année', cap.annee],
    ['Couleur', colourName(cap.couleur)],
    ['Quantité', cap.quantite > 1 ? `${cap.quantite}, dont ${plural(cap.quantite - 1, 'double')}` : '1'],
    ['Mon estimation', cap.valeur == null ? '' : euros(cap.valeur)],
    ['Cote', cote],
    ['Valeur en tout', cap.quantite > 1 && value.unit !== null ? euros(value.unit * cap.quantite) : ''],
  ];
  for (const [k, v] of facts) {
    if (!v) continue;
    const row = fill(tpl('t-fact'), { k, v });
    if (k === 'Couleur') { const s = $('.swatch', row); s.hidden = false; s.dataset.couleur = cap.couleur; }
    $('.facts', el).append(row);
  }
  if (value.source) {
    fill(el, { source: value.source === 'cote'
      ? 'Valeur prise dans le référentiel. Une cote est indicative : le prix réel dépend de l\'état et de l\'acheteur.'
      : `Valeur prise dans l'estimation personnelle.${cote ? ' La cote du référentiel est donnée à titre indicatif.' : ''}` });
  }
  for (const c of cap.collections.map((x) => state.collections.get(x)).filter(Boolean)) {
    const pill = tpl('t-pill');
    pill.textContent = c.nom;
    pill.href = `#/collection/${c.id}`;
    $('[data-l=collections]', el).append(pill);
  }
  $('[data-a=edit]', el).href = `#/capsule/${id}/modifier`;
  $('[data-a=delete]', el).onclick = async () => {
    const ok = await ask({
      title: 'Supprimer cette capsule ?', text: 'La photo et la fiche seront effacées pour de bon.',
      buttons: [['yes', 'Supprimer', 'danger'], ['', 'Garder']],
    });
    if (!ok) return;
    $$('.stack button', el).forEach((b) => { b.disabled = true; });
    try {
      await deleteCap(id);
      toast('Capsule supprimée');
      ctx.back('#/album');
    } catch (e) {
      $$('.stack button', el).forEach((b) => { b.disabled = false; });
      toast(explain(e), { bad: true });
    }
  };
  root.append(el);
  ctx.photos.show($('.hero img', el), cap.photoId, 'photos').catch(() => {});
}
