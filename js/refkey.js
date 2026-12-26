// The identity of a catalogue entry: house + number, tolerant to accents, case and "2.a" / "2a" / "02a".
import { norm } from './util.js';

export const houseKey = (maison) => norm(maison).replace(/^champagne (?=.)/, '');
export const numberKey = (numero) =>
  String(numero ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f\s]/g, '')
    .replace(/^n[°º]/, '')
    .replace(/,/g, '.')
    .replace(/(\d)\.(?=[a-z])/g, '$1')
    .replace(/[^a-z0-9.\/+*'-]/g, '')
    .replace(/^0+(?=\d)/, '');

export function refKey(maison, numero) {
  const h = houseKey(maison);
  const n = numberKey(numero);
  return h && n ? `${h}|${n}` : '';
}
