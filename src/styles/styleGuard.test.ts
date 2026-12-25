import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = fileURLToPath(new URL('..', import.meta.url));

const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter((f) => /\.(css|tsx)$/.test(f))
  .map((f) => ({ name: relative(SRC, join(SRC, f)), text: readFileSync(join(SRC, f), 'utf8') }));

// Belongs to the Mitra chat thread, changed separately. Drop this entry once it uses --app-loss-text.
const PENDING = new Set(['components/mitra-chat/MemoryChip.module.css: --app-danger']);

describe('style guard', () => {
  it('only uses --app-* tokens that are defined', () => {
    const defined = new Set(files.flatMap((f) => [...f.text.matchAll(/(--app-[a-z0-9-]+)['"]?\s*:/g)].map((m) => m[1])));
    const undefinedUses = files.flatMap((f) =>
      [...f.text.matchAll(/var\(\s*(--app-[a-z0-9-]+)/g)].filter((m) => !defined.has(m[1])).map((m) => `${f.name}: ${m[1]}`),
    );
    expect(undefinedUses.filter((u) => !PENDING.has(u))).toEqual([]);
  });

  it('keeps every outline on the shared focus ring, not the low-contrast mint', () => {
    const mint = files.filter((f) => /outline(-color)?:[^;]*--color-mint/.test(f.text)).map((f) => f.name);
    expect(mint).toEqual([]);
  });
});
