// What an uploaded file really is, checked before any parser or AI provider sees it (#678). The name and the browser's
// type are only claims, and the 10 MB upload limit says nothing about what a zipped file (XLSX, DOCX) unpacks to.

import { inflateRawSync } from 'node:zlib';

export type FileKind = 'csv' | 'xlsx' | 'docx' | 'pdf' | 'image';

/** Far above any holdings export, low enough that parsing it cannot exhaust the function's memory. */
export const MAX_UNZIPPED_BYTES = 30 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 2000;

const LOCAL_HEADER = 0x04034b50;
const CENTRAL_HEADER = 0x02014b50;
const END_OF_DIRECTORY = 0x06054b50;
const HEIF_BRANDS = ['heic', 'heix', 'mif1', 'heif'];

const startsWith = (buffer: Buffer, signature: readonly number[]): boolean => signature.every((byte, i) => buffer[i] === byte);
const ascii = (buffer: Buffer, from: number, to: number): string => buffer.toString('latin1', from, to);

/** The image type the AI providers can read, taken from the content; null for anything else. */
export function sniffImageType(buffer: Buffer): string | null {
  if (startsWith(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (startsWith(buffer, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (ascii(buffer, 0, 4) === 'RIFF' && ascii(buffer, 8, 12) === 'WEBP') return 'image/webp';
  if (['GIF87a', 'GIF89a'].includes(ascii(buffer, 0, 6))) return 'image/gif';
  if (ascii(buffer, 4, 8) === 'ftyp' && HEIF_BRANDS.includes(ascii(buffer, 8, 12))) return 'image/heic';
  return null;
}

type ZipVerdict = 'ok' | 'too_large' | 'unreadable';

/** Unpacks every entry against one shared budget: the sizes a zip declares can be forged, the output cannot. */
function inspectZip(buffer: Buffer): ZipVerdict {
  try {
    const end = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    if (end < 0 || buffer.readUInt32LE(end) !== END_OF_DIRECTORY) return 'unreadable';
    const entries = buffer.readUInt16LE(end + 10);
    if (entries > MAX_ZIP_ENTRIES) return 'too_large';

    let at = buffer.readUInt32LE(end + 16);
    let remaining = MAX_UNZIPPED_BYTES;
    for (let i = 0; i < entries; i++) {
      if (buffer.readUInt32LE(at) !== CENTRAL_HEADER) return 'unreadable';
      const method = buffer.readUInt16LE(at + 10);
      const packed = buffer.readUInt32LE(at + 20);
      const local = buffer.readUInt32LE(at + 42);
      if (buffer.readUInt32LE(local) !== LOCAL_HEADER) return 'unreadable';
      const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
      if (start + packed > buffer.length) return 'unreadable';
      const data = buffer.subarray(start, start + packed);
      if (method !== 0 && method !== 8) return 'unreadable';
      const size = method === 0 ? data.length : inflateRawSync(data, { maxOutputLength: remaining + 1 }).length;
      remaining -= size;
      if (remaining < 0) return 'too_large';
      at += 46 + buffer.readUInt16LE(at + 28) + buffer.readUInt16LE(at + 30) + buffer.readUInt16LE(at + 32);
    }
    return 'ok';
  } catch (err) {
    return err instanceof RangeError && 'code' in err && err.code === 'ERR_BUFFER_TOO_LARGE' ? 'too_large' : 'unreadable';
  }
}

/** A plain-language reason to refuse the file, or null when its content fits its kind. */
export function checkFileContent(kind: FileKind, buffer: Buffer): string | null {
  if (kind === 'csv') {
    return buffer.includes(0) ? "That file doesn't look like a CSV. Export your holdings as CSV or XLSX from your broker." : null;
  }
  if (kind === 'image') return sniffImageType(buffer) ? null : 'Use a PNG, JPG, WebP, GIF or HEIC image.';
  if (kind === 'pdf') {
    return buffer.subarray(0, 1024).includes('%PDF-') ? null : 'Could not read that PDF. The file is not a PDF.';
  }
  const label = kind.toUpperCase();
  const corrupt = `Could not read that ${label} file. It may be corrupted or not a real .${kind} file.`;
  if (buffer.length < 4 || buffer.readUInt32LE(0) !== LOCAL_HEADER) return corrupt;
  const verdict = inspectZip(buffer);
  if (verdict === 'too_large') return `That ${label} file is too large once unpacked. Export only your holdings and upload that.`;
  return verdict === 'ok' ? null : corrupt;
}
