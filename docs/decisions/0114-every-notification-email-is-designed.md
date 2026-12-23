# 0114 — Every notification email is designed; each template is linked to its sender

**Status:** accepted (2026-12-23, issue #646)

## Context
ADR 0040 built the designed emails and ADR 0049 made alert email reliable, but only a price-style stock alert that carried a live quote
(`meta.email`) used the designed `alert` template. Every other notification (IPO and IPO watch, fund NAV, valuation, portfolio, portfolio
rules, guardrails, advisor review, analyst alerts, and any stock alert whose quote was missing) fell back to a plain layout, so most
alert mail reached users as text. Four templates (digest, Mitra summary, what's new, promo) had no sender, and two (verify, reset) are
Clerk's, and nothing recorded which was which.

## Decision
- **A `notice` template**, derived from `alert.html` (same header, footer, dark mode, button, tones), for any notification that is not
  a single stock alert. `buildNoticeEmail` takes a kind (`alert`, `ipo`, `insight`, `system`), a title, a body (one paragraph per
  line), a link and a manage link; the kind sets the pill label, tone, button text and disclaimer.
- **`renderDesignedAlert` now always returns a designed email**: the morning brief when `meta.morningBrief` parses, the stock alert when
  `meta.email` parses, otherwise the notice. It returns null only if a template throws, and then `sendEmail` still sends the plain email
  (an alert must never be lost; ADR 0049). The plain renderer stays as that last resort only.
- **A registry** (`src/emails/registry.ts`) records for each of the templates whether it is `live`, `clerk` or `unwired`, which code sends
  it, and why not when it does not. A test fails when a template has no entry, when a live entry points at a file that is gone, and when
  a template has no gallery sample. The `/system/emails` gallery shows the status beside each email.

## Not built (needs a decision)
Digest, Mitra summary, what's new and promo stay `unwired`: each needs an audience, an explicit opt-in, a schedule or trigger and
one-click unsubscribe, and promo needs a real contact line. Verify and reset stay with Clerk until custom email delivery is chosen.

## Consequences
The alert subject is now the design's `<title>` (`ALERT: <title>`, `IPO: <title>`), not `[MarketMitra] <title>`. A notification email
needs `payload.title` and `payload.body` to read well, since the notice is built from them.
