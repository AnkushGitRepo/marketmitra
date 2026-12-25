import { ClerkRuntimeError } from '@clerk/nextjs/errors';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { postAccountAction, sendAccountAction } from './accountRequest';

const answer = (body: unknown, status = 200) => vi.stubGlobal('fetch', vi.fn(async () => Response.json(body, { status })));
const BODY = { action: 'delete_now', confirm: 'DELETE' } as const;

afterEach(() => vi.unstubAllGlobals());

describe('postAccountAction', () => {
  it('keeps Clerk’s reverification hint, which the hook reads to open its modal', async () => {
    const hint = { clerk_error: { type: 'forbidden', reason: 'reverification-error' } };
    answer(hint, 403);
    expect(await postAccountAction(BODY)).toMatchObject(hint);
  });
});

describe('sendAccountAction', () => {
  it('returns the data of a successful answer', async () => {
    answer({ success: true, data: { status: 'deleted', erased: 2 } });
    expect(await sendAccountAction(postAccountAction, BODY)).toEqual({ ok: true, data: { status: 'deleted', erased: 2 } });
  });

  it('passes the server’s message on', async () => {
    answer({ success: false, error: 'Already scheduled.' }, 409);
    expect(await sendAccountAction(postAccountAction, BODY)).toEqual({ ok: false, error: 'Already scheduled.' });
  });

  it('says nothing changed when the user closes the verification', async () => {
    // What `useReverification` rejects with when its modal is closed.
    const cancelled = new ClerkRuntimeError('User cancelled attempted verification', { code: 'reverification_cancelled' });
    const result = await sendAccountAction(async () => Promise.reject(cancelled), BODY);
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/nothing was changed.*sign in again/i) });
  });

  it('reports a network failure', async () => {
    const result = await sendAccountAction(async () => Promise.reject(new TypeError('fetch failed')), BODY);
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/reach the server/i) });
  });
});
