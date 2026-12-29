// A stand-in for services/fundamentals-api so the screener has data to show (#685). It serves three made-up
// companies on the screener routes; everything else answers 503, which the app reads as "data service down".

import { createServer } from 'node:http';

const PORT = Number(process.env.STUB_PORT ?? 3101);

const row = (symbol, name, roe, marketCap) => ({
  symbol, name, sector: 'Testing', industry: 'Testing', market_cap: marketCap, current_price: 100, pe: 12,
  book_value: 50, pb: 2, dividend_yield: 1, roce: 20, roe, face_value: 10, debt_to_equity: 0.2,
  sales_growth_3y_cagr: 10, profit_growth_3y_cagr: 10, is_sme: false, fetch_status: 'ok',
  source_tier: 'tier3_screener_bulk', fetched_at: '2026-01-01T00:00:00Z', quote_updated_at: null,
  fundamentals_updated_at: null,
});

const COMPANIES = [row('ALPHA', 'Alpha Test Ltd', 30, 9000), row('BETA', 'Beta Test Ltd', 20, 8000), row('GAMMA', 'Gamma Test Ltd', 5, 7000)];

const ROUTES = {
  '/screener': (params) => COMPANIES.filter((c) => c.roe >= Number(params.get('roe_min') ?? -Infinity)),
  '/screener/facets': () => ({ sectors: ['Testing'], industries: ['Testing'] }),
  '/screener/stats': () => ({
    universe: 400, by_board: { mainboard: 400, sme: 0 }, with_quotes: 400, with_fundamentals: 400,
    quotes_updated_at: null, fundamentals_updated_at: null,
  }),
};

createServer((request, response) => {
  const url = new URL(request.url ?? '/', `http://127.0.0.1:${PORT}`);
  if (url.pathname === '/health') return response.end('ok');
  const route = ROUTES[url.pathname];
  const body = route?.(url.searchParams);
  const headers = { 'content-type': 'application/json', ...(Array.isArray(body) ? { 'x-total-count': String(body.length) } : {}) };
  response.writeHead(route ? 200 : 503, headers);
  response.end(JSON.stringify(body ?? { detail: 'not served by the test stub' }));
}).listen(PORT, '127.0.0.1');
