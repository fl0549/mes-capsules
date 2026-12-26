import { $, $$, tpl, fill, norm, euros, priceField, explain, friendlyError, COLOURS, isIOS, isStandalone } from '../util.js';
import { state, saveCap, saveWanted, deleteWanted, saveCollection, collectionNamed, sortedCollections, houses } from '../store.js';
import { get } from '../db.js';
import { ask, askText, toast, checked, confetti } from '../ui.js';
import { cropPhoto } from '../photos.js';
import { parseEuros } from '../csv.js';
import { refKey } from '../refkey.js';
import { getRef, revise, housesStartingWith } from '../reference.js';
import { draft, startDraft, keepFields, dropDraft, forgetDraft } from '../draft.js';

/** Let the person pick a file, crop it, and hand over the result. The input is reset so the same file can be picked again. */
function onPick(input, use) {
  input.addEventListener('change', async () => {
    const file = input.files[0];
    if (!file) return;
    const box = input.closest('label');
    box.classList.add('busy');
    try {
      const photo = await cropPhoto(file);
      if (photo) await use(photo);
    } catch (e) {
      toast(explain(e), { bad: true });
    } finally {
      box.classList.remove('busy');
      input.value = '';
    }
  });
}

/* ---- step 1: the picture ---- */

let warned = false;
export function addPhoto(root, [wantedId], ctx) {
  if (draft()) return ctx.go('#/ajouter/fiche', { replace: true });
  const wanted = wantedId ? state.wanted.get(wantedId) : null;
  const el = fill(tpl('t-photo'), {
    intro: wanted ? `Bravo ! Une photo de ${wanted.maison || wanted.nom || 'la capsule'} pour l'album ?` : 'Une belle photo, et la capsule rejoint sa place.',
  });
  const next = async (photo) => {
    const fields = wanted
      ? { maison: wanted.maison, nom: wanted.nom, annee: wanted.annee ?? '', notes: wanted.notes, wantedId: wanted.id }
      : {};
    // Not being able to keep the draft on disk is no reason to stop: saving will report a real problem.
    await startDraft(photo, fields).catch(() => {});
    ctx.go('#/ajouter/fiche', { replace: true });
  };
  onPick($('[data-a=camera]', el), next);
  onPick($('[data-a=gallery]', el), next);
  if (wanted?.photoId) {
    const reuse = $('[data-a=reuse]', el);
    reuse.hidden = false;
    reuse.onclick = async () => {
      try {
        const [full, thumb] = await Promise.all([get('photos', wanted.photoId), get('thumbs', wanted.photoId)]);
        await next({ mime: full.mime, full: full.data, thumb: thumb.data });
      } catch (e) { toast(explain(e), { bad: true }); }
    };
  }
  root.append(el);
  if (isIOS && !isStandalone() && !warned) warnSafari(ctx);
}

async function warnSafari(ctx) {
  const choice = await ask({
    title: "Installer l'album d'abord ?",
    text: "Une capsule ajoutée ici, dans Safari, n'apparaîtra pas dans l'application de l'écran d'accueil. Les deux albums sont séparés.",
    buttons: [['install', 'Voir comment installer', 'red'], ['stay', 'Ajouter ici quand même']],
  });
  if (choice === 'install') ctx.go('#/installer', { replace: true });
  if (choice === 'stay') warned = true;
}

/* ---- step 2: the details, shared by caps and wanted entries ---- */

const setError = (input, message) => {
  const box = $('.field-error', input.closest('.field'));
  box.textContent = message;
  box.hidden = !message;
  input.setAttribute('aria-invalid', String(Boolean(message)));
};

function readForm(el, isCap) {
  const f = el.elements;
  const values = { maison: f.maison.value.trim(), nom: f.nom.value.trim(), annee: f.annee.value.trim(), notes: f.notes.value.trim() };
  if (isCap) {
    Object.assign(values, {
      numero: f.numero.value.trim(), cote: f.cote.value.trim(), edition: f.edition.value.trim(),
      couleur: checked(el, 'couleur')[0] ?? '', collections: checked(el, 'collections'),
      quantite: f.quantite.value.trim(), valeur: f.valeur.value.trim(),
    });
  }
  return values;
}

