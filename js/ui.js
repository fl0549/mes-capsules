import { $, $$, tpl, fill, COLOURS } from './util.js';

const open = new Set();

/** Show a dialog; buttons with data-value close it and give the result. Escape and navigation give null. */
export function openDialog(dialog, onShown) {
  return new Promise((resolve) => {
    const finish = (value) => {
      if (!open.delete(finish)) return;
      dialog.close();
      dialog.remove();
      resolve(value);
    };
    open.add(finish);
    dialog.addEventListener('cancel', (e) => { e.preventDefault(); finish(null); });
    dialog.addEventListener('click', (e) => {
      const button = e.target.closest('[data-value]');
      if (button) finish(button.dataset.value || null);
    });
    dialog.finish = finish;
    document.body.append(dialog);
    dialog.tabIndex = -1;
    dialog.showModal();
    dialog.focus({ preventScroll: true }); // rather than ringing the first button
    onShown?.();
  });
}
export const closeDialogs = () => [...open].forEach((finish) => finish(null));

/** buttons: [value, label, kind]. An empty value means "cancel". */
export function ask({ title, text = '', buttons }) {
  const dialog = fill(tpl('t-ask'), { title, text });
  for (const [value, label, kind = 'plain'] of buttons) {
    const b = tpl('t-ask-button');
    b.dataset.value = value;
    b.textContent = label;
    b.classList.add(`btn-${kind}`);
    $('.dialog-actions', dialog).append(b);
  }
  return openDialog(dialog);
}

/** Resolves to the typed text, or null when cancelled. */
export function askText({ title, text = '', label, value = '', ok = 'Enregistrer', optional = false, check = () => '' }) {
  const dialog = fill(tpl('t-ask-text'), { title, text, label, ok });
  const input = $('input', dialog);
  const error = $('.field-error', dialog);
  input.value = value;
  $('form', dialog).addEventListener('submit', (e) => {
    e.preventDefault();
    const typed = input.value.trim();
    const problem = typed ? check(typed) : optional ? '' : 'Écrire un nom pour continuer.';
    if (!problem) return dialog.finish(typed);
    error.textContent = problem;
    error.hidden = false;
    input.focus();
  });
  return openDialog(dialog, () => input.focus());
}

let toastTimer;
export function toast(message, { bad = false } = {}) {
  const box = $('#toast');
  box.textContent = message;
  box.classList.toggle('bad', bad);
  box.classList.add('show');
  // A modal dialog hides everything beneath it, so the message has to live in the top layer too.
  if (box.showPopover) { try { box.hidePopover(); } catch { /* closed */ } box.showPopover(); }
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    box.classList.remove('show');
    try { box.hidePopover?.(); } catch { /* closed */ }
  }, bad ? 7000 : 3500);
}

export function empty(title, text, action, href) {
  const el = fill(tpl('t-empty'), { title, text, action });
  if (href) $('a', el).href = href;
  return el;
}

export function colourOptions(select) {
  for (const [value, label] of COLOURS) select.append(new Option(label, value));
}

/** A short shower of little caps. Skipped when reduced motion is requested. */
export function confetti() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const canvas = tpl('t-confetti');
  document.body.append(canvas);
  const k = Math.min(2, devicePixelRatio || 1);
  const w = (canvas.width = innerWidth * k);
  const h = (canvas.height = innerHeight * k);
  const ctx = canvas.getContext('2d');
  const colours = ['#d99a1c', '#b3182d', '#0f6b4c', '#ef7d1a', '#1f5fae', '#e2557f', '#f6cf5a'];
  const bits = Array.from({ length: 70 }, (_, i) => ({
    x: w / 2 + (Math.random() - 0.5) * w * 0.3, y: h * 0.45,
    vx: (Math.random() - 0.5) * 15 * k, vy: -(7 + Math.random() * 13) * k,
    r: (6 + Math.random() * 8) * k, spin: Math.random() * 6, c: colours[i % colours.length],
  }));
  const start = performance.now();
  const frame = (now) => {
    ctx.clearRect(0, 0, w, h);
    ctx.globalAlpha = Math.min(1, Math.max(0, (2600 - (now - start)) / 600));
    for (const b of bits) {
      b.vy += 0.42 * k; b.vx *= 0.99; b.x += b.vx; b.y += b.vy; b.spin += 0.12;
      const squash = Math.max(0.15, Math.abs(Math.cos(b.spin)));
      ctx.fillStyle = b.c;
      ctx.beginPath(); ctx.ellipse(b.x, b.y, b.r, b.r * squash, 0, 0, 7); ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,.75)'; ctx.lineWidth = 1.5 * k;
      ctx.beginPath(); ctx.ellipse(b.x, b.y, b.r * 0.6, b.r * 0.6 * squash, 0, 0, 7); ctx.stroke();
    }
    if (now - start < 2600) requestAnimationFrame(frame);
    else canvas.remove();
  };
  requestAnimationFrame(frame);
}

/** Radio/checkbox pills share this: read the checked values of a named group. */
export const checked = (root, name) => $$(`input[name="${name}"]:checked`, root).map((i) => i.value);
