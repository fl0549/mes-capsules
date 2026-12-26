import { $, tpl, fill, plural, longDate, megabytes, explain } from '../util.js';
import { state, markBackup, pendingBackup } from '../store.js';
import { ask, toast } from '../ui.js';
import { exportAll, readBackup, importBackup } from '../backup.js';

const canShareFile = (file) => Boolean(navigator.canShare?.({ files: [file] }));

export function backup(root, _params, ctx) {
  const el = tpl('t-backup');
  const [exportBar, importBar] = el.querySelectorAll('progress');
  const prepare = $('[data-a=prepare]', el);
  const picker = $('[data-a=import]', el);
  const ready = $('.ready', el);
  let made = null;
  const stay = async () => { toast('Un instant, le travail en cours se termine.'); return false; };

  const status = () => {
    const n = pendingBackup();
    const waiting = n ? ` ${plural(n, 'capsule')} depuis.` : ' Tout est à jour.';
    fill(el, { last: state.lastBackupAt ? `Dernière sauvegarde le ${longDate(state.lastBackupAt)}.${waiting}` : 'Aucune sauvegarde pour le moment.' });
    prepare.disabled = !state.caps.size && !state.wanted.size && !state.refCount;
  };
  const busy = (on) => {
    ctx.guard(on ? stay : null);
    picker.disabled = on;
    picker.closest('label').classList.toggle('busy', on);
    if (on) prepare.disabled = true;
    else status();
  };

  prepare.onclick = async () => {
    busy(true);
    exportBar.hidden = false;
    exportBar.value = 0;
    try {
      made = await exportAll((p) => { exportBar.value = p; });
      const share = canShareFile(made.file);
      fill(el, { ready: `Le fichier est prêt (${megabytes(made.file.size)})`, shareLabel: share ? 'Partager le fichier' : 'Télécharger le fichier' });
      prepare.hidden = true;
      ready.hidden = false;
    } catch (e) {
      toast(e.friendly ? e.message : "La sauvegarde n'a pas pu être préparée. Réessayer.", { bad: true });
    } finally {
      exportBar.hidden = true;
      busy(false);
    }
  };

  // iOS only opens the share sheet straight after a tap, hence the separate button.
  $('[data-a=share]', el).onclick = async () => {
    try {
      if (canShareFile(made.file)) await navigator.share({ files: [made.file] });
      else {
        const url = URL.createObjectURL(made.file);
        const link = document.createElement('a');
        link.href = url;
        link.download = made.file.name;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      }
    } catch (e) {
      if (e.name !== 'AbortError') toast("Le partage n'a pas fonctionné. Réessayer.", { bad: true });
      return;
    }
    try {
      await markBackup(made.exportedAt);
      status();
      toast('Sauvegarde faite');
    } catch (e) { toast(explain(e), { bad: true }); }
  };

  picker.addEventListener('change', async () => {
    const file = picker.files[0];
    if (!file) return;
    busy(true);
    importBar.hidden = false;
    importBar.value = 0;
    const show = (p) => { importBar.value = p; };
    try {
      fill(el, { importing: 'Vérification du fichier...' });
      const data = await readBackup(file, show);
      importBar.value = 0;
      const mode = await chooseMode(data);
      if (!mode) return;
      fill(el, { importing: "Installation en cours. Laisser l'application ouverte." });
      const done = await importBackup(data, mode, show);
      const n = mode === 'replace' ? data.caps.length : done.added;
      toast(n ? `${plural(n, 'capsule')} ${n > 1 ? 'retrouvées' : 'retrouvée'}` : 'Tout était déjà dans l\'album');
      made = null;
      ready.hidden = true;
      prepare.hidden = false;
    } catch (e) {
      toast(e.friendly ? `${e.message} L'album n'a pas été modifié.` : explain(e), { bad: true });
    } finally {
      picker.value = '';
      importBar.hidden = true;
      fill(el, { importing: '' });
      busy(false);
    }
  });

  status();
  fill(el, { importing: '' });
  root.append(el);
}

async function chooseMode(data) {
  const what = [plural(data.caps.length, 'capsule'), plural(data.collections.length, 'collection'), plural(data.wanted.length, 'recherche'),
    data.reference?.length && `${plural(data.reference.length, 'fiche')} de référentiel`].filter(Boolean).join(', ');
  const title = `Sauvegarde du ${longDate(data.exportedAt)}`;
  if (!state.caps.size && !state.wanted.size && !state.refCount) {
    return ask({ title, text: `Elle contient ${what}.`, buttons: [[state.collections.size ? 'merge' : 'replace', "Remettre dans l'album", 'green'], ['', 'Annuler']] });
  }
  const mode = await ask({
    title,
    text: `Elle contient ${what}. « Compléter » garde l'album actuel et ajoute ce qui manque. « Tout remplacer » efface l'album actuel et remet celui de la sauvegarde.`,
    buttons: [['merge', "Compléter l'album", 'green'], ['replace', 'Tout remplacer', 'danger'], ['', 'Annuler']],
  });
  if (mode !== 'replace') return mode;
  const sure = await ask({
    title: "Remplacer tout l'album ?",
    text: `L'album actuel (${plural(state.caps.size, 'capsule')}) sera effacé et remplacé par la sauvegarde.${data.reference ? ' Le référentiel aussi.' : " Le référentiel actuel est gardé."}`,
    buttons: [['yes', 'Oui, tout remplacer', 'danger'], ['', 'Annuler']],
  });
  return sure ? 'replace' : null;
}
