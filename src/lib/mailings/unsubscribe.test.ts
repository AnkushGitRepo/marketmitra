import { describe, expect, it, vi } from 'vitest';
import { applyUnsubscribe } from './unsubscribe';
import { signUnsubscribeToken } from './token';

const SECRET = 's3cret';

describe('applyUnsubscribe', () => {
  it('switches the category off for the user in the token and says which', async () => {
    const setPref = vi.fn(async () => undefined);
    const r = await applyUnsubscribe(signUnsubscribeToken('user_1', 'digest', SECRET), SECRET, setPref);
    expect(r).toEqual({ ok: true, category: 'digest' });
    expect(setPref).toHaveBeenCalledWith('user_1', 'digest', false);
  });

  it('does nothing for a forged token', async () => {
    const setPref = vi.fn(async () => undefined);
    expect(await applyUnsubscribe('nonsense', SECRET, setPref)).toEqual({ ok: false, reason: 'invalid' });
    expect(setPref).not.toHaveBeenCalled();
  });

  it('is not an error when it is done twice', async () => {
    const setPref = vi.fn(async () => undefined);
    const token = signUnsubscribeToken('u', 'promo', SECRET);
    await applyUnsubscribe(token, SECRET, setPref);
    expect(await applyUnsubscribe(token, SECRET, setPref)).toEqual({ ok: true, category: 'promo' });
  });

  it('reports a storage failure instead of claiming success', async () => {
    const setPref = vi.fn(async () => { throw new Error('db'); });
    expect(await applyUnsubscribe(signUnsubscribeToken('u', 'digest', SECRET), SECRET, setPref)).toEqual({ ok: false, reason: 'failed' });
  });
});
