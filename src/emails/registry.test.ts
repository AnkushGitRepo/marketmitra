import { describe, expect, it } from 'vitest';
import { EMAIL_REGISTRY } from './registry';
import { TEMPLATE_NAMES } from './render';
import { SAMPLE_EMAILS } from './samples';

describe('email registry', () => {
  it('accounts for every template, and nothing else', () => {
    expect(Object.keys(EMAIL_REGISTRY).sort()).toEqual([...TEMPLATE_NAMES].sort());
  });

  it('names the code that sends every live template, and says why for the others', () => {
    for (const [name, entry] of Object.entries(EMAIL_REGISTRY)) {
      expect(entry.sentBy.trim().length, name).toBeGreaterThan(10);
      if (entry.status !== 'live') expect(entry.why?.trim().length ?? 0, name).toBeGreaterThan(10);
    }
  });

  it('points at files that exist for the live ones', async () => {
    const { existsSync } = await import('node:fs');
    for (const [name, entry] of Object.entries(EMAIL_REGISTRY)) {
      if (entry.status !== 'live') continue;
      expect(entry.files.length, name).toBeGreaterThan(0);
      for (const f of entry.files) expect(existsSync(f), `${name}: ${f}`).toBe(true);
    }
  });

  it('has an admin gallery sample for every template', () => {
    const covered = new Set(SAMPLE_EMAILS.map((s) => s.template));
    for (const name of TEMPLATE_NAMES) expect(covered.has(name), name).toBe(true);
  });
});
