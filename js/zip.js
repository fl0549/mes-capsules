// Minimal ZIP support: writes uncompressed archives, reads stored and deflated ones.
import { friendlyError } from './util.js';

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;
const MAX_BYTES = 0xf0000000;

export class ZipWriter {
  parts = [];
  batch = [];
  central = [];
  offset = 0;

  add(name, data) {
    const bytes = new Uint8Array(data);
    const nameBytes = new TextEncoder().encode(name);
    const crc = crc32(bytes);
    const header = (central) => {
      const size = central ? 46 : 30;
      const buf = new Uint8Array(size + nameBytes.length);
      const v = new DataView(buf.buffer);
      let p = 0;
      const u16 = (n) => { v.setUint16(p, n, true); p += 2; };
      const u32 = (n) => { v.setUint32(p, n, true); p += 4; };
      u32(central ? 0x02014b50 : 0x04034b50);
      if (central) u16(20);
      u16(20); u16(0x0800); u16(0); u16(0); u16(DOS_DATE);
      u32(crc); u32(bytes.length); u32(bytes.length); u16(nameBytes.length); u16(0);
      if (central) { u16(0); u16(0); u16(0); u32(0); u32(this.offset); }
      buf.set(nameBytes, size);
      return buf;
    };
    this.central.push(header(true));
    const local = header(false);
    this.batch.push(local, bytes);
    this.offset += local.length + bytes.length;
    if (this.offset > MAX_BYTES || this.central.length > 65000) {
      throw friendlyError('La collection est trop grande pour tenir dans un seul fichier.');
    }
  }
  /** Hand buffered bytes over to a Blob so they can leave the JS heap. */
  flush() {
    if (this.batch.length) this.parts.push(new Blob(this.batch));
    this.batch = [];
  }
  finish(type) {
    this.flush();
    const size = this.central.reduce((s, c) => s + c.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, this.central.length, true);
    end.setUint16(10, this.central.length, true);
    end.setUint32(12, size, true);
    end.setUint32(16, this.offset, true);
    return new Blob([...this.parts, ...this.central, end], { type });
  }
}

const damaged = () => friendlyError('Ce fichier est abîmé ou incomplet.');

export class ZipReader {
  static async open(file) {
    const tailStart = Math.max(0, file.size - 65557);
    const tail = new DataView(await file.slice(tailStart).arrayBuffer());
    let e = tail.byteLength - 22;
    while (e >= 0 && tail.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw friendlyError("Ce fichier n'est pas une sauvegarde de Mes Capsules.");
    const count = tail.getUint16(e + 10, true);
    const size = tail.getUint32(e + 12, true);
    const start = tail.getUint32(e + 16, true);
    if (start + size > tailStart + e) throw damaged();
    const dir = await file.slice(start, start + size).arrayBuffer();
    const v = new DataView(dir);
    const zip = new ZipReader();
    zip.file = file;
    zip.entries = new Map();
    let p = 0;
    for (let i = 0; i < count; i++) {
      if (p + 46 > dir.byteLength || v.getUint32(p, true) !== 0x02014b50) throw damaged();
      const nameLen = v.getUint16(p + 28, true);
      const name = new TextDecoder().decode(new Uint8Array(dir, p + 46, Math.min(nameLen, dir.byteLength - p - 46)));
      zip.entries.set(name, {
        method: v.getUint16(p + 10, true), crc: v.getUint32(p + 16, true),
        packed: v.getUint32(p + 20, true), size: v.getUint32(p + 24, true), offset: v.getUint32(p + 42, true),
      });
      p += 46 + nameLen + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    }
    return zip;
  }

  /** Read one entry and check its length and checksum. */
  async read(name, limit) {
    const e = this.entries.get(name);
    if (!e || e.size > limit || e.packed > limit) throw damaged();
    const head = new DataView(await this.file.slice(e.offset, e.offset + 30).arrayBuffer());
    if (head.byteLength < 30 || head.getUint32(0, true) !== 0x04034b50) throw damaged();
    const start = e.offset + 30 + head.getUint16(26, true) + head.getUint16(28, true);
    const packed = this.file.slice(start, start + e.packed);
    let data;
    if (e.method === 0) data = await packed.arrayBuffer();
    else if (e.method === 8) data = await inflate(packed, e.size);
    else throw damaged();
    if (data.byteLength !== e.size || crc32(new Uint8Array(data)) !== e.crc) throw damaged();
    return data;
  }
}

async function inflate(blob, size) {
  const out = new Uint8Array(size);
  let n = 0;
  try {
    const reader = blob.stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (n + value.length > size) { reader.cancel(); throw damaged(); }
      out.set(value, n);
      n += value.length;
    }
  } catch { throw damaged(); }
  if (n !== size) throw damaged();
  return out.buffer;
}
