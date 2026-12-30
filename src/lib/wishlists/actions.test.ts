import { describe, expect, it, vi } from 'vitest';
import { addToList, deleteList, removeFromList, type ListRef } from './actions';

const LIST: ListRef = { id: 'abc', name: 'IT' };
const reply = (status: number, body: unknown = null) =>
  vi.fn<typeof fetch>().mockResolvedValue(new Response(body === null ? 'oops' : JSON.stringify(body), { status }));
const offline = () => vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Failed to fetch'));

describe('watchlist actions', () => {
  it('sends each action to its route', async () => {
    const add = reply(200, { success: true });
    await addToList(LIST, 'TCS', add);
    expect(add).toHaveBeenCalledWith('/api/watchlists/abc/symbols', expect.objectContaining({ method: 'POST', body: '{"symbol":"TCS"}' }));

    const remove = reply(200, { success: true });
    await removeFromList(LIST, 'M&M', remove);
    expect(remove).toHaveBeenCalledWith('/api/watchlists/abc/symbols/M%26M', { method: 'DELETE' });

    const del = reply(200, { success: true });
    expect(await deleteList(LIST, del)).toEqual({ ok: true });
    expect(del).toHaveBeenCalledWith('/api/watchlists/abc', { method: 'DELETE' });
  });

  it.each([
    ['add', () => addToList(LIST, 'TCS', offline()), 'TCS may not have been added to “IT”'],
    ['remove', () => removeFromList(LIST, 'TCS', offline()), 'TCS may not have been removed from “IT”'],
    ['delete', () => deleteList(LIST, offline()), '“IT” may not have been deleted'],
  ])('says what may not have happened when %s cannot reach the server, and offers a retry', async (_, run, text) => {
    expect(await run()).toEqual({ ok: false, error: `Could not reach the server, so ${text}. Check your connection and try again.`, retryable: true });
  });

  it("shows the server's reason, with no retry for a refusal", async () => {
    expect(await addToList(LIST, 'ZZZ', reply(404, { error: 'That symbol could not be found.' }))).toEqual({
      ok: false,
      error: 'That symbol could not be found.',
      retryable: false,
    });
  });

  it('falls back to its own words and offers a retry when the server fails without a reason', async () => {
    expect(await removeFromList(LIST, 'TCS', reply(500))).toEqual({ ok: false, error: 'Could not remove TCS.', retryable: true });
  });

  it('counts a list that is already gone as deleted', async () => {
    expect(await deleteList(LIST, reply(404, { error: 'Watchlist not found' }))).toEqual({ ok: true });
  });
});
