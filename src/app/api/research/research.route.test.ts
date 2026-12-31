import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  getCurrentUserId: vi.fn<() => Promise<string | null>>(),
  getUserAiConfig: vi.fn(),
  generateInsightText: vi.fn(),
  retrieveInsightGrounding: vi.fn(),
  getCompany: vi.fn(),
  getCompanyStrict: vi.fn(),
  getRatios: vi.fn(),
  getFinancials: vi.fn(),
  getShareholding: vi.fn(),
  getPrices: vi.fn(),
  getPeers: vi.fn(),
  getEnrichedHoldings: vi.fn(),
  searchSymbols: vi.fn(),
  themeFacts: vi.fn(),
}));

vi.mock('@/lib/currentUserId', () => ({ getCurrentUserId: h.getCurrentUserId }));
vi.mock('@/lib/ai/userAiConfig', () => ({ getUserAiConfig: h.getUserAiConfig }));
vi.mock('@/lib/ai/generate', () => ({ generateInsightText: h.generateInsightText }));
vi.mock('@/lib/rag/insightContext', () => ({ retrieveInsightGrounding: h.retrieveInsightGrounding }));
vi.mock('@/lib/dashboard/fundamentalsApi', () => ({
  getCompany: h.getCompany,
  // Lenient, as the real one is: a failed read is null.
  getRatios: (...args: unknown[]) => h.getRatios(...args).catch(() => null),
  getFinancials: (...args: unknown[]) => h.getFinancials(...args).catch(() => null),
  getShareholding: (...args: unknown[]) => h.getShareholding(...args).catch(() => null),
  getPrices: (...args: unknown[]) => h.getPrices(...args).catch(() => null),
  getPeers: (...args: unknown[]) => h.getPeers(...args).catch(() => null),
  searchSymbols: h.searchSymbols,
  getCompanyStrict: h.getCompanyStrict,
  // The strict reads answer as the lenient mocks do; a test makes one reject to stand for an outage.
  getRatiosStrict: h.getRatios,
  getFinancialsStrict: h.getFinancials,
  getShareholdingStrict: h.getShareholding,
  getPricesStrict: h.getPrices,
  getPeersStrict: h.getPeers,
  searchSymbolsStrict: h.searchSymbols,
}));
vi.mock('@/lib/research/themeFacts', () => ({ themeFacts: h.themeFacts }));
vi.mock('@/lib/dashboard/enrichedHoldings', () => ({ loadEnrichedHoldings: h.getEnrichedHoldings }));

import { DataServiceUnavailableError } from '@/lib/dashboard/dataServiceError';
import { POST } from './route';

const call = (body: unknown) =>
  POST(new Request('http://localhost/api/research', { method: 'POST', body: JSON.stringify(body) }));

const THESIS_JSON = JSON.stringify({
  summary: '## What it is\nAn energy conglomerate.',
  catalysts: ['New energy build-out'],
  risks: ['Refining margins'],
  questions: ['How is capex funded?'],
});

beforeEach(() => {
  vi.clearAllMocks();
  h.getCurrentUserId.mockResolvedValue('u1');
  h.getUserAiConfig.mockResolvedValue({ provider: 'gemini', apiKey: 'k' });
  h.generateInsightText.mockResolvedValue({ ok: true, text: THESIS_JSON, model: 'gemini' });
  h.retrieveInsightGrounding.mockResolvedValue({ passages: [], text: '' });
  h.getCompany.mockResolvedValue({ name: 'Reliance Industries', sector: 'Energy', industry: 'Refining', about: null });
  // The strict read answers as the lenient one does, unless a test makes the service fail between them.
  h.getCompanyStrict.mockImplementation((symbol: string) => h.getCompany(symbol));
  h.getRatios.mockResolvedValue([]);
  h.getFinancials.mockResolvedValue([]);
  h.getShareholding.mockResolvedValue([]);
  h.getPrices.mockResolvedValue([]);
  h.searchSymbols.mockResolvedValue([]);
  h.getPeers.mockResolvedValue([]);
  h.themeFacts.mockResolvedValue({
    factBlocks: [{ heading: 'Telecommunications — largest listed companies', body: '- BHARTIARTL' }],
    blocks: [{ type: 'kpi_grid', items: [{ label: 'Listed companies', value: '29' }] }],
  });
  h.getEnrichedHoldings.mockResolvedValue([
    { symbol: 'TCS', name: 'TCS', sector: 'IT', quantity: 5, avgPrice: 3000, ltp: 3200 },
  ]);
});

