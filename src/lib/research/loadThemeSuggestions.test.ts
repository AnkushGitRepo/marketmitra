import { describe, expect, it, vi } from 'vitest';
import { loadThemeSuggestions } from './loadThemeSuggestions';

const signal = () => new AbortController().signal;
const reply = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status }));
const FAILED = { options: [], failed: true };

describe('loadThemeSuggestions', () => {
  it('returns the suggestions for the query', async () => {
    const option = { kind: 'sector', label: 'IT', count: 2, topTickers: ['TCS'] };
    const fetchFn = reply({ success: true, data: [option] });
    expect(await loadThemeSuggestions('rail & road', signal(), fetchFn)).toEqual({ options: [option], failed: false });
    expect(fetchFn).toHaveBeenCalledWith('/api/research/themes?q=rail%20%26%20road', expect.anything());
  });

  // A failure must replace the previous query's list, not leave it showing (#890).
  it('empties the list and marks it failed on an error status', async () => {
    expect(await loadThemeSuggestions('x', signal(), reply({ success: false }, 503))).toEqual(FAILED);
  });

  it('does the same when the request throws or the reply is not a list', async () => {
    expect(await loadThemeSuggestions('x', signal(), vi.fn(async () => Promise.reject(new TypeError('offline'))))).toEqual(FAILED);
    expect(await loadThemeSuggestions('x', signal(), reply({ success: true }))).toEqual(FAILED);
  });

  it('changes nothing when a newer keystroke aborted the request', async () => {
    const controller = new AbortController();
    controller.abort();
    const fetchFn = vi.fn(async () => Promise.reject(new DOMException('aborted', 'AbortError')));
    expect(await loadThemeSuggestions('x', controller.signal, fetchFn)).toBeNull();
  });
});
