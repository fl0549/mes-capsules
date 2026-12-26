// Everything about pictures: decoding, cropping, and showing stored bytes.
import { get, getMany } from './db.js';
import { $, tpl, friendlyError } from './util.js';
import { openDialog } from './ui.js';

const WORK_SIDE = 2400; // keeps a 48 MP photo under about 25 MB once decoded
const FULL = 800;
const THUMB = 320;
const PAPER = '#f3dfb4';

/** Tracks object URLs so that a screen can free them all when it goes away. */
export class PhotoScope {
  urls = new Set();
  dead = false;

  attach(img, row) {
    if (this.dead || !row) return;
    const url = URL.createObjectURL(new Blob([row.data], { type: row.mime }));
    this.urls.add(url);
    img.onload = () => img.classList.add('ready');
    img.src = url;
  }
  async show(img, photoId, size = 'thumbs') {
    if (photoId) this.attach(img, await get(size, photoId));
  }
  async showMany(pairs) {
    const wanted = pairs.filter(([, id]) => id);
    if (!wanted.length) return;
    const rows = await getMany('thumbs', wanted.map(([, id]) => id));
    rows.forEach((row, i) => this.attach(wanted[i][0], row));
  }
  dispose() {
    this.dead = true;
    this.urls.forEach((u) => URL.revokeObjectURL(u));
    this.urls.clear();
  }
}

/** Decode a picked file into a bounded canvas. The browser applies EXIF orientation to <img>. */
async function decode(file) {
  const url = URL.createObjectURL(file);
  const img = new Image();
  try {
    img.src = url;
    await img.decode();
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    if (!w || !h) throw new Error('empty image');
    const k = Math.min(1, WORK_SIDE / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * k));
    canvas.height = Math.max(1, Math.round(h * k));
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas;
  } catch {
    throw friendlyError("Cette image n'a pas pu être ouverte. Essayer avec une autre photo.");
  } finally {
    img.removeAttribute('src');
    URL.revokeObjectURL(url);
  }
}

const release = (canvas) => { canvas.width = 0; canvas.height = 0; };

function toJpeg(canvas, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(async (blob) => {
      if (!blob) return reject(friendlyError("La photo n'a pas pu être préparée. Réessayer."));
      resolve(await blob.arrayBuffer());
    }, 'image/jpeg', quality);
  });
}

function round(source, sx, sy, sSize, out) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = out;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, out, out);
  ctx.beginPath();
  ctx.arc(out / 2, out / 2, out / 2, 0, Math.PI * 2);
  ctx.clip();
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, sx, sy, sSize, sSize, 0, 0, out, out);
  return canvas;
}

/** Full-screen crop step. Resolves to {full, thumb, mime}, or null when cancelled. */
export async function cropPhoto(file) {
  const picture = await decode(file);
  const dialog = tpl('t-crop');
  const stage = $('.crop-stage', dialog);
  const slider = $('input[type=range]', dialog);
  picture.className = 'crop-picture';
  stage.prepend(picture);
  const MAX = 6;
  let ring = 1, base = 1, zoom = 1, x = 0, y = 0; // x, y: picture centre relative to ring centre

  const paint = () => {
    const k = base * zoom;
    const limX = Math.max(0, (picture.width * k - ring) / 2);
    const limY = Math.max(0, (picture.height * k - ring) / 2);
    x = Math.min(limX, Math.max(-limX, x));
    y = Math.min(limY, Math.max(-limY, y));
    picture.style.transform = `translate(-50%, -50%) translate(${x}px, ${y}px) scale(${k})`;
    slider.value = String(Math.log(zoom) / Math.log(MAX));
  };
  const zoomTo = (next, ax = 0, ay = 0) => {
    next = Math.min(MAX, Math.max(1, next));
    x = ax - ((ax - x) * next) / zoom;
    y = ay - ((ay - y) * next) / zoom;
    zoom = next;
    paint();
  };
  const layout = () => {
    const before = ring;
    ring = $('.crop-ring', dialog).offsetWidth || 1;
    base = ring / Math.min(picture.width, picture.height);
    if (before > 1) { x *= ring / before; y *= ring / before; }
    paint();
  };

  const fingers = new Map();
  const local = (e) => {
    const r = stage.getBoundingClientRect();
    return { x: e.clientX - r.left - r.width / 2, y: e.clientY - r.top - r.height / 2 };
  };
  const summary = () => {
    const p = [...fingers.values()];
    const cx = p.reduce((s, q) => s + q.x, 0) / p.length;
    const cy = p.reduce((s, q) => s + q.y, 0) / p.length;
    return { cx, cy, d: p.length > 1 ? Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) : 0 };
  };
  stage.addEventListener('pointerdown', (e) => {
    stage.setPointerCapture(e.pointerId);
    fingers.set(e.pointerId, local(e));
  });
  stage.addEventListener('pointermove', (e) => {
    if (!fingers.has(e.pointerId)) return;
    const a = summary();
    fingers.set(e.pointerId, local(e));
    const b = summary();
    x += b.cx - a.cx;
    y += b.cy - a.cy;
    if (a.d && b.d) zoomTo((zoom * b.d) / a.d, b.cx, b.cy);
    else paint();
  });
  const lift = (e) => fingers.delete(e.pointerId);
  stage.addEventListener('pointerup', lift);
  stage.addEventListener('pointercancel', lift);
  slider.addEventListener('input', () => zoomTo(MAX ** Number(slider.value)));
  $('[data-zoom="out"]', dialog).onclick = () => zoomTo(zoom / 1.2);
  $('[data-zoom="in"]', dialog).onclick = () => zoomTo(zoom * 1.2);
  addEventListener('resize', layout);

  try {
    const ok = await openDialog(dialog, layout);
    if (!ok) return null;
    const k = base * zoom;
    const size = ring / k;
    const sx = picture.width / 2 - x / k - size / 2;
    const sy = picture.height / 2 - y / k - size / 2;
    const big = round(picture, sx, sy, size, FULL);
    const small = round(big, 0, 0, FULL, THUMB);
    const photo = { mime: 'image/jpeg', full: await toJpeg(big, 0.86), thumb: await toJpeg(small, 0.8) };
    release(big);
    release(small);
    return photo;
  } finally {
    removeEventListener('resize', layout);
    release(picture);
  }
}
