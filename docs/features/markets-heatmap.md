# Markets heatmap

A treemap of your holdings or the Nifty 50 on `/markets`, with a table of the same figures (the default on phones). (#1190)

## Flow

`Heatmap.tsx` → `GET /api/markets/heatmap?universe=holdings|nifty50` → `getHeatmap` → one batched Yahoo quote, then per
company the data service's one-year history and company record → `computeMetrics`. Layout (`layout.ts`, `treemap.ts`)
and colour (`scale.ts`) run in the browser, so changing size or colour makes no request.

## API

| Universe | Who | Cache |
|---|---|---|
| `nifty50` (default) | anyone | 5 minutes per server instance and at the CDN |
| `holdings` | signed-in session only (access tokens are not accepted) | none |

## Data model

Nothing is stored. Holdings are read from `holdings`.

## Failure modes

- No live price: the company is left out of the map and named under it.
- No history: weekly and longer figures are "—" and that colour is grey. Never shown as zero.
- A size figure is missing: no tile at that size; the company is named under the map.
- A split shows correctly only once the data service has refetched that company's history (adjusted by `yfinance`).
- Performance uses split- and dividend-adjusted history, so it can differ slightly from a price chart.

## Tile names

Every tile shows its symbol; the text shrinks with the tile (a few pixels on the smallest ones in Largest 100, where the
hover label and the table are the readable way). Tiles of at least 150×90 px also show the company name.

## Own groups

`groups.ts`: the 100 largest companies, and up to 25 of the largest banks, IT software, pharma and automobile companies by the
screener's market value. They are not the NSE indices; the card says so.

## Not offered

Other NSE indices (#1199: their lists are not used).

## Intraday

1h and 4h are counted in 15-minute candles of trading time, loaded only when one of those colours is chosen
(`intraday=true`), so outside market hours they describe the end of the last session.

## Review log

- 2027-01-02: built. Not yet checked on production.
