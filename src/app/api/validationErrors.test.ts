import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

// A refused request answers with one readable line (lib/validation/message.ts). ZodError.message is a multi-line JSON
// dump, and the screens show `error` as it is.

const RAW_DUMP = /\b\w+\.error\.message\b/;

const routeFiles = (readdirSync(__dirname, { recursive: true }) as string[])
  .filter((file) => file.endsWith('route.ts'))
  .map((file) => join(__dirname, file));

describe('API validation errors', () => {
  it('never answers with the raw validation dump', () => {
    expect(routeFiles.length).toBeGreaterThan(50);
    const offenders = routeFiles.filter((file) => RAW_DUMP.test(readFileSync(file, 'utf8'))).map((file) => relative(__dirname, file));
    expect(offenders).toEqual([]);
  });
});
