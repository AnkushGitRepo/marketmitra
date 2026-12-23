import { describe, expect, it, vi } from 'vitest';
import { runMailing, type MailingDeps } from './run';

const email = { subject: 'S', html: '<p>h</p>', text: 't' };

function deps(overrides: Partial<MailingDeps> = {}): MailingDeps & { sent: string[]; claimed: Set<string> } {
  const sent: string[] = [];
  const claimed = new Set<string>();
  return {
    sent,
    claimed,
    audience: async () => ['a', 'b', 'c'],
    recipient: async (id) => ({ email: `${id}@example.com`, name: id }),
    build: async () => email,
    claim: async (id) => (claimed.has(id) ? false : (claimed.add(id), true)),
    release: async (id) => void claimed.delete(id),
    send: async (id) => (sent.push(id), { ok: true as const, id: null }),
    ...overrides,
  };
}

describe('runMailing', () => {
  it('sends once to every opted-in user and reports the counts', async () => {
    const d = deps();
    expect(await runMailing(d)).toEqual({ audience: 3, sent: 3, alreadySent: 0, noAddress: 0, nothingToSend: 0, failed: 0 });
    expect(d.sent).toEqual(['a', 'b', 'c']);
  });

  it('a second run mails nobody twice', async () => {
    const d = deps();
    await runMailing(d);
    const again = await runMailing(d);
    expect(again.sent).toBe(0);
    expect(again.alreadySent).toBe(3);
    expect(d.sent).toHaveLength(3);
  });

  it('skips a user with no usable address, and one whose build has nothing to say', async () => {
    const d = deps({ recipient: async (id) => (id === 'a' ? null : { email: 'x@example.com', name: null }), build: async (id) => (id === 'b' ? null : email) });
    const r = await runMailing(d);
    expect(r).toMatchObject({ sent: 1, noAddress: 1, nothingToSend: 1 });
    expect(d.sent).toEqual(['c']);
  });

  it('does not claim a user it cannot email, so a later run can still send', async () => {
    const d = deps({ build: async () => null });
    await runMailing(d);
    expect(d.claimed.size).toBe(0);
  });

  it('releases the claim when a send fails, keeps going, and counts the failure', async () => {
    const send = vi.fn(async (id: string) => (id === 'b' ? { ok: false as const, error: 'boom' } : { ok: true as const, id: null }));
    const d = deps({ send });
    const r = await runMailing(d);
    expect(r).toMatchObject({ sent: 2, failed: 1 });
    expect(d.claimed.has('b')).toBe(false);
  });

  it('treats a throwing step as a failure for that user only', async () => {
    const d = deps({ build: async (id) => { if (id === 'a') throw new Error('x'); return email; } });
    const r = await runMailing(d);
    expect(r).toMatchObject({ sent: 2, failed: 1 });
  });

  it('never gives back a claim made by an earlier run when this run fails before claiming', async () => {
    const d = deps();
    await runMailing(d);
    expect(d.claimed.has('a')).toBe(true);
    const release = vi.fn(d.release);
    const r = await runMailing({ ...d, release, build: async () => { throw new Error('x'); } });
    expect(r.failed).toBe(3);
    expect(release).not.toHaveBeenCalled();
    expect(d.claimed.has('a')).toBe(true);
  });

  it('hands the build the recipient so it can greet them', async () => {
    const build = vi.fn(async () => email);
    await runMailing(deps({ audience: async () => ['a'], build }));
    expect(build).toHaveBeenCalledWith('a', { email: 'a@example.com', name: 'a' });
  });
});
