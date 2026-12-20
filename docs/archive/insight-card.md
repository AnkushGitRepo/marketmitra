# InsightCard (removed, #603)

A generic "generate an AI insight" card. It shipped with the first AI insight phase (Phase 8, part 2) and was deleted in #603 because
no page used it any more. This note records what it did and how to get it back.

## What it did

`InsightCard` (`src/components/dashboard-charts/InsightCard.tsx` with `InsightCard.module.css`) was a self-contained client component:

- **Props:** `label`, `endpoint`, `body` (POST body such as `{ symbol }`, `{ slug }` or `{}`), `initial` (a cached `{ content,
  generatedAt }` or `null`) and `hasKey` (whether an AI key resolves for that surface, checked on the server).
- **Empty card:** the Mitra character as the hero with the label and a **Generate** button; with no key, a link to Settings ("Add
  your AI provider key").
- **Generating:** `POST`s `{ ...body, force }` to `endpoint`, shows "Thinking…", then reveals the returned text with a short typing
  effect (a fixed 90 ticks, so a long insight does not take proportionally longer; skipped under reduced motion; skipped for the
  `initial` content so a revisit does not replay it).
- **Finished:** the text, "AI-generated · 5m ago", and a **Regenerate** button (`force: true`, which bypasses the server cache).
- **Failure:** the server's error message under the header.

It pointed at the `/api/insights/*` routes: `stock` (label "AI read", stock page), `portfolio` ("Portfolio insight") and `ipo`
("IPO brief", lazily in the expanded IPO row). Their caches are per user (stock 24h, portfolio 6h) or shared (IPO 12h); see ROADMAP
Phase 8 part 2.

## Why it went

- [ADR 0043](../decisions/0043-portfolio-page-layout.md) had already dropped it from the Portfolio page.
- The structured Mitra briefs for the dashboard, markets, news and IPO widgets (#126) and the stock research container (#153)
  replaced the other places. Those use a different brief component with its own `endpoint` prop, not this card.
- Nothing imported it, so it was dead code that also kept a Mitra-mascot mapper (`orbStateForInsight`) alive. Both were removed
  together; the mascot's current mapping is in [ADR 0110](../decisions/0110-mitra-orb-single-mascot.md).

## What was left alone

The `/api/insights/*` routes stay. They are documented in `public/openapi.json` for agent consumers. `POST /api/insights/stock`
has no UI caller (the stock page uses `stock-brief`), and that is deliberate: ADR 0056 (#152) decided to keep it as a REST
endpoint, so it was checked in #605 and kept, now with a comment in the route and an entry in `docs/api-surface.md`.

## Getting it back

It is in git history. The last version, already moved to the Mitra orb, is
`git show 319df3e:src/components/dashboard-charts/InsightCard.tsx` (and `InsightCard.module.css` beside it). The version with the
old mint "visor" character is `git show 5bce609:src/components/dashboard-charts/InsightCard.tsx`. Restoring it means re-adding
`orbStateForInsight` (see ADR 0110) or choosing the pose with `presenceState` instead.
