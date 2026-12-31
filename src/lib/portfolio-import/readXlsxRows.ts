// Runs xlsxRowsChild.cjs on an upload with a deadline and a memory cap (#1096).

import { execFile } from 'node:child_process';
import path from 'node:path';
// Not used here: the import is what makes the build ship ExcelJS and its dependencies for the child process.
import 'exceljs';

const CHILD_PATH = path.join(process.cwd(), 'src/lib/portfolio-import/xlsxRowsChild.cjs');
/** A holdings export reads in well under a second; this allows for a cold, busy server. */
const DEADLINE_MS = 10_000;
const MAX_HEAP_MB = 256;
const MAX_OUTPUT_BYTES = 8 * 1024 * 1024;
const UNREADABLE_EXIT_CODE = 2;

export type XlsxRead =
  | { readonly status: 'ok'; readonly rows: unknown[][] | null; readonly rowNumbers?: number[] }
  /** It would take more time or memory than one upload is allowed. */
  | { readonly status: 'too_complex' };

export interface ReadOptions {
  readonly deadlineMs?: number;
}

/** The first sheet's rows that have something in them, with their numbers in the sheet, or `rows: null` for a workbook with no sheets. Throws when the workbook cannot be read. */
export function readXlsxRows(buffer: Buffer, { deadlineMs = DEADLINE_MS }: ReadOptions = {}): Promise<XlsxRead> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      process.execPath,
      [`--max-old-space-size=${MAX_HEAP_MB}`, CHILD_PATH],
      {
        timeout: deadlineMs,
        killSignal: 'SIGKILL',
        maxBuffer: MAX_OUTPUT_BYTES,
        // Only what Node needs to start: no secrets and no NODE_OPTIONS.
        env: { NODE_ENV: process.env.NODE_ENV, PATH: process.env.PATH, LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH },
      },
      (error, stdout, stderr) => {
        if (!error) {
          const { rows, rowNumbers } = JSON.parse(stdout) as { rows: unknown[][] | null; rowNumbers?: number[] };
          return resolve({ status: 'ok', rows, rowNumbers });
        }
        if (error.code === UNREADABLE_EXIT_CODE) return reject(new Error(`Unreadable workbook: ${stderr}`));
        // Killed at the deadline, aborted by V8 when out of memory, or too much output.
        if (error.killed || error.signal || error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return resolve({ status: 'too_complex' });
        // Anything else is our fault, such as the child script missing from the build.
        console.error('[portfolio-import] the XLSX reader failed', error);
        reject(error);
      },
    );
    // A child that dies early closes the pipe; the callback above reports why.
    child.stdin?.on('error', () => {});
    child.stdin?.end(buffer);
  });
}
