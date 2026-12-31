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

const send = (file: File, headers?: Record<string, string>) => {
  const form = new FormData();
  form.append('file', file);
  return POST(new Request('http://localhost/api/portfolio-import/extract', { method: 'POST', body: form, headers }));
};

describe('/api/portfolio-import/extract file checks (#678)', () => {
  it('answers in the standard envelope', async () => {
    const res = await send(new File(['x'], 'holdings.txt', { type: 'text/plain' }));
    expect(await res.json()).toMatchObject({ success: false, data: null, error: 'unreadable', message: expect.any(String) });
  });

  it('refuses an oversized request from its declared length, without reading it', async () => {
    const request = new Request('http://localhost/api/portfolio-import/extract', {
      method: 'POST',
      headers: { 'content-length': String(20 * 1024 * 1024) },
    });
    const formData = vi.spyOn(request, 'formData');
    const res = await POST(request);
    expect((await res.json()).message).toBe('That file is too large (max 10 MB).');
    expect(formData).not.toHaveBeenCalled();
  });

  it('refuses a file whose content is not what its name says', async () => {
    const res = await send(new File(['not a zip'], 'holdings.xlsx'));
    expect(res.status).toBe(422);
    expect((await res.json()).message).toContain('XLSX');
  });

  it('refuses an image type the AI providers cannot read, before asking for a key', async () => {
    const res = await send(new File(['<svg/>'], 'holdings.svg', { type: 'image/svg+xml' }));
    expect(res.status).toBe(422);
    expect((await res.json()).message).toContain('PNG');
  });
});

describe('/api/portfolio-import/extract skipped and combined rows (#1082)', () => {
  const csv = (lines: string[]) => new File([lines.join('\n')], 'holdings.csv', { type: 'text/csv' });

  it('returns the rows it left out, with their line in the file, and the stocks it combined', async () => {
    const res = await send(csv(['Symbol,Quantity,Avg Price', '', 'TCS,1,10', 'TCS,3,20', 'INFY,,100', 'Total,4,']));

    expect(await res.json()).toMatchObject({
      success: true,
      skippedRows: [
        { row: 5, reason: 'INFY: quantity is zero, negative or missing.' },
        { row: 6, reason: 'Summary row ("Total").' },
      ],
      warnings: ['TCS appeared 2 times; combined into one holding at the weighted average price.'],
    });
  });

  it('returns empty lists when every row was read', async () => {
    const res = await send(csv(['Symbol,Quantity,Avg Price', 'TCS,1,10']));
    expect(await res.json()).toMatchObject({ skippedRows: [], warnings: [] });
  });
});
