import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// One auth helper for every cron route (#666). A route with its own copy drifted open before: it let everything
// through whenever CRON_SECRET was unset and NODE_ENV was not production.
const root = process.cwd();

function routes(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) return routes(full);
    return entry === 'route.ts' ? [full] : [];
  });
}

const files = [...routes(join(root, 'src/app/api/cron')), join(root, 'src/app/api/agents/tick/route.ts')];

describe('cron routes authorise through src/lib/security/cronAuth', () => {
  it('finds the cron routes it is meant to check', () => {
    expect(files.length).toBeGreaterThanOrEqual(10);
  });

  it.each(files)('%s uses the shared helper and no private copy', (file) => {
    const src = readFileSync(file, 'utf8');
    expect(src).toMatch(/authorizeCron(OrSelfHost)?\(/);
    expect(src).not.toMatch(/function authorize\(/);
    expect(src).not.toContain('bearerMatches(');
  });
});