function check(el, raw, isCap) {
  const f = el.elements;
  const out = { ...raw };
  let firstBad = null;
  const test = (input, ok, message) => {
    setError(input, ok ? '' : message);
    if (!ok) firstBad ??= input;
  };
  const maxYear = new Date().getFullYear() + 1;
  const year = Number(raw.annee);
  test(f.annee, !raw.annee || (/^\d{4}$/.test(raw.annee) && year >= 1700 && year <= maxYear), 'Écrire une année sur 4 chiffres, comme 1998.');
  out.annee = raw.annee ? year : null;
  if (isCap) {
    const n = Number(raw.quantite);
    test(f.quantite, /^\d+$/.test(raw.quantite) && n >= 1, 'Écrire un nombre, 1 ou plus.');
    out.quantite = n;
    out.cote = parseEuros(raw.cote);
    test(f.cote, !Number.isNaN(out.cote), 'Écrire un montant, comme 3,50.');
    if (out.cote !== null && !Number.isNaN(out.cote)) {
      test(f.maison, raw.maison, 'Pour garder une cote, indiquer la maison.');
      test(f.numero, raw.numero, 'Pour garder une cote, indiquer le numéro.');
    } else { setError(f.maison, ''); setError(f.numero, ''); }
    out.valeur = parseEuros(raw.valeur);
    test(f.valeur, !Number.isNaN(out.valeur), 'Écrire un montant, comme 3,50.');
  }
  firstBad?.focus();
  return firstBad ? null : out;
}

function suggestHouses(el) {
  const input = el.elements.maison;
  const box = $('.suggestions', el);
  const all = houses();
  const offer = (names) => {
    box.replaceChildren(...names.map((nom) => {
      const b = tpl('t-suggestion');
      b.textContent = nom;
      b.addEventListener('pointerdown', (e) => e.preventDefault()); // keep the keyboard up
      b.onclick = () => { input.value = nom; input.dispatchEvent(new Event('input', { bubbles: true })); box.hidden = true; };
      return b;
    }));
    box.hidden = !names.length;
  };
  let run = 0;
  const refresh = async () => {
    const mine = ++run;
    const q = norm(input.value);
    const hits = q ? all.filter((h) => h.key.includes(q) && h.nom !== input.value) : all;
    const starts = (h) => (h.key.startsWith(q) ? 0 : 1);
    const best = [...hits].sort((a, b) => starts(a) - starts(b) || b.count - a.count).slice(0, 4);
    const names = best.map((h) => h.nom);
    offer(names);
    if (!q || names.length >= 4 || !state.refCount) return;
    const more = await housesStartingWith(input.value).catch(() => []);
    if (mine !== run || document.activeElement !== input) return;
    const known = new Set([q, ...names.map(norm)]);
    offer([...names, ...more.filter((n) => !known.has(norm(n)))].slice(0, 4));
  };
  input.addEventListener('focus', refresh);
  input.addEventListener('input', refresh);
  input.addEventListener('blur', () => { run += 1; box.hidden = true; });
}

/** When house + number exist in the catalogue, fill what is still empty and show the cote. */
function linkCatalogue(el, onFill) {
  const f = el.elements;
  const note = $('.reference-note', el);
  const auto = new Map(); // what was filled in by us, and may therefore be replaced by us
  let run = 0;
  const put = (input, value) => {
    const ours = input.value === '' || input.value === auto.get(input);
    if (!ours || input === document.activeElement) return;
    input.value = value;
    auto.set(input, value);
  };
  const look = async () => {
    const mine = ++run;
    const ref = await getRef(refKey(f.maison.value, f.numero.value)).catch(() => null);
    if (mine !== run) return;
    const complete = refKey(f.maison.value, f.numero.value);
    note.hidden = !complete;
    if (!ref) note.textContent = 'Nouveau numéro : une cote écrite plus bas sera gardée dans le référentiel.';
    else {
      note.textContent = ref.cote == null
        ? 'Capsule présente dans le référentiel, sans cote.'
        : `Cote du référentiel : ${euros(ref.cote)}${ref.edition ? `, ${ref.edition}` : ''}. Elle est indicative.`;
    }
    put(f.nom, ref?.description ?? '');
    // Cote and edition go together: never mix a typed price with a catalogue edition.
    if (f.cote.value === '' || f.cote.value === auto.get(f.cote)) {
      put(f.cote, priceField(ref?.cote));
      put(f.edition, ref?.edition ?? '');
    }
    onFill();
  };
  let timer;
  const later = () => { clearTimeout(timer); timer = setTimeout(look, 250); };
  f.maison.addEventListener('input', later);
  f.numero.addEventListener('input', later);
  look();
}

/**
 * What saving this cap means for the catalogue: a new entry, a confirmed change, or nothing.
 * Cote and edition belong to the catalogue, so they are taken out of the cap itself.
 */
