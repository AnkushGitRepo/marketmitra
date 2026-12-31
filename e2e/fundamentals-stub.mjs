// A stand-in for services/fundamentals-api so the screener has data to show (#685). It serves three made-up
// companies on the screener routes and two made-up mutual funds on the fund routes (#691); everything else answers
// 503, which the app reads as "data service down".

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

const fund = (code, name, ret3y) => ({
  scheme_code: code, name: `${name} - Direct Plan - Growth`, base_name: name, fund_house: 'Test Mutual Fund',
  category: 'Equity', sub_category: 'Flexi Cap Fund', plan: 'direct', option: 'growth', nav: 180, nav_date: '2026-01-30',
  ret_1m: 1, ret_3m: 3, ret_6m: 6, ret_1y: 12, ret_3y: ret3y, ret_5y: 11, ret_10y: null, std_dev_3y: 14,
  sharpe_3y: 0.9, sortino_3y: 1.2, max_drawdown_3y: -15, sip_xirr_3y: 13, sip_xirr_5y: 12, expense_ratio: 0.5,
  aum_cr: null,
});

const FUNDS = [fund(119551, 'Alpha Test Flexi Cap Fund', 14), fund(120503, 'Beta Test Flexi Cap Fund', 12)];

/** Eight years of month-end NAVs, rising steadily to the latest one. */
const NAV = Array.from({ length: 97 }, (_, i) => ({ date: new Date(Date.UTC(2018, i + 1, 0)).toISOString().slice(0, 10), nav: 84 + i }));

const detail = (row) => ({
  ...row, scheme_type: 'Open Ended', isin_growth: null, isin_reinvest: null, peer_group: 'Flexi Cap Fund',
  is_active: true, metrics_as_of: row.nav_date, factsheet: null,
});

/** `/funds/{code}`, its NAV history and its peers; undefined for a scheme the stub does not have. */
function fundRoute(pathname) {
  const [, code, part] = pathname.match(/^\/funds\/(\d+)(?:\/(nav|peers))?$/) ?? [];
  const row = FUNDS.find((f) => f.scheme_code === Number(code));
  if (!row) return undefined;
  if (part === 'nav') return () => NAV;
  if (part === 'peers') return () => FUNDS.filter((f) => f !== row);
  return () => detail(row);
}

const ROUTES = {
  '/funds': (params) => ({
    total: FUNDS.length, limit: Number(params.get('limit') ?? 50), offset: Number(params.get('offset') ?? 0), items: FUNDS,
  }),
  '/funds/facets': () => ({ categories: ['Equity'], sub_categories: { Equity: ['Flexi Cap Fund'] }, fund_houses: ['Test Mutual Fund'], nav_as_of: '2026-01-30' }),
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
  const route = ROUTES[url.pathname] ?? fundRoute(url.pathname);
  const body = route?.(url.searchParams);
  const headers = { 'content-type': 'application/json', ...(Array.isArray(body) ? { 'x-total-count': String(body.length) } : {}) };
  response.writeHead(route ? 200 : 503, headers);
  response.end(JSON.stringify(body ?? { detail: 'not served by the test stub' }));
}).listen(PORT, '127.0.0.1');
