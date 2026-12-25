import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// A new advisor route or page that forgets the gate would be open to every hosted user, and the generic
// API guard test accepts a bare getCurrentUserId. So this walks the folders and demands the real gate.
const root = process.cwd();

function walk(dir: string, name: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) return walk(full, name);
    return entry === name ? [full] : [];
  });
}

describe('the Advisor gate covers every route and page', () => {
  const routes = walk(join(root, 'src/app/api/advisor'), 'route.ts');
  const pages = walk(join(root, 'src/app/(app)/advisor'), 'page.tsx');

  it('finds the routes and pages it is meant to check', () => {
    expect(routes.length).toBeGreaterThanOrEqual(10);
    expect(pages.length).toBeGreaterThanOrEqual(6);
  });

  it.each(routes)('route %s calls advisorGate', (file) => {
    expect(readFileSync(file, 'utf8')).toContain('advisorGate(');
  });

  it.each(pages)('page %s calls advisorPageUser', (file) => {
    expect(readFileSync(file, 'utf8')).toContain('advisorPageUser(');
  });
});
