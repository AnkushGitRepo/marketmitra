// Every signed-in page opens (#1026). The sections come from src/lib/routes.ts and the pages inside each from its folder,
// so a new page is checked without editing this file.

import { existsSync, readdirSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { API_DOCS_PATH, APP_PAGE_SEGMENTS } from '../src/lib/routes';

/** A value for each dynamic folder; a new one fails below until it is given a value here. */
const SAMPLES: Record<string, string> = { '[ticker]': 'ALPHA', '[name]': 'NIFTY%2050', '[code]': '119551' };

/** What the error boundaries show (src/components/common/ErrorFallback.tsx). */
const ERROR_SCREEN = 'Something went wrong while loading this page.';

function pagesUnder(folder: string, path: string): string[] {
  const entries = readdirSync(folder, { withFileTypes: true });
  const own = entries.some((e) => e.name === 'page.tsx') ? [path] : [];
  const nested = entries
    .filter((e) => e.isDirectory())
    .flatMap((e) => {
      const part = e.name.startsWith('[') ? SAMPLES[e.name] : e.name;
      if (!part) throw new Error(`Add a sample value for ${e.name} (under ${path}) to SAMPLES`);
      return pagesUnder(`${folder}/${e.name}`, `${path}/${part}`);
    });
  return [...own, ...nested];
}

const sections = ['dashboard', API_DOCS_PATH.slice(1), ...APP_PAGE_SEGMENTS];
const paths = sections.flatMap((section) => {
  const folder = `src/app/(app)/${section}`;
  const pages = existsSync(folder) ? pagesUnder(folder, `/${section}`) : [];
  if (pages.length === 0) throw new Error(`No page found for /${section}, which src/lib/routes.ts lists`);
  return pages;
});

for (const path of paths) {
  test(`${path} opens without an error`, async ({ page, baseURL }) => {
    const faults: string[] = [];
    page.on('pageerror', (error) => faults.push(`uncaught: ${error.message}`));
    page.on('response', (response) => {
      // 502 and 503 are how a route says an outside service is down, which the test setup is on purpose.
      const status = response.status();
      const isPage = response.request().isNavigationRequest();
      if (response.url().startsWith(baseURL!) && (isPage ? status >= 500 : status === 500)) faults.push(`${status} ${response.url()}`);
    });

    const response = await page.goto(path);
    expect(response?.status(), 'page status').toBeLessThan(400);
    // Errors after hydration need the page to settle; a page that keeps polling is checked after the wait anyway.
    await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => undefined);

    await expect(page.getByText(ERROR_SCREEN)).toHaveCount(0);
    expect(faults).toEqual([]);
  });
}
