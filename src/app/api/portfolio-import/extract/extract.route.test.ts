import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ buildProposedChanges: vi.fn<(...args: unknown[]) => Promise<unknown[]>>(async () => []) }));
vi.mock('@/lib/currentUserId', () => ({ getCurrentUserId: async () => 'u1' }));
vi.mock('@/lib/ai/userAiConfig', () => ({ getUserAiConfig: async () => null }));
vi.mock('@/lib/portfolio-import/diff', () => ({ buildProposedChanges: m.buildProposedChanges }));

const { POST } = await import('./route');

const upload = (rows: number) => {
  const csv = ['Symbol,Quantity,Avg Price', ...Array.from({ length: rows }, (_, i) => `SYM${i},1,10`)].join('\n');
  const form = new FormData();
  form.append('file', new File([csv], 'holdings.csv', { type: 'text/csv' }));
  return POST(new Request('http://localhost/api/portfolio-import/extract', { method: 'POST', body: form }));
};

beforeEach(() => m.buildProposedChanges.mockClear());

describe('/api/portfolio-import/extract row cap (#973)', () => {
  it('reads a file at the cap', async () => {
    expect((await upload(100)).status).toBe(200);
    expect(m.buildProposedChanges).toHaveBeenCalledTimes(1);
  });

  it('refuses a larger file before looking anything up, and says why', async () => {
    const res = await upload(101);
    expect(res.status).toBe(422);
    expect((await res.json()).message).toBe('That file has 101 holdings and one import takes up to 100. Split it into smaller files.');
    expect(m.buildProposedChanges).not.toHaveBeenCalled();
  });
});