describe('POST /api/research', () => {
  it('401s when unauthenticated', async () => {
    h.getCurrentUserId.mockResolvedValue(null);
    expect((await call({ subject: { type: 'portfolio' } })).status).toBe(401);
  });

  it('422s on an invalid subject', async () => {
    expect((await call({ subject: { type: 'company' } })).status).toBe(422); // missing symbol
    expect((await call({ subject: { type: 'comparison', symbols: ['ONE'] } })).status).toBe(422); // <2
  });

  it('400s with no AI key', async () => {
    h.getUserAiConfig.mockResolvedValue(null);
    const res = await call({ subject: { type: 'company', symbol: 'RELIANCE' } });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('no_ai_key');
  });

  it('400s a portfolio brief with no holdings', async () => {
    h.getEnrichedHoldings.mockResolvedValue([]);
    expect((await call({ subject: { type: 'portfolio' } })).status).toBe(400);
  });

  it('404s a company brief when the symbol matches nothing, naming it', async () => {
    h.getCompany.mockResolvedValue(null);
    const res = await call({ subject: { type: 'company', symbol: 'NOPE' } });
    expect(res.status).toBe(404);
    expect((await res.json()).error).toContain('"NOPE"');
  });

  it.each([
    { type: 'company', symbol: 'RELIANCE' },
    { type: 'comparison', symbols: ['TCS', 'INFY'] },
  ])('503s a $type brief when the service stops answering after the symbol was found (#1039)', async (subject) => {
    const known = { name: 'Known', sector: null, industry: null, about: null };
    const lookups = subject.symbols?.length ?? 1;
    h.getCompany.mockResolvedValue(null); // what the lenient read says during an outage
    h.getCompanyStrict.mockRejectedValue(new DataServiceUnavailableError('/companies'));
    for (let i = 0; i < lookups; i += 1) h.getCompanyStrict.mockResolvedValueOnce(known);
    const res = await call({ subject });
    expect(res.status).toBe(503);
    expect(h.generateInsightText).not.toHaveBeenCalled();
  });

  const outage = () => Promise.reject(new DataServiceUnavailableError('/companies'));

  it.each([
    { type: 'company', symbol: 'RELIANCE' },
    { type: 'comparison', symbols: ['TCS', 'INFY'] },
  ])('503s a $type brief, with no model call, when no figures can be read (#1059)', async (subject) => {
    for (const read of [h.getRatios, h.getFinancials, h.getShareholding, h.getPrices]) read.mockImplementation(outage);
    const res = await call({ subject });
    expect(res.status).toBe(503);
    expect(h.generateInsightText).not.toHaveBeenCalled();
  });

  it('writes a company brief from the figures that loaded, naming the parts that did not (#1059)', async () => {
    h.getRatios.mockResolvedValue([{ name: 'P/E', value: '22', unit: null }]);
    h.getShareholding.mockImplementation(outage);
    h.getPeers.mockImplementation(outage);
    const res = await call({ subject: { type: 'company', symbol: 'RELIANCE' } });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.meta.missing).toEqual(['RELIANCE shareholding', 'RELIANCE peer comparison']);
    expect(body.data.summary).toMatch(/^_Could not be loaded[^\n]*RELIANCE shareholding, RELIANCE peer comparison/);
    expect(body.data.content).toContain('RELIANCE shareholding');
    expect(h.generateInsightText.mock.calls[0][2]).toContain('RELIANCE shareholding');
  });

  it('names nothing as missing when a figure is simply not held', async () => {
    h.getShareholding.mockResolvedValue(null);
    const body = await (await call({ subject: { type: 'company', symbol: 'RELIANCE' } })).json();
    expect(body.meta.missing).toEqual([]);
    expect(body.data.summary).not.toContain('Could not be loaded');
  });

  it('names the holdings whose ratios did not load in a portfolio brief (#1059)', async () => {
    h.getRatios.mockImplementation(outage);
    const body = await (await call({ subject: { type: 'portfolio' } })).json();
    expect(body.meta.missing).toEqual(['TCS ratios']);
    expect(h.generateInsightText.mock.calls[0][2]).toContain('TCS ratios');
  });

  it('resolves an alias to the NSE symbol before researching', async () => {
    await call({ subject: { type: 'company', symbol: 'airtel' } });
    expect(h.getCompany).toHaveBeenCalledWith('BHARTIARTL');
    expect(h.generateInsightText.mock.calls[0][2]).toContain('(BHARTIARTL)');
  });

  it('404s a comparison when any symbol is unresolved', async () => {
    h.getCompany.mockImplementation(async (s: string) => (s === 'TCS' ? { name: 'TCS', sector: null, industry: null, about: null } : null));
    const res = await call({ subject: { type: 'comparison', symbols: ['TCS', 'NOPE'] } });
    expect(res.status).toBe(404);
    expect(h.generateInsightText).not.toHaveBeenCalled();
  });

  it('puts the theme sector facts in the prompt', async () => {
    await call({ subject: { type: 'theme', text: 'Indian Telecom' } });
    expect(h.themeFacts).toHaveBeenCalledWith('Indian Telecom');
    expect(h.generateInsightText.mock.calls[0][2]).toContain('BHARTIARTL');
  });

  it('generates a company brief and passes the structured system prompt + a company subject line', async () => {
    const res = await call({ subject: { type: 'company', symbol: 'RELIANCE' } });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.summary).toContain('## What it is');
    expect(body.data.content).toContain('## What it is');
    expect(body.data.content).toContain('New energy build-out');
    expect(body.meta.structured).toBe(true);
    expect(body.data.note).toMatchObject({ symbol: 'RELIANCE', tickers: ['RELIANCE'] });
    expect(body.data.note.title).toContain('Reliance Industries (RELIANCE): research brief');
    expect(body.data.blocks.map((b: { type: string }) => b.type)).toEqual(['kpi_grid', 'thesis_bento']);

    const [, system, prompt, opts] = h.generateInsightText.mock.calls[0];
    expect(system).toContain('research brief');
    expect(system).toContain('not investment advice');
    expect(prompt).toContain('Reliance Industries (RELIANCE)');
    expect(opts.maxOutputTokens).toBeGreaterThan(2048);
  });

  it('hands the request’s abort signal to the model call (#744)', async () => {
    const reader = new AbortController();
    await POST(new Request('http://localhost/api/research', { method: 'POST', body: JSON.stringify({ subject: { type: 'company', symbol: 'RELIANCE' } }), signal: reader.signal }));
    const { abortSignal } = h.generateInsightText.mock.calls[0][3] as { abortSignal: AbortSignal };
    reader.abort();
    expect(abortSignal.aborted).toBe(true);
  });

  it('503s, not 404, when the data service cannot be asked about a company (#744)', async () => {
    h.getCompany.mockRejectedValue(new DataServiceUnavailableError('/companies/TCS'));
    const res = await call({ subject: { type: 'company', symbol: 'TCS' } });
    expect(res.status).toBe(503);
    expect((await res.json()).error).toMatch(/not answering/);
    expect(h.generateInsightText).not.toHaveBeenCalled();
  });

  it('503s, not "no holdings", when the holdings cannot be read (#744)', async () => {
    h.getEnrichedHoldings.mockResolvedValue(null);
    const res = await call({ subject: { type: 'portfolio' } });
    expect(res.status).toBe(503);
    expect((await res.json()).error).toMatch(/holdings/);
  });

  it('still writes a theme brief from news when only the sector figures cannot be read (#744)', async () => {
    h.themeFacts.mockRejectedValue(new DataServiceUnavailableError('/screener'));
    h.retrieveInsightGrounding.mockResolvedValue({ passages: [{ source: 'PSU banks rally', text: 'Lenders gained.' }], text: '' });
    const res = await call({ subject: { type: 'theme', text: 'PSU banks' } });
    expect(res.status).toBe(200);
    expect(h.generateInsightText.mock.calls[0][2]).toContain('Lenders gained.');
  });

  it('503s a theme brief when the sector figures cannot be read and there is no news either (#744)', async () => {
    h.themeFacts.mockRejectedValue(new DataServiceUnavailableError('/screener'));
    expect((await call({ subject: { type: 'theme', text: 'PSU banks' } })).status).toBe(503);
  });

  it('fans out a comparison over each symbol', async () => {
    h.getCompany.mockImplementation(async (s: string) =>
      s === 'TCS' ? { name: 'TCS', sector: 'IT', industry: 'IT Services', about: null } : { name: 'Infosys', sector: 'IT', industry: 'IT Services', about: null }
    );
    const res = await call({ subject: { type: 'comparison', symbols: ['TCS', 'INFY'] } });
    expect(res.status).toBe(200);
    const prompt = h.generateInsightText.mock.calls[0][2] as string;
    expect(prompt).toContain('[TCS]');
    expect(prompt).toContain('[INFY]');
  });

  it('falls back to the plain reply when the model does not return the JSON', async () => {
    h.generateInsightText.mockResolvedValue({ ok: true, text: '## What it is\nPlain markdown.', model: 'gemini' });
    const body = await (await call({ subject: { type: 'company', symbol: 'RELIANCE' } })).json();
    expect(body.meta.structured).toBe(false);
    expect(body.data.summary).toBe('## What it is\nPlain markdown.');
    expect(body.data.blocks.map((b: { type: string }) => b.type)).toEqual(['kpi_grid']);
  });

  it('draws portfolio blocks from the holdings', async () => {
    const body = await (await call({ subject: { type: 'portfolio' } })).json();
    expect(body.data.blocks.map((b: { type: string }) => b.type)).toEqual([
      'kpi_grid',
      'donut_chart',
      'bar_chart',
      'data_table',
      'thesis_bento',
    ]);
  });

  it('502s when generation fails', async () => {
    h.generateInsightText.mockResolvedValue({ ok: false, error: 'quota exceeded' });
    const res = await call({ subject: { type: 'theme', text: 'PSU banks' } });
    expect(res.status).toBe(502);
  });
});

describe('pivotFinancials', () => {
  it('compares annual rows only, never a quarter against a year', async () => {
    const { pivotFinancials } = await import('./route');
    const out = pivotFinancials([
      { label: 'Sales', period_end: '2026-03-31', value: '1000', period_type: 'annual' },
      { label: 'Sales', period_end: '2026-03-31', value: '250', period_type: 'quarterly' },
      { label: 'Sales', period_end: '2025-03-31', value: '900', period_type: 'annual' },
    ]);
    expect(out).toBe('Sales: 1000 (prior 900)');
  });
});
