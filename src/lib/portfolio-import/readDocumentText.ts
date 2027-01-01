// Runs documentTextChild.cjs on an uploaded PDF or DOCX with a deadline and a memory cap (#1099, matching ADR 0127).

import { execFile } from 'node:child_process';
import path from 'node:path';
// Not used here: these imports make the build ship mammoth and unpdf for the child process.
import 'mammoth';
import 'unpdf';

const CHILD_PATH = path.join(process.cwd(), 'src/lib/portfolio-import/documentTextChild.cjs');
/** Ordinary statements extract in well under a second; this allows for a cold, busy server. */
const DEADLINE_MS = 10_000;
const MAX_HEAP_MB = 256;
/** The child emits at most 20,001 characters of JSON text, so 1 MB leaves ample room for escaping. */
const MAX_OUTPUT_BYTES = 1 * 1024 * 1024;
const UNREADABLE_EXIT_CODE = 2;
const TOO_MANY_PAGES_EXIT_CODE = 3;

export type DocumentKind = 'pdf' | 'docx';

export type DocumentTextRead =
  | { readonly status: 'ok'; readonly text: string }
  | { readonly status: 'too_many_pages'; readonly numPages: number }
  /** It would take more time or memory than one upload is allowed. */
  | { readonly status: 'too_complex' };

export interface ReadDocumentOptions {
  readonly deadlineMs?: number;
}

/** Extracts plain text from a PDF or DOCX in a bounded child process. Throws when the file cannot be read. */
export function readDocumentText(
  kind: DocumentKind,
  buffer: Buffer,
  { deadlineMs = DEADLINE_MS }: ReadDocumentOptions = {}
): Promise<DocumentTextRead> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      process.execPath,
      [`--max-old-space-size=${MAX_HEAP_MB}`, CHILD_PATH, kind],
      {
        timeout: deadlineMs,
        killSignal: 'SIGKILL',
        maxBuffer: MAX_OUTPUT_BYTES,
        // Only what Node needs to start: no secrets and no NODE_OPTIONS.
        env: { NODE_ENV: process.env.NODE_ENV, PATH: process.env.PATH, LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH },
      },
      (error, stdout, stderr) => {
        if (!error) {
          const { text } = JSON.parse(stdout) as { text: string };
          return resolve({ status: 'ok', text });
        }
        if (error.code === TOO_MANY_PAGES_EXIT_CODE) {
          const numPages = Number(stdout.trim());
          return resolve({ status: 'too_many_pages', numPages: Number.isFinite(numPages) && numPages > 0 ? numPages : 0 });
        }
        if (error.code === UNREADABLE_EXIT_CODE) {
          return reject(new Error(`Unreadable ${kind.toUpperCase()}: ${stderr}`));
        }
        // Killed at the deadline, aborted by V8 when out of memory, or too much output.
        if (error.killed || error.signal || error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
          return resolve({ status: 'too_complex' });
        }
        // Anything else is our fault, such as the child script missing from the build.
        console.error(`[portfolio-import] the ${kind.toUpperCase()} reader failed`, error);
        reject(error);
      }
    );
    // A child that dies early closes the pipe; the callback above reports why.
    child.stdin?.on('error', () => {});
    child.stdin?.end(buffer);
  });
}
