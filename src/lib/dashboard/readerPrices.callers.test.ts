import { readdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

// Stored prices that are due a refresh may only be shown to a person, with their date (#1069). Alerts, AI, reports, MCP
// and API callers use getPrices, which waits for the refresh.
const READERS = ['app/(app)/portfolio/page.tsx', 'lib/dashboard/portfolioHistory.ts'];
const HISTORY_PAGES = ['app/(app)/dashboard/page.tsx', 'app/(app)/portfolio/page.tsx'];
const SRC = join(process.cwd(), 'src');

function filesMentioning(name: string, definedIn: string): string[] {
  return readdirSync(SRC, { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
    .map((file) => file.split(sep).join('/'))
    .filter((file) => file !== definedIn)
    .filter((file) => readFileSync(join(SRC, file), 'utf8').includes(name))
    .sort();
}

describe('deferred price reads', () => {
  it('are made for the reader pages and nothing else', () => {
    expect(filesMentioning('getPricesForReader', 'lib/dashboard/readerPrices.ts')).toEqual(READERS);
    expect(filesMentioning('getPortfolioValueHistories', 'lib/dashboard/portfolioHistory.ts')).toEqual(HISTORY_PAGES);
  });
});
