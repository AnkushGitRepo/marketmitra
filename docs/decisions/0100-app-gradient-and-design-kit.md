# 0100 — A grainy teal app background and a design kit for the app

Status: accepted (2026-12-15, issue #549; builds on [0003](./0003-css-modules-no-framework.md)).

## Context

The logged-in app sat on a flat cream wash, and the sidebar and header covered it with an 82-86% cream layer, so the shell read as three
separate slabs. The maintainer tried a grainy gradient (from a Tailwind/shadcn snippet with an indigo colour) in a local build, asked for brand colours, the
green at the top rather than the bottom, a dust-like grain, and a sidebar and header that blend in, and approved the result.

`docs/design-system.md` documents the landing page in depth but gives the app one paragraph, so agents had to guess at buttons, collapses, links, states and
radii, and the pages drifted (raw `8/10/12/14px` radii beside tokens, 13.5px text with no token, a focus ring below 3:1).

## Decision

- **The app shell background** is a radial gradient (`125% 125% at 50% 90%`, `--app-bg-top` 40% to `--app-teal-bg-strong` 100%) under a sparse
  `feTurbulence` grain tile, both in the one `background` rule of `AppShell.module.css`, fixed. The sidebar and header drop to a 30% cream layer with their
  blur kept. It stays literal in the module, as the design system allows for bespoke gradients; no new asset, element or JS.
- **Text on it is measured, not judged.** The greenest point is `rgb(209,237,225)`. `--app-text-muted`, `-faint`, `-subtle` and `--app-teal-strong` were darkened
  (5.2, 4.9, 4.6 and 4.6:1 there; stronger on cream and white) so every text colour clears 4.5:1 on it. Only darker, so nothing regresses elsewhere.
- **`docs/design-kit.md` is the rulebook for the app surface**: principles, the canvas, colour roles, type, spacing, shape, elevation, every component with
  its states, states for data, motion, accessibility, voice, responsive behaviour and an agent checklist. `design-system.md` stays the reference for the
  landing page and the token rules.
- **The kit records drift rather than hiding it** (its section 17): a focus ring at 2.2:1, gain text at 4.3:1 on its chip, faint input borders, sub-44px buttons,
  repeated button styles and raw radii. They are listed to be fixed when a file is touched, not fixed in this change.

## Consequences

- Every page under the app layout gets the wash and grain; cards stay solid white, so data readability is unchanged.
- New app UI is built against one document with measured values. Anything the kit does not cover is added there first.
- Emails and print exports have their own hardcoded greys and did not follow the darkening; this is intentional and noted in the kit.
- Not decided here: a dark theme, a shared `Button`/`Card`/`Collapse` component set, a toast pattern (kit section 18).
