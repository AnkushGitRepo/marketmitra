import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = fileURLToPath(new URL('..', import.meta.url));

const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter((f) => /\.(css|tsx)$/.test(f))
  .map((f) => ({ name: relative(SRC, join(SRC, f)), text: readFileSync(join(SRC, f), 'utf8') }));

describe('style guard', () => {
  it('only uses --app-* tokens that are defined', () => {
    const defined = new Set(files.flatMap((f) => [...f.text.matchAll(/(--app-[a-z0-9-]+)['"]?\s*:/g)].map((m) => m[1])));
    const undefinedUses = files.flatMap((f) =>
      [...f.text.matchAll(/var\(\s*(--app-[a-z0-9-]+)/g)].filter((m) => !defined.has(m[1])).map((m) => `${f.name}: ${m[1]}`),
    );
    expect(undefinedUses).toEqual([]);
  });

  it('keeps every outline on the shared focus ring, not the low-contrast mint', () => {
    const mint = files.filter((f) => /outline(-color)?:[^;]*--color-mint/.test(f.text)).map((f) => f.name);
    expect(mint).toEqual([]);
  });

  it('closes every rule, so later rules do not end up nested inside an open one', () => {
    const unbalanced = files
      .filter((f) => f.name.endsWith('.css'))
      .filter((f) => {
        const code = f.text.replace(/\/\*[\s\S]*?\*\//g, '');
        return code.split('{').length !== code.split('}').length;
      })
      .map((f) => f.name);
    expect(unbalanced).toEqual([]);
  });
});
