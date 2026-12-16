# 0105 — News tone scored with Gemini Decision 2 at ingestion (amends 0015)

Status: accepted (2026-12-16, issue #565).

## Context

News tone came from VADER, a free word-list score, so a headline like "Sensex sheds 600 points" could read neutral. ADR 0104 added an on-demand re-read with Gemini Decision 2
for a user with their own Gemini key. Ingestion in the data service is unattended and shared, so it has no user key.

## Decision

- **Optional, operator-keyed, off by default.** With `NEWS_DECISION_API_KEY` set on the data service, each *new* headline (a url not stored yet) is scored by `gemini-decision-2` with one
  `choice` question (positive / neutral / negative), in batches of 30 sent concurrently, at most `NEWS_DECISION_MAX_PER_REFRESH` (60) per refresh. That bounds both the cost and the
  latency added to a refresh. Stored headlines are never paid for again, and there is no backfill.
- **VADER stays the fallback and the default.** No key, an HTTP error, a timeout, an unsure answer (under 0.6 confidence, the same cut-off as the Next app) or a label we do not know:
  the item keeps its VADER tone exactly as before. A failed batch loses only itself. Regulator notices are not scored (the news page does not show them).
- **The method is recorded.** `news_items.sentiment_source` (`vader` default, `gemini`; an additive Alembic migration `c4d8a1f6e290`), returned by `GET /news` and shown in the badge
  tooltip. For a Decision tone `sentiment_score` is the confidence signed by the label (0 for neutral), so it stays in -1..1 like a VADER compound; it is not comparable to one.
- **Whose key.** The operator's. ADR 0018 keeps the operator's key out of per-user surfaces and allows it for shared ones such as IPO briefs; news is shared, public data. Self-hosters can set
  the same variable or leave it empty. The on-demand button from ADR 0104 still works and still overrides.
- The key goes in a header, is never logged (a failed call logs only the HTTP status or the exception type) and is never returned by any route.

## Consequences

- **Cost:** $0.10 per 1M input tokens, no output tokens; about 150 tokens a headline, so about $0.50 a month at 1,000 new headlines a day. The Gemini free tier may cover it; its limits are
  not documented for this model, so check them before relying on it. The per-refresh cap is the guard rail, and the first 60 new headlines of a refresh are the ones scored.
- A refresh that scores waits for the call (up to 20 seconds in the worst case, normally a second or two) before storing. The reads that trigger refreshes are lazy, so a slow Google call
  would slow one request per TTL, not every request.
- Quality has been checked only on four headlines through the on-demand route (all four right). There is no labelled comparison with VADER yet.
- **Order matters:** the new data-service code reads `sentiment_source`, so the migration must run on production **before** that code is deployed, even with no key set (the old code keeps working after the migration). 
- **Not done by the agent, needs the maintainer:** run the migration on production Neon, set `NEWS_DECISION_API_KEY` as a Cloud Run secret, deploy the data service (`docs/POST-PAUSE-CHECKS.md`).
