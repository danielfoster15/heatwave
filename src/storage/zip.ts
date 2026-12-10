/**
 * A small ZIP writer and reader for set files.
 *
 * Writing stores files as they are (audio is already compressed) and builds the archive from
 * Blob parts, so large songs are never copied in memory. Reading also handles deflated entries,
 * so a set file that was unzipped and zipped again (e.g. with a computer's "Compress" command)
 * still opens.
 */

const LOCAL_HEADER = 0x04034b50;
const CENTRAL_HEADER = 0x02014b50;
const END_OF_CENTRAL_DIR = 0x06054b50;
const UTF8_NAMES = 0x0800;
const MAX_32 = 0xffffffff;

export class ZipFormatError extends Error {}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** CRC-32 as used by ZIP; pass the previous result to continue over more data. */
export function crc32(data: Uint8Array, previous = 0): number {
  let c = ~previous;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return ~c >>> 0;
}

async function crcOfBlob(blob: Blob): Promise<number> {
  const reader = blob.stream().getReader();
  let crc = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return crc;
    crc = crc32(value, crc);
  }
}

function dosDateTime(d: Date): [date: number, time: number] {
  const year = Math.min(Math.max(d.getFullYear(), 1980), 2107);
  const date = ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
  return [date, time];
}

export interface ZipInput {
  /** Path inside the archive, with / between folders. */
  name: string;
  data: Blob;
}

/** Builds a ZIP archive (stored, not compressed) of the given files. */
export async function createZip(files: ZipInput[], modified = new Date()): Promise<Blob> {
  const encoder = new TextEncoder();
  const [date, time] = dosDateTime(modified);
  const body: BlobPart[] = [];
  const central: Uint8Array<ArrayBuffer>[] = [];
  let offset = 0;

  for (const file of files) {
    const name = encoder.encode(file.name);
    const size = file.data.size;
    if (size >= MAX_32 || offset + 30 + name.length + size >= MAX_32) {
      throw new ZipFormatError('This set is too large to export as one file.');
    }
    const crc = await crcOfBlob(file.data);

    const local = new Uint8Array(30 + name.length);
    const l = new DataView(local.buffer);
    l.setUint32(0, LOCAL_HEADER, true);
    l.setUint16(4, 20, true); // version needed to extract
    l.setUint16(6, UTF8_NAMES, true);
    l.setUint16(8, 0, true); // stored
    l.setUint16(10, time, true);
    l.setUint16(12, date, true);
    l.setUint32(14, crc, true);
    l.setUint32(18, size, true);
    l.setUint32(22, size, true);
    l.setUint16(26, name.length, true);
    local.set(name, 30);

    const entry = new Uint8Array(46 + name.length);
    const c = new DataView(entry.buffer);
    c.setUint32(0, CENTRAL_HEADER, true);
    c.setUint16(4, 20, true); // version made by
    c.setUint16(6, 20, true);
    c.setUint16(8, UTF8_NAMES, true);
    c.setUint16(10, 0, true);
    c.setUint16(12, time, true);
    c.setUint16(14, date, true);
    c.setUint32(16, crc, true);
    c.setUint32(20, size, true);
    c.setUint32(24, size, true);
    c.setUint16(28, name.length, true);
    c.setUint32(42, offset, true);
    entry.set(name, 46);

    body.push(local, file.data);
    central.push(entry);
    offset += local.length + size;
  }

  const centralSize = central.reduce((n, e) => n + e.length, 0);
  if (offset + centralSize >= MAX_32 || files.length >= 0xffff) {
    throw new ZipFormatError('This set is too large to export as one file.');
  }
  const end = new Uint8Array(22);
  const e = new DataView(end.buffer);
  e.setUint32(0, END_OF_CENTRAL_DIR, true);
  e.setUint16(8, files.length, true);
  e.setUint16(10, files.length, true);
  e.setUint32(12, centralSize, true);
  e.setUint32(16, offset, true);
  return new Blob([...body, ...central, end], { type: 'application/zip' });
}

export interface ZipEntry {
  name: string;
  /** Uncompressed size, bytes. */
  size: number;
  /** The entry's contents (read lazily). */
  blob(): Promise<Blob>;
}

async function view(blob: Blob, start: number, end: number): Promise<DataView> {
  return new DataView(await blob.slice(start, end).arrayBuffer());
}

const damaged = () => new ZipFormatError('The zip file is damaged.');

/** Lists the files in a ZIP archive. Contents are read only when asked for. */
export async function readZip(zip: Blob): Promise<ZipEntry[]> {
  const tailStart = Math.max(0, zip.size - 22 - 0xffff);
  const tail = await view(zip, tailStart, zip.size);
  let end = -1;
  for (let i = tail.byteLength - 22; i >= 0; i--) {
    if (tail.getUint32(i, true) === END_OF_CENTRAL_DIR) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new ZipFormatError('Not a zip file.');

  const count = tail.getUint16(end + 10, true);
  const centralSize = tail.getUint32(end + 12, true);
  const centralOffset = tail.getUint32(end + 16, true);
  if (count === 0xffff || centralSize === MAX_32 || centralOffset === MAX_32) {
    throw new ZipFormatError('This zip format (ZIP64) is not supported.');
  }
  if (centralOffset + centralSize > zip.size) throw damaged();

  const dir = await view(zip, centralOffset, centralOffset + centralSize);
  const decoder = new TextDecoder();
  const entries: ZipEntry[] = [];
  let p = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > dir.byteLength || dir.getUint32(p, true) !== CENTRAL_HEADER) throw damaged();
    const flags = dir.getUint16(p + 8, true);
    const method = dir.getUint16(p + 10, true);
    const compressedSize = dir.getUint32(p + 20, true);
    const size = dir.getUint32(p + 24, true);
    const nameLength = dir.getUint16(p + 28, true);
    const extraLength = dir.getUint16(p + 30, true);
    const commentLength = dir.getUint16(p + 32, true);
    const localOffset = dir.getUint32(p + 42, true);
    if (p + 46 + nameLength > dir.byteLength) throw damaged();
    const name = decoder.decode(new Uint8Array(dir.buffer, dir.byteOffset + p + 46, nameLength));
    p += 46 + nameLength + extraLength + commentLength;
    if (name.endsWith('/')) continue; // a folder
    entries.push({ name, size, blob: () => entryData(zip, localOffset, compressedSize, method, flags) });
  }
  return entries;
}

async function entryData(zip: Blob, offset: number, compressedSize: number, method: number, flags: number): Promise<Blob> {
  if (flags & 1) throw new ZipFormatError('Password-protected zip files are not supported.');
  const head = await view(zip, offset, offset + 30);
  if (head.byteLength < 30 || head.getUint32(0, true) !== LOCAL_HEADER) throw damaged();
  const start = offset + 30 + head.getUint16(26, true) + head.getUint16(28, true);
  if (start + compressedSize > zip.size) throw damaged();
  const raw = zip.slice(start, start + compressedSize);
  if (method === 0) return raw;
  if (method === 8) return new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
  throw new ZipFormatError(`This zip compression method (${method}) is not supported.`);
}