async function splitReference({ cote, edition, ...fields }) {
  const key = refKey(fields.maison, fields.numero);
  if (!key || cote === null) return { fields, reference: null };
  const old = await getRef(key);
  const next = { key, maison: fields.maison, numero: fields.numero, description: fields.nom, cote, edition };
  if (!old) return { fields, reference: revise(null, next) };
  if (old.cote === cote && (!edition || edition === old.edition)) return { fields, reference: null };
  if (old.cote !== null) {
    const was = `${euros(old.cote)}${old.edition ? ` (${old.edition})` : ''}`;
    const now = `${euros(cote)}${edition ? ` (${edition})` : ''}`;
    const answer = await ask({
      title: 'Changer la cote du référentiel ?', text: `Le référentiel indique ${was}. La fiche indique ${now}. Le changement vaut pour toutes les capsules de ce numéro.`,
      buttons: [['change', `Mettre ${euros(cote)}`, 'green'], ['keep', `Garder ${euros(old.cote)}`], ['', 'Revenir à la fiche']],
    });
    if (!answer) return null;
    if (answer === 'keep') return { fields, reference: null };
  }
  const history = old.cote !== null && old.edition !== edition ? [{ cote: old.cote, edition: old.edition }, ...old.history] : old.history;
  return { fields, reference: { ...old, cote, edition, history, updatedAt: Date.now() } };
}

function buildForm(root, ctx, { values, photo, photoId, isCap, labels, onPhoto = () => {}, onChange = () => {}, save }) {
  const el = fill(tpl('t-form'), labels);
  const f = el.elements;
  const image = $('.form-photo img', el);
  let chosen = photo ?? null;
  const showChosen = () => ctx.photos.attach(image, { data: chosen.thumb, mime: chosen.mime });
  if (!isCap) $$('[data-only=cap]', el).forEach((x) => x.remove());
  if (isCap) {
    for (const [key, name] of COLOURS) {
      const s = tpl('t-swatch');
      $('input', s).value = key;
      $('.swatch', s).dataset.couleur = key;
      $('span', s).textContent = name;
      $('.swatches', el).append(s);
    }
    // Tapping the chosen colour again clears it.
    let last = values.couleur || '';
    $('.swatches', el).addEventListener('click', (e) => {
      if (e.target.type !== 'radio') return;
      if (e.target.value === last) { e.target.checked = false; last = ''; onChange(); } else last = e.target.value;
    });
    const addCheck = (c, on) => {
      const p = tpl('t-check');
      $('input', p).value = c.id;
      $('input', p).checked = on;
      $('span', p).textContent = c.nom;
      $('.checks', el).append(p);
    };
    sortedCollections().forEach((c) => addCheck(c, (values.collections ?? []).includes(c.id)));
    $('[data-a=new-collection]', el).onclick = async () => {
      const nom = await askText({ title: 'Nouvelle collection', label: 'Nom', ok: 'Créer', check: (n) => (collectionNamed(n) ? 'Ce nom existe déjà.' : '') });
      if (!nom) return;
      try { addCheck(await saveCollection(nom), true); touched(); } catch (e) { toast(explain(e), { bad: true }); }
    };
    el.addEventListener('click', (e) => {
      const step = e.target.closest('[data-step]');
      if (!step) return;
      f.quantite.value = Math.min(9999, Math.max(1, (parseInt(f.quantite.value, 10) || 1) + Number(step.dataset.step)));
      touched();
    });
    f.numero.value = values.numero ?? '';
    f.cote.value = values.cote ?? '';
    f.edition.value = values.edition ?? '';
    f.quantite.value = values.quantite ?? 1;
    f.valeur.value = typeof values.valeur === 'number' ? priceField(values.valeur) : values.valeur ?? '';
    const now = $(`[name=couleur][value="${COLOURS.some(([k]) => k === values.couleur) ? values.couleur : 'x'}"]`, el);
    if (now) now.checked = true;
  }
  f.maison.value = values.maison ?? '';
  f.nom.value = values.nom ?? '';
  f.annee.value = values.annee ?? '';
  f.notes.value = values.notes ?? '';
  suggestHouses(el);
  if (isCap) linkCatalogue(el, () => { if (el.isConnected) onChange(readForm(el, isCap)); });

  let dirty = false;
  function touched() { dirty = true; onChange(readForm(el, isCap)); }
  el.addEventListener('input', touched);
  onPick($('[data-a=photo]', el), async (p) => {
    chosen = p;
    showChosen();
    dirty = true;
    await onPhoto(p);
  });

  let saving = false;
  el.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (saving) return;
    const fields = check(el, readForm(el, isCap), isCap);
    if (!fields) return;
    const button = $('[type=submit]', el);
    saving = button.disabled = true;
    try {
      const parts = isCap ? await splitReference(fields) : { fields, reference: null };
      if (!parts) { saving = button.disabled = false; return; }
      await save(parts.fields, chosen, parts.reference);
    } catch (err) {
      saving = button.disabled = false;
      toast(explain(err), { bad: true });
    }
  });
  if (chosen) showChosen();
  else if (photoId) ctx.photos.show(image, photoId).catch(() => {});
  root.append(el);
  return { el, isDirty: () => dirty, read: () => readForm(el, isCap) };
}

