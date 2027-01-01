// Reads plain text from a PDF or DOCX on stdin and writes it as JSON to stdout (#1099). It runs as its own process
// (see readDocumentText.ts, matching ADR 0127) because a small crafted document can make unpdf or mammoth stall or
// allocate without bound; here it can be killed, or run out of memory, without touching the server. Plain CommonJS
// so Node runs it as it is.

/* eslint-disable @typescript-eslint/no-require-imports */
const mammoth = require('mammoth');

// One past what the extractor sends to the AI model, so the caller can still warn that the end was cut.
const MAX_TEXT_CHARS = 20_001;
const MAX_PDF_PAGES = 50;
const UNREADABLE_EXIT_CODE = 2;
const TOO_MANY_PAGES_EXIT_CODE = 3;

async function readPdf(buffer) {
  const { getDocumentProxy, extractText } = await import('unpdf');
  const pdf = await getDocumentProxy(new Uint8Array(buffer));
  if (pdf.numPages > MAX_PDF_PAGES) {
    process.stdout.write(String(pdf.numPages));
    process.exitCode = TOO_MANY_PAGES_EXIT_CODE;
    return null;
  }
  const { text } = await extractText(pdf, { mergePages: true });
  return { text: String(text ?? '').slice(0, MAX_TEXT_CHARS) };
}

async function readDocx(buffer) {
  const { value } = await mammoth.extractRawText({ buffer });
  return { text: String(value ?? '').slice(0, MAX_TEXT_CHARS) };
}

async function main() {
  const kind = process.argv[2];
  if (kind !== 'pdf' && kind !== 'docx') {
    throw new Error(`Unsupported document kind: ${String(kind)}`);
  }
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const buffer = Buffer.concat(chunks);
  const result = kind === 'pdf' ? await readPdf(buffer) : await readDocx(buffer);
  if (result !== null) {
    process.stdout.write(JSON.stringify(result));
  }
}

main().catch((err) => {
  process.stderr.write(String(err?.message ?? err));
  // The parent reads this code as "not a readable document".
  process.exitCode = UNREADABLE_EXIT_CODE;
});
