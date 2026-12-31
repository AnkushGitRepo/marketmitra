// What an uploaded file really is, checked before any parser or AI provider sees it (#678). The name and the browser's
// type are only claims, and the 10 MB upload limit says nothing about what a zipped file (XLSX, DOCX) unpacks to.

import { inflateRawSync } from 'node:zlib';
import JSZip from 'jszip';

export type FileKind = 'csv' | 'xlsx' | 'docx' | 'pdf' | 'image';

/** Far above any holdings export, low enough that parsing it cannot exhaust the function's memory. */
export const MAX_UNZIPPED_BYTES = 30 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 2000;

const LOCAL_HEADER = 0x04034b50;
const CENTRAL_HEADER = Buffer.from([0x50, 0x4b, 0x01, 0x02]);
/** The two ways an entry may be packed, as JSZip names them. */
const STORED = '\x00\x00';
const DEFLATED = '\x08\x00';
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

/** What JSZip holds for an entry before unpacking it. Not in its types; an empty entry or folder holds a promise of ''. */
interface PackedEntry {
  compressedContent: Uint8Array;
  uncompressedSize: number;
  compression: { magic: string };
}

/** Whether the directory has more records than any real document, whatever count the zip claims. */
function hasTooManyRecords(buffer: Buffer): boolean {
  let at = -1;
  for (let seen = 0; seen <= MAX_ZIP_ENTRIES; seen++) {
    at = buffer.indexOf(CENTRAL_HEADER, at + 1);
    if (at < 0) return false;
  }
  return true;
}

/**
 * Unpacks every entry against one shared budget. The entries come from the call the XLSX and DOCX parsers make
 * (`JSZip.loadAsync`), so this measures what they would unpack, whatever the zip's own counts and offsets claim.
 */
async function inspectZip(buffer: Buffer): Promise<ZipVerdict> {
  // Every record JSZip reads starts with the signature, so this bounds its own work too.
  if (hasTooManyRecords(buffer)) return 'too_large';
  try {
    const { files } = await JSZip.loadAsync(buffer);
    let remaining = MAX_UNZIPPED_BYTES;
    // Entries of a real zip never overlap, so together they hold fewer bytes than the file. Without this, many names
    // for one stream would have the same bytes inflated again and again (#1096).
    let unread = buffer.length;
    for (const file of Object.values(files)) {
      const packed = (file as unknown as { _data: PackedEntry | PromiseLike<unknown> })._data;
      if ('then' in packed) continue;
      const { compressedContent, uncompressedSize, compression } = packed;
      if (compression.magic !== STORED && compression.magic !== DEFLATED) return 'unreadable';
      unread -= compressedContent.length;
      if (unread < 0) return 'unreadable';
      const size =
        compression.magic === STORED
          ? compressedContent.length
          : inflateRawSync(compressedContent, { maxOutputLength: remaining + 1 }).length;
      remaining -= size;
      if (remaining < 0) return 'too_large';
      // JSZip throws on a wrong size from a timer, where the parser's caller cannot catch it.
      if (size !== uncompressedSize) return 'unreadable';
    }
    return 'ok';
  } catch (err) {
    return err instanceof RangeError && 'code' in err && err.code === 'ERR_BUFFER_TOO_LARGE' ? 'too_large' : 'unreadable';
  }
}

/** A plain-language reason to refuse the file, or null when its content fits its kind. */
export async function checkFileContent(kind: FileKind, buffer: Buffer): Promise<string | null> {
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
  const verdict = await inspectZip(buffer);
  if (verdict === 'too_large') return `That ${label} file is too large once unpacked. Export only your holdings and upload that.`;
  return verdict === 'ok' ? null : corrupt;
}
