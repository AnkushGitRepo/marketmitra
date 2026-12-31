import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { MAX_UNZIPPED_BYTES, checkFileContent, sniffImageType } from './fileChecks';

/** A one-file zip. `declared` lets a test lie about the unpacked size, as a zip bomb would. */
function zip(content: Buffer, declared = content.length): Buffer {
  const name = Buffer.from('xl/sheet1.xml');
  const data = deflateRawSync(content);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(declared, 22);
  local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(declared, 24);
  central.writeUInt16LE(name.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + name.length, 12);
  end.writeUInt32LE(local.length + name.length + data.length, 16);
  return Buffer.concat([local, name, data, central, name, end]);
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
  it('accepts content that matches its kind', () => {
    expect(checkFileContent('xlsx', zip(Buffer.from('<a/>')))).toBeNull();
    expect(checkFileContent('docx', zip(Buffer.from('<a/>')))).toBeNull();
    expect(checkFileContent('pdf', Buffer.from('%PDF-1.7\n'))).toBeNull();
    expect(checkFileContent('csv', Buffer.from('Symbol,Qty\nTCS,1'))).toBeNull();
    expect(checkFileContent('image', PNG)).toBeNull();
  });

  it.each(['xlsx', 'docx', 'pdf', 'image'] as const)('refuses a %s whose content is something else', (kind) => {
    expect(checkFileContent(kind, Buffer.from('MZ this is a program'))).toEqual(expect.any(String));
  });

  it('refuses a binary file named as a CSV', () => {
    expect(checkFileContent('csv', bytes(0x50, 0x4b, 3, 4, 0, 0, 0))).toContain('CSV');
  });

  it('refuses a workbook that unpacks too large, even when it declares a small size', () => {
    const bomb = Buffer.alloc(MAX_UNZIPPED_BYTES + 1);
    expect(checkFileContent('xlsx', zip(bomb))).toContain('too large');
    expect(checkFileContent('xlsx', zip(bomb, 10))).toContain('too large');
  });

  it('refuses a damaged zip', () => {
    const whole = zip(Buffer.from('<a/>'));
    expect(checkFileContent('xlsx', whole.subarray(0, 40))).toEqual(expect.any(String));
  });
});
