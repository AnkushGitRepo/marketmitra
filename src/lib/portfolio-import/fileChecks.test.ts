import { crc32, deflateRawSync } from 'node:zlib';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { MAX_UNZIPPED_BYTES, checkFileContent, sniffImageType } from './fileChecks';

interface Entry {
  name: string;
  content: Buffer;
  /** The unpacked size the zip claims, which a zip bomb lies about. */
  declared?: number;
}

/** A zip built by hand. `count` lets a test lie about how many entries the directory holds. */
function archive(entries: readonly Entry[], count = entries.length): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const { name, content, declared = content.length } of entries) {
    const label = Buffer.from(name);
    const data = deflateRawSync(content);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(declared, 22);
    local.writeUInt16LE(label.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(declared, 24);
    central.writeUInt16LE(label.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, label, data);
    centrals.push(central, label);
    offset += local.length + label.length + data.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(count, 8);
  end.writeUInt16LE(count, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

const zip = (content: Buffer, declared?: number): Buffer => archive([{ name: 'xl/sheet1.xml', content, declared }]);

const SMALL: Entry = { name: 'a.xml', content: Buffer.from('<a/>') };
const bombEntry = (): Entry => ({ name: 'xl/sheet1.xml', content: Buffer.alloc(MAX_UNZIPPED_BYTES + 1) });

/** A ZIP64 archive whose classic record still points at a harmless directory, which JSZip never reads. */
function zip64Decoy(): Buffer {
  const whole = archive([bombEntry(), SMALL]);
  const classic = whole.subarray(whole.length - 22);
  const directoryAt = classic.readUInt32LE(16);
  const directory = whole.subarray(directoryAt, whole.length - 22);
  const firstRecord = 46 + directory.readUInt16LE(28);
  const bombRecord = directory.subarray(0, firstRecord);
  const smallRecord = directory.subarray(firstRecord);
  const body = Buffer.concat([whole.subarray(0, directoryAt), smallRecord, bombRecord]);

  const record = Buffer.alloc(56);
  record.writeUInt32LE(0x06064b50, 0);
  record.writeUInt32LE(44, 4);
  record.writeUInt32LE(1, 24);
  record.writeUInt32LE(1, 32);
  record.writeUInt32LE(bombRecord.length, 40);
  record.writeUInt32LE(directoryAt + smallRecord.length, 48);
  const locator = Buffer.alloc(20);
  locator.writeUInt32LE(0x07064b50, 0);
  locator.writeUInt32LE(body.length, 8);
  locator.writeUInt32LE(1, 16);
  const end = Buffer.from(classic);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(0xffffffff, 12);
  end.writeUInt32LE(directoryAt, 16);
  return Buffer.concat([body, record, locator, end]);
}

/** Bytes put before a zip. JSZip shifts every offset past them; a reader that does not sees the decoy. */
function prefixedDecoy(): Buffer {
  const real = archive([bombEntry()]);
  const at = real.readUInt32LE(real.length - 6);
  const decoy = archive([SMALL]);
  const decoyAt = decoy.readUInt32LE(decoy.length - 6);
  const prefix = Buffer.alloc(at + 100);
  decoy.copy(prefix, 0, 0, decoyAt);
  decoy.copy(prefix, at, decoyAt, decoy.length - 22);
  return Buffer.concat([prefix, real]);
}

const bytes = (...values: number[]) => Buffer.from(values);
const PNG = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0);

describe('sniffImageType (#678)', () => {
  it.each([
    [PNG, 'image/png'],
    [bytes(0xff, 0xd8, 0xff, 0xe0, 0, 0), 'image/jpeg'],
    [Buffer.from('RIFF\0\0\0\0WEBPVP8 '), 'image/webp'],
    [Buffer.from('GIF89a..'), 'image/gif'],
    [Buffer.from('\0\0\0\x18ftypheic\0\0'), 'image/heic'],
  ])('reads the type from the content', (buffer, type) => {
    expect(sniffImageType(buffer)).toBe(type);
  });

  it('refuses anything else, such as an SVG', () => {
    expect(sniffImageType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull();
    expect(sniffImageType(Buffer.from('\0\0\0\x18ftypmp42\0\0'))).toBeNull();
  });
});

describe('checkFileContent (#678)', () => {
  it('accepts content that matches its kind', async () => {
    expect(await checkFileContent('xlsx', zip(Buffer.from('<a/>')))).toBeNull();
    expect(await checkFileContent('docx', zip(Buffer.from('<a/>')))).toBeNull();
    expect(await checkFileContent('pdf', Buffer.from('%PDF-1.7\n'))).toBeNull();
    expect(await checkFileContent('csv', Buffer.from('Symbol,Qty\nTCS,1'))).toBeNull();
    expect(await checkFileContent('image', PNG)).toBeNull();
  });

  it('accepts a workbook written by the spreadsheet library', async () => {
    const workbook = new ExcelJS.Workbook();
    workbook.addWorksheet('Holdings').addRow(['TCS', 1]);
    expect(await checkFileContent('xlsx', Buffer.from(await workbook.xlsx.writeBuffer()))).toBeNull();
  });

  it.each([false, true])('accepts a document with folders and empty parts (data descriptors: %s)', async (streamFiles) => {
    const document = new JSZip();
    document.folder('word')!.file('document.xml', '<w/>').file('empty.xml', '');
    document.file('word/media/logo.png', PNG, { compression: 'STORE' });
    const buffer = await document.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', streamFiles });
    expect(await checkFileContent('docx', buffer)).toBeNull();
  });

  it.each(['xlsx', 'docx', 'pdf', 'image'] as const)('refuses a %s whose content is something else', async (kind) => {
    expect(await checkFileContent(kind, Buffer.from('MZ this is a program'))).toEqual(expect.any(String));
  });

  it('refuses a binary file named as a CSV', async () => {
    expect(await checkFileContent('csv', bytes(0x50, 0x4b, 3, 4, 0, 0, 0))).toContain('CSV');
  });

  it('refuses a workbook that unpacks too large, even when it declares a small size', async () => {
    const bomb = Buffer.alloc(MAX_UNZIPPED_BYTES + 1);
    expect(await checkFileContent('xlsx', zip(bomb))).toContain('too large');
    expect(await checkFileContent('xlsx', zip(bomb, 10))).toContain('too large');
  });

  it.each([0, 1])('unpacks every entry when the directory claims to hold %i', async (count) => {
    expect(await checkFileContent('xlsx', archive([SMALL, bombEntry()], count))).toContain('too large');
  });

  it('adds up all the entries against one budget', async () => {
    const half = Buffer.alloc(MAX_UNZIPPED_BYTES / 2 + 1);
    const buffer = archive([
      { name: 'a.xml', content: half },
      { name: 'b.xml', content: half },
    ]);
    expect(await checkFileContent('xlsx', buffer)).toContain('too large');
  });

  // The parsers throw on this from a timer, where no try/catch of ours could reach it.
  it('refuses an entry whose declared size is wrong', async () => {
    expect(await checkFileContent('xlsx', zip(Buffer.from('<a/>'), 3))).toContain('corrupted');
  });

  it('follows ZIP64 records to the directory the parsers read', async () => {
    expect(await checkFileContent('xlsx', zip64Decoy())).toContain('too large');
  });

  it('follows the offset shift for bytes put before the zip', async () => {
    expect(await checkFileContent('xlsx', prefixedDecoy())).toContain('too large');
  });

  it('refuses a flood of directory records before reading them', async () => {
    const entries = Array.from({ length: 2001 }, (_, i) => ({ name: `${i}.xml`, content: Buffer.from('<a/>') }));
    expect(await checkFileContent('xlsx', archive(entries, 1))).toContain('too large');
  });

  // Overlapping entries would make the size check inflate the same bytes again for every name (#1096).
  it('refuses entries that share their compressed bytes', async () => {
    const whole = archive([{ name: '0.xml', content: Buffer.alloc(200_000, 'a') }]);
    const directoryAt = whole.readUInt32LE(whole.length - 6);
    const record = whole.subarray(directoryAt, whole.length - 22);
    const endOf = (records: readonly Buffer[]): Buffer => {
      const end = Buffer.from(whole.subarray(whole.length - 22));
      end.writeUInt16LE(records.length, 8);
      end.writeUInt16LE(records.length, 10);
      end.writeUInt32LE(Buffer.concat(records).length, 12);
      return end;
    };
    // The reader takes a name from the local header, which they share, unless a Unicode path field renames it.
    const records = Array.from({ length: 5 }, (_, i) => {
      const name = Buffer.from(`${i}.xml`);
      const field = Buffer.alloc(9);
      field.writeUInt16LE(0x7075, 0);
      field.writeUInt16LE(5 + name.length, 2);
      field.writeUInt8(1, 4);
      field.writeUInt32LE(crc32('0.xml'), 5);
      const copy = Buffer.concat([record, field, name]);
      copy.writeUInt16LE(field.length + name.length, 30);
      return copy;
    });
    expect(Object.keys((await JSZip.loadAsync(Buffer.concat([whole.subarray(0, directoryAt), ...records, endOf(records)]))).files)).toHaveLength(5);
    const shared = Buffer.concat([whole.subarray(0, directoryAt), ...records, endOf(records)]);
    expect(await checkFileContent('xlsx', shared)).toContain('corrupted');
  });

  it('refuses a damaged zip', async () => {
    const whole = zip(Buffer.from('<a/>'));
    expect(await checkFileContent('xlsx', whole.subarray(0, 40))).toEqual(expect.any(String));
  });
});
