import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { readDocumentText } from './readDocumentText';

async function minimalDocx(text: string): Promise<Buffer> {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
      '</Types>'
  );
  zip.file(
    '_rels/.rels',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
      '</Relationships>'
  );
  zip.file(
    'word/document.xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
      `<w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`
  );
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

function buildMinimalPdf(pageCount: number, text = 'TCS 10 3200'): Buffer {
  const objects: string[] = [];
  const add = (body: string) => {
    objects.push(body);
    return objects.length;
  };
  const catalogId = add('');
  const pagesId = add('');
  const fontId = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const stream = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`;
  const contentId = add(`<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`);
  const pageIds: number[] = [];
  for (let i = 0; i < pageCount; i++) {
    pageIds.push(
      add(
        `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`
      )
    );
  }
  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageCount} >>`;

  let out = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(Buffer.byteLength(out, 'latin1'));
    out += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefAt = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

describe('readDocumentText child-process limits (#1099)', { timeout: 20_000 }, () => {
  it('extracts text from a real DOCX in the child process', async () => {
    const read = await readDocumentText('docx', await minimalDocx('TCS 10 3200'));
    expect(read.status).toBe('ok');
    if (read.status === 'ok') expect(read.text).toContain('TCS 10 3200');
  });

  it('caps extracted DOCX text at 20,001 characters so callers still know it was cut', async () => {
    const read = await readDocumentText('docx', await minimalDocx('A'.repeat(25_000)));
    expect(read.status).toBe('ok');
    if (read.status === 'ok') expect(read.text.length).toBe(20_001);
  });

  it('extracts text from a real PDF in the child process', async () => {
    const read = await readDocumentText('pdf', buildMinimalPdf(1, 'INFY 5 1500'));
    expect(read.status).toBe('ok');
    if (read.status === 'ok') expect(read.text).toContain('INFY 5 1500');
  });

  it('reports too_many_pages for a PDF with more than 50 pages', async () => {
    const read = await readDocumentText('pdf', buildMinimalPdf(51));
    expect(read).toEqual({ status: 'too_many_pages', numPages: 51 });
  });

  it('rejects corrupt PDF and DOCX inputs as unreadable', async () => {
    await expect(readDocumentText('pdf', Buffer.from('%PDF-1.4\ncorrupt'))).rejects.toThrow('Unreadable PDF');
    await expect(readDocumentText('docx', Buffer.from('not a zip'))).rejects.toThrow('Unreadable DOCX');
  });

  it('returns too_complex when the deadline expires', async () => {
    const read = await readDocumentText('pdf', buildMinimalPdf(1), { deadlineMs: 1 });
    expect(read).toEqual({ status: 'too_complex' });
  });
});
