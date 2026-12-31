import { readdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

// Only a page a person reads may be answered with headlines that are due a refresh (#942). Briefs, chat context, signals,
// the analyst, MCP and /api/news reason from or hand on what they get, so they wait for the refresh.
const READER_PAGES = [
  'app/(app)/index/[name]/page.tsx',
  'app/(app)/news/page.tsx',
  'app/(app)/portfolio/page.tsx',
  'app/(app)/stock/[ticker]/page.tsx',
];
const SRC = join(process.cwd(), 'src');

describe('deferred news reads', () => {
  it('are asked for by the reader pages and nothing else', () => {
    const askers = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
      .map((file) => file.split(sep).join('/'))
      .filter((file) => file !== 'lib/dashboard/newsApi.ts')
      .filter((file) => readFileSync(join(SRC, file), 'utf8').includes('deferRefresh: true'));
    expect(askers.sort()).toEqual(READER_PAGES);
  });
});