const askLeave = (title, text, leave) => ask({ title, text, buttons: [['yes', leave, 'danger'], ['', 'Continuer la fiche']] });

export function addDetails(root, _params, ctx) {
  const d = draft();
  if (!d) return ctx.go('#/ajouter', { replace: true });
  const wantedId = state.wanted.has(d.fields.wantedId) ? d.fields.wantedId : null;
  let timer = 0;
  let latest;
  // Saves at most every 300 ms, and never later than that after a keystroke.
  const keep = (fields) => {
    latest = fields;
    timer ||= setTimeout(() => { timer = 0; keepFields({ ...latest, wantedId }).catch(() => {}); }, 300);
  };
  const form = buildForm(root, ctx, {
    values: d.fields, photo: d.photo, isCap: true,
    labels: { save: "Ajouter à l'album", intro: 'Seule la photo est obligatoire.' },
    onChange: (fields) => keep(fields ?? form.read()),
    onPhoto: (p) => startDraft(p, { ...form.read(), wantedId }).catch(() => {}),
    save: async (fields, photo, reference) => {
      clearTimeout(timer);
      const cap = await saveCap({ ...fields, wantedId }, { photo, reference, clearDraft: true });
      forgetDraft();
      ctx.guard(null);
      ctx.go(`#/capsule/${cap.id}`, { replace: true });
      toast(wantedId ? 'Trouvée ! Elle a rejoint l\'album.' : "Capsule ajoutée à l'album");
      if (wantedId) confetti();
    },
  });
  const flush = () => { clearTimeout(timer); if (draft()) keepFields({ ...form.read(), wantedId }).catch(() => {}); };
  addEventListener('pagehide', flush);
  const hidden = () => { if (document.hidden) flush(); };
  document.addEventListener('visibilitychange', hidden);
  ctx.onLeave(() => {
    clearTimeout(timer);
    removeEventListener('pagehide', flush);
    document.removeEventListener('visibilitychange', hidden);
  });
  ctx.guard(async () => {
    const yes = await askLeave('Abandonner cette capsule ?', "Elle n'est pas encore dans l'album. La photo et la fiche seront perdues.", 'Abandonner');
    if (yes) { clearTimeout(timer); await dropDraft().catch(() => {}); }
    return Boolean(yes);
  });
}

const leaveEdit = (form) => async () =>
  !form.isDirty() || Boolean(await askLeave('Quitter sans enregistrer ?', 'Les changements de cette fiche seront perdus.', 'Quitter'));

export function editCap(root, [id], ctx) {
  const cap = state.caps.get(id);
  if (!cap) return ctx.go('#/album', { replace: true });
  const form = buildForm(root, ctx, {
    values: cap, photoId: cap.photoId, isCap: true, labels: { intro: '' },
    save: async (fields, photo, reference) => {
      if (!state.caps.has(id)) throw friendlyError("Cette capsule n'existe plus.");
      await saveCap({ ...fields, id }, { photo, reference });
      ctx.guard(null);
      ctx.back(`#/capsule/${id}`);
      toast('Modifications enregistrées');
    },
  });
  ctx.guard(leaveEdit(form));
}

export function editWanted(root, [id], ctx) {
  const item = id ? state.wanted.get(id) : null;
  if (id && !item) return ctx.go('#/recherchees', { replace: true });
  const form = buildForm(root, ctx, {
    values: item ?? {}, photoId: item?.photoId, isCap: false,
    labels: { intro: item ? '' : 'Pour se souvenir des capsules à trouver.', photoLabel: item?.photoId ? 'Changer la photo' : 'Ajouter une photo' },
    save: async (fields, photo) => {
      if (!fields.maison && !fields.nom) {
        form.el.elements.maison.focus();
        throw friendlyError('Écrire au moins la maison ou une description.');
      }
      await saveWanted({ ...fields, id }, photo);
      ctx.guard(null);
      ctx.back('#/recherchees');
      toast(item ? 'Modifications enregistrées' : 'Ajoutée aux recherches');
    },
  });
  ctx.guard(leaveEdit(form));
  if (!item) return;
  const remove = $('[data-a=delete]', form.el);
  remove.hidden = false;
  remove.onclick = async () => {
    const ok = await ask({ title: 'Supprimer cette recherche ?', buttons: [['yes', 'Supprimer', 'danger'], ['', 'Garder']] });
    if (!ok) return;
    try {
      await deleteWanted(id);
      ctx.guard(null);
      ctx.back('#/recherchees');
      toast('Recherche supprimée');
    } catch (e) { toast(explain(e), { bad: true }); }
  };
}
