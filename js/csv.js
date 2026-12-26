// Streaming CSV reader for the reference catalogue. Columns are found by their header name.
import { friendlyError, norm } from './util.js';
import { refKey } from './refkey.js';

export const pause = () => new Promise((r) => setTimeout(r));

const COLUMNS = {
  maison: ['maison', 'producteur', 'marque', 'champagne'],
  numero: ['numero', 'n', 'no', 'num', 'n lambert', 'no lambert', 'numero lambert', 'lambert'],
  description: ['description', 'designation', 'libelle', 'nom'],
  couleur: ['couleur', 'couleurs'],
  cote: ['cote', 'prix', 'valeur', 'cote euros', 'cote en euros', 'cote eur'],
  edition: ['edition', 'source'],
};

/** Splits text into records, whatever the size of the pieces it receives. */
export class CsvParser {
  cells = [];
  cell = '';
  quoted = false; // inside quotes
  closing = false; // a quote was just seen inside quotes: either its end or an escaped quote
  fresh = true; // nothing read yet in this cell
  line = 1;
  startLine = 1;
  skipLF = false;
  constructor(delimiter, onRecord) { this.delimiter = delimiter; this.onRecord = onRecord; }

  push(text) {
    const D = this.delimiter;
    let from = 0;
    const take = (to) => { if (to > from) this.cell += text.slice(from, to); };
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (this.skipLF) {
        this.skipLF = false;
        if (c === '\n') { from = i + 1; continue; }
      }
      if (this.quoted) {
        if (this.closing) {
          this.closing = false;
          if (c === '"') { this.cell += '"'; from = i + 1; continue; }
          this.quoted = false;
          from = i;
        } else {
          if (c === '\n') this.line++;
          if (c === '"') { take(i); from = i + 1; this.closing = true; }
          continue;
        }
      }
      if (c === '"' && this.fresh) { this.quoted = true; this.fresh = false; this.quoteLine = this.line; from = i + 1; } 
      else if (c === D) { take(i); from = i + 1; this.endCell(); }
      else if (c === '\n' || c === '\r') { take(i); from = i + 1; this.skipLF = c === '\r'; this.line++; this.endRecord(); }
      else if (c !== ' ') this.fresh = false;
    }
    take(text.length);
  }
  endCell() { this.cells.push(this.cell.trim()); this.cell = ''; this.fresh = true; }
  endRecord() {
    this.endCell();
    if (this.cells.some(Boolean)) this.onRecord(this.cells, this.startLine);
    this.cells = [];
    this.startLine = this.line;
  }
  end() {
    if (this.quoted && !this.closing) {
      throw friendlyError(`Un guillemet ouvert à la ligne ${this.quoteLine} n'est jamais refermé.`);
    }
    if (this.cell || this.cells.length) this.endRecord();
  }
}

/** "3,50 €", "1 234,5" or "1.234,50" to a number. null when empty, NaN when unreadable. */
export function parseEuros(text) {
  let t = text.replace(/[\s\u00a0\u202f€]/g, '');
  if (!t || t === '-') return null;
  if (t.includes(',') && t.includes('.')) {
    const thousands = t.lastIndexOf(',') > t.lastIndexOf('.') ? '.' : ',';
    t = t.split(thousands).join('');
  }
  t = t.replace(',', '.');
  const n = /^\d+(\.\d+)?$/.test(t) ? Math.round(Number(t) * 100) / 100 : NaN;
  return n <= 1e6 ? n : NaN;
}

function detectDelimiter(head) {
  const first = head.split(/\r|\n/).find((l) => l.trim()) ?? '';
  const count = (d) => first.split(d).length;
  return [';', ',', '\t'].sort((a, b) => count(b) - count(a))[0];
}

function mapHeader(cells) {
  const names = cells.map(norm);
  const map = {};
  for (const [field, aliases] of Object.entries(COLUMNS)) {
    const at = names.findIndex((n) => aliases.includes(n));
    if (at >= 0) map[field] = at;
  }
  if (map.maison === undefined || map.numero === undefined) {
    throw friendlyError('La première ligne du fichier doit nommer les colonnes, avec au moins « maison » et « numero ».');
  }
  return map;
}

/** Read a CSV file into clean rows. Returns {rows, rejected, reasons}; writes nothing. */
export async function readCatalogueCsv(file, onProgress = () => {}) {
  if (file.size > 1e8) throw friendlyError('Ce fichier est trop gros (100 Mo au maximum).');
  try {
    return await parseWith(file, 'utf-8', onProgress);
  } catch (e) {
    // Excel on Windows often saves accents in its own encoding.
    if (e instanceof TypeError) return parseWith(file, 'windows-1252', onProgress);
    throw e;
  }
}

async function parseWith(file, encoding, onProgress) {
  const decoder = new TextDecoder(encoding, { fatal: true });
  const rows = [];
  const seen = new Set();
  const reasons = [];
  let rejected = 0;
  let header = null;
  let width = 0;
  const reject = (line, why) => {
    rejected += 1;
    if (reasons.length < 20) reasons.push(`Ligne ${line} : ${why}`);
  };
  const onRecord = (cells, line) => {
    if (!header) { header = mapHeader(cells); width = cells.length; return; }
    if (cells.length > width && cells.slice(width).some(Boolean)) return reject(line, 'trop de colonnes');
    const at = (field) => cells[header[field]] ?? '';
    const maison = at('maison');
    const numero = at('numero');
    if (!maison) return reject(line, 'maison absente');
    if (!numero) return reject(line, 'numéro absent');
    const description = [at('description'), at('couleur')].filter(Boolean).join(', ');
    const edition = at('edition');
    if (maison.length > 200 || numero.length > 60 || description.length > 1000 || edition.length > 100) return reject(line, 'texte trop long');
    const cote = parseEuros(at('cote'));
    if (Number.isNaN(cote)) return reject(line, `cote illisible « ${at('cote').slice(0, 20)} »`);
    const key = refKey(maison, numero);
    if (!key) return reject(line, 'maison ou numéro illisible');
    if (seen.has(key)) return reject(line, `${maison} n° ${numero} déjà présent plus haut`);
    seen.add(key);
    rows.push({ key, maison, numero, description, cote, edition });
  };
  let parser = null;
  const STEP = 262144;
  for (let at = 0; at < file.size || at === 0; at += STEP) {
    const last = at + STEP >= file.size;
    const text = decoder.decode(await file.slice(at, at + STEP).arrayBuffer(), { stream: !last });
    if (text.includes('\0')) throw friendlyError("Ce fichier n'est pas un fichier CSV.");
    parser ??= new CsvParser(detectDelimiter(text), onRecord);
    parser.push(text);
    onProgress(Math.min(1, (at + STEP) / file.size));
    await pause();
    if (last) break;
  }
  parser.end();
  if (!header) throw friendlyError('Ce fichier est vide.');
  if (!rows.length) throw friendlyError(`Aucune ligne utilisable dans ce fichier.${reasons.length ? ` ${reasons[0]}.` : ''}`);
  return { rows, rejected, reasons };
}
