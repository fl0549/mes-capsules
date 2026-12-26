import { $, tpl, fill } from '../util.js';
import { state } from '../store.js';
import { empty } from '../ui.js';

export function wanted(root, _params, ctx) {
  const items = [...state.wanted.values()].sort((a, b) => b.createdAt - a.createdAt);
  const el = tpl('t-wanted');
  if (!items.length) {
    $('.list', el).replaceWith(empty('Quelle capsule manque encore ?', 'Noter ici les capsules à trouver, pour les avoir sous la main en brocante ou entre collectionneurs.', ''));
  }
  const pairs = items.map((w) => {
    const row = fill(tpl('t-wanted-item'), { maison: w.maison || w.nom, nom: w.maison ? w.nom : '', annee: w.annee, notes: w.notes });
    $('.wanted-main', row).href = `#/recherchees/${w.id}`;
    $('.btn-green', row).onclick = () => ctx.go(`#/ajouter/trouvee/${w.id}`);
    $('.list', el).append(row);
    return [$('img', row), w.photoId];
  });
  root.append(el);
  ctx.photos.showMany(pairs).catch(() => {});
}
