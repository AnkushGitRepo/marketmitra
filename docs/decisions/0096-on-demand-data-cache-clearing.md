# 0096 — Clearing the data-service cache on demand

Date: 2026-12-12 · Status: accepted · Issue #523 (found while fixing #521)

## Context

The app caches every response from the data service (`fundamentals-api`) with a time-based `revalidate` of 5 minutes to
24 hours (peers 1 hour). After the Screener peers bug was fixed and the shifted rows deleted (#521), `/api/stock/TCS`
kept serving the old, wrong answer for up to an hour, and there was no way to clear it. Checking a data fix should not
mean waiting for a timer.

## Decision

- Every fetch to the data service carries cache tags, built by one pure helper (`tagsForDataServicePath` in
  `src/lib/cache/dataCache.ts`): the broad `fundamentals`, plus `fundamentals:<SYMBOL>` for a company path, or one of
  `indices`, `ipos`, `news`, `funds`, `screener`, `sip`. All five fetch sites use it, and a test pins each one.
- `POST /api/system/revalidate` takes exactly one of `{ "symbol": "TCS" }` or `{ "tag": "ipos" }` (a closed set,
  validated with Zod) and calls `revalidateTag(tag, { expire: 0 })`, so the next request is a blocking fetch instead of a
  stale read. Each clear is logged as `system:revalidate`.
- Two callers only: a signed-in admin (`ADMIN_USER_IDS` hosted, the local user self-hosted), and `Authorization: Bearer
  <CRON_SECRET>`. Personal access tokens cannot call it: the path is on the proxy's blocklist and the handler reads the
  session with `allowPat: false`.
- Agents cannot read `CRON_SECRET` (a hidden Vercel secret), so the supported agent path is the `clear-data-cache`
  workflow (`gh workflow run clear-data-cache -f symbol=TCS`), which sends the secret itself. The `/system` page has an
  admin control for people.

## Consequences

- It clears the app's copy only. The data service keeps its own snapshots and staleness window, so it does not make the
  service re-scrape; fix the data there first (see HANDOFF "Checking a data fix without waiting for the cache").
- A narrow clear is the default. `fundamentals` sends every next request to the data service (Cloud Run, at most 3
  instances), so it is documented as a last resort.
- Verified locally against a counting mock data service: a symbol clear re-fetches only that company, an unrelated tag
  re-fetches nothing, the broad tag re-fetches everything. There is no CDN layer in front (`x-vercel-cache: MISS`,
  `max-age=0` on `/api/stock/*`). Not yet verified on Vercel itself: that needs a production deploy.
