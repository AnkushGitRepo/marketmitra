# 0104 — Gemini Decision 2 for routing, a reply check and news tone

Status: accepted (2026-12-16, issue #561).

## Context

Google released Gemini Decision 2 (`gemini-decision-2`) on 15 December 2026. It is **not a text generator**: it is given an input and questions (`noul` yes/no,
`choice`, `score`) and returns probabilities with a confidence, at $0.10 per 1M input tokens, no output tokens, no thinking tokens (`POST /v1beta/decisions`, header
`x-goog-api-key`). It cannot replace Mitra's chat model. It does fit work we did with regexes or a word-list score: classifying a request, judging a reply, reading a headline.

## Decision

- **A typed client** (`lib/ai/decision/client.ts`): one function, `askDecision`, validates the response with Zod, maps HTTP errors to short codes, never throws, never returns the key,
  the input or the provider's error text. Pure task builders and readers sit in `tasks.ts`; the glue that finds the user's Gemini key and falls back sits in `use.ts`.
- **Calibration.** Decision 2 reports the full 0 to 1 range (Decision 1 stayed within 0.01 to 0.99), so nothing hard-codes that range. Cut-offs are named constants:
  an answer below 0.6 confidence is ignored (`MIN_CONFIDENCE`), a reply is flagged at 0.7 probability of advice (`ADVICE_FLAG_AT`). They are starting values to re-tune on labelled
  traffic, as Google's migration notes ask. For a `noul` question the number is the probability of **yes**.
- **Auto router** (`refineTaskIntent`): one `choice` question over the four intents. A slash command still decides by itself; a missing key, a failure, a 3 second timeout or a
  low-confidence answer keeps the rule-based intent exactly as before.
- **Reply check** (`checkReplyForAdvice`): after a guarded reply finishes, a `noul` question asks whether it tells the reader to buy, sell or hold, gives a price target or promises a
  return. A flag is a warning event `mitra:advice-check` in the System log with the probability and **never the text**. It cannot unsend a reply that already streamed, so it is a
  monitor behind the prompt and the deterministic `verify` check, not a block. Skipped in unrestricted mode, where verdicts are allowed.
- **News tone** (`POST /api/insights/news-tone`, a button on the News page): on request, up to 30 on-screen headlines are scored positive, neutral or negative with the user's Gemini
  key and shown with a tooltip that names the method. The data service's VADER score stays the default and is never overwritten; unsure headlines keep it.
- **Opt-in, off by default** (`preferences.chat.decisionChecks`, Settings > Preferences): the router and reply check send the user's prompts and Mitra's replies to Google with their own
  Gemini key even if they chose another provider for chat. That is a privacy change the user must choose. The news button needs no setting, because headlines are public and the user
  presses it.
- The key is the user's own (`speechKeysFrom`, shared with the voices, ADR 0103); a deployment key is never used for a per-user surface (ADR 0018).

## Consequences

- **Scoring all news in the data service was not done.** Ingestion is unattended and has no user key, so it would need an operator key on Cloud Run and a deploy; that is a decision for
  the maintainer. The on-demand button gives the same reading without it.
- No context caching, Batch API or Flex inference is offered for Decision models, and inputs cannot contain tool or conversation blocks, so each check sends the text alone.
- Headlines come from RSS and are untrusted text, but the model can only answer with one of three fixed labels, so an instruction hidden in a headline cannot change the output beyond that.
- **Checked live (2026-12-16, local install, the maintainer's saved Gemini key):** four headlines (a large deal, a regulator probe, a rate hold, a sell-off) came back positive, negative,
  neutral and negative with 94 to 98% confidence. Not checked live: the `noul` reply check, the intent question, and the Settings toggle end to end.
- The API is `v1beta` and described as early access; the client is the only place to edit if it changes.
