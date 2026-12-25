# MarketMitra Design Kit — the app

The rulebook for how the **logged-in product** looks and behaves: every page under `src/app/(app)/`. It is written to be followed by a person or an AI agent building a screen without anyone checking over their shoulder.

- **Scope.** The app surface (`--app-*` tokens). The marketing landing page keeps its own palette and is covered in [`design-system.md`](./design-system.md); that file is still the reference for landing-page work, tokens, and the "when it's OK to hardcode" rule.
- **Authority.** Every value here is a token in `src/styles/tokens.css` or a value measured from the code on 2026-12-15. If this file and the code disagree, the section [Known drift](#17-known-drift-fix-when-you-touch-it) says which is right. Decision record: [ADR 0100](./decisions/0100-app-gradient-and-design-kit.md).
- **Constraint.** CSS Modules and tokens only ([ADR 0003](./decisions/0003-css-modules-no-framework.md)). No Tailwind, no utility framework, no UI library.
- **Voice of the product.** Calm, warm, exact. A financial tool for people making real decisions with real money: it should feel like a well-kept ledger on a sunny desk, never like a casino or a trading-floor screen.

---

## 1. Design principles

1. **Numbers are the hero.** Everything else gets out of their way. Big, tabular, ink-dark numbers; quiet labels around them.
2. **Warm, light, quiet.** Cream and white surfaces, near-black ink, one accent (teal). Colour is spent on meaning (gain, loss, warning), never on decoration.
3. **Soft edges, everywhere.** Interactive things are pills; containers are large-radius cards. There are no sharp corners in the product.
4. **One accent, used sparingly.** Teal marks "this is positive, active or a way forward". If three things on a screen are teal, two of them should not be.
5. **Honest data.** Every figure says where and when it is from. Missing data is shown as missing, never as zero, never invented ([AGENTS.md](../AGENTS.md): never invent metrics).
6. **Never advice.** The interface describes; it does not tell the user to buy or sell. No "Buy now", no return promises, no urgency ([ADR 0054](./decisions/0054-unrestricted-mitra-local-only.md), [0070](./decisions/0070-admin-users-get-unrestricted-and-advisor-on-hosted.md)).
7. **Calm under stress.** Markets are stressful. Loss is shown plainly in a muted terracotta, never in alarm red, never flashing.
8. **Accessible by default.** 4.5:1 text, visible focus, 44px touch targets, no colour-only meaning, full keyboard use, motion that can be switched off.

---

## 2. The canvas — page background and chrome

The approved look (issue #549): a **grainy teal wash**. Brand teal sits at the top and edges and fades to cream toward the bottom. A fine, sparse grain sits over it. The sidebar and header are mostly transparent so the wash shows through them.

### Recipe (in `src/components/appshell/AppShell.module.css`, `.shell`)

```css
background:
  url("data:image/svg+xml,…feTurbulence baseFrequency 0.75, numOctaves 3, alpha matrix 6 / -4.1…"),
  radial-gradient(125% 125% at 50% 90%, var(--app-bg-top) 40%, var(--app-teal-bg-strong) 100%);
background-attachment: fixed;
```

| Layer | Value | Why |
| --- | --- | --- |
| Gradient origin | `50% 90%`, ellipse `125% × 125%` | The cream "light" is low on the screen; teal collects at the top and corners. Reads as sunrise, not as a banner. |
| Stops | cream `--app-bg-top` at 40% → `--app-teal-bg-strong` (`#bfe9da`) at 100% | Cream stays under most content; teal only reaches its full strength at the far corners. |
| Grain | SVG `feTurbulence`, tinted `rgb(13,89,71)`, alpha `6·n − 4.1` | Sparse, fine, soft dust. Denser or higher-contrast reads as TV static (we tried `9/−4.6` and `14/−8.6`: too heavy). |
| Attachment | `fixed` | The wash stays put while content scrolls; the page never "sweeps". |
| Sidebar / header | `rgba(251,248,241,.30)` + `backdrop-filter: blur(14px)`, border `.5` alpha | Lets the wash show through and still keeps labels readable. |

### Rules for the canvas

- The wash belongs to the **app shell only**. Never re-use it on cards, panels, buttons, the landing page, emails or exports.
- **Content sits on solid surfaces.** Anything with data in it goes on a white card (§8). Only page titles, eyebrows, section headings and "view all" links sit directly on the wash.
- **Text directly on the wash must reach 4.5:1 against its greenest point, `rgb(209,237,225)`.** Measured: ink 14.2:1, `--app-text-muted` 5.2:1, `--app-text-faint` 4.9:1, `--app-text-subtle` 4.6:1, `--app-teal-strong` 4.6:1. Any new text colour used on the wash must be checked the same way. Do not use `--app-text-faint`/`subtle` for text smaller than 11px.
- The grain is static: no animation, so there is nothing to disable under `prefers-reduced-motion`.
- Never put a second gradient on top. One wash per screen.
- Print and PDF exports keep their own plain backgrounds.

---

## 3. Colour

### 3.1 Roles, not hues

Pick a colour by **what it means**, then use the token. Never type a hex in a module.

| Role | Token | Value | Use |
| --- | --- | --- | --- |
| **Ink** (primary text, primary buttons, active nav) | `--app-ink` | `#16191c` | Headings, values, primary button fill, active nav item. |
| **Cream** (text on ink) | `--app-cream` | `#fbf8f1` | Text on ink fills. |
| Text — secondary | `--app-text-muted` | `#585f67` | Body copy, descriptions. |
| Text — captions | `--app-text-faint` | `#5c6468` | Captions, notes, empty-state hints. |
| Text — lowest | `--app-text-subtle` | `#62676c` | Eyebrows, timestamps, units. |
| **Surface** | `--color-surface` | `#ffffff` | Cards, inputs, menus, dialogs, drawers. |
| Wash top / mid / bottom | `--app-bg-top` / `-mid` / `-bottom` | `#fbf8f1` / `#f7f4ec` / `#f1f6f2` | The shell and quiet fills. |
| Pill / chip fill | `--app-pill-bg` | `#f6f3ea` | Hover fill, segmented-control track, neutral chips. |
| Borders | `--app-border` `#ede9de`, `--app-border-soft` `#efebe1`, `--app-border-softer` `#f5f2ea` | | Cards, buttons, row dividers (strong → faint). |
| Field edge | `--app-border-control` | `#b4ad9b` | Inputs, selects, search, textareas, the chat composer. |
| **Brand accent** | `--app-teal` | `#17c39a` | Logo, chart accent, active indicators. Decorative only: it fails contrast as text. |
| Accent text / links | `--app-teal-strong` | `#0a745b` | Links, "up" text on white, focus ring. 5.7:1 on white. |
| Accent tints | `--app-teal-bg` `#e6f7f1`, `--app-teal-bg-strong` `#bfe9da`, `--app-teal-tint` `#f2f7f4` | | Positive pill fill, the wash, row hover. |
| **Gain** | `--app-gain` | `#0a7a60` | Positive P&L text. |
| **Loss** | `--app-loss` `#ba533c`, `--app-loss-text` `#9a3f2b`, `--app-loss-bg` `#fbe9e4`, `--app-loss-border` `#f3cfc5`, `--app-loss-soft` `#d9917f` | | Negative P&L, destructive actions, critical alerts. Terracotta, not red. |
| **Warning** | `--app-warn-accent` `#e3a008`, `--app-warn-bg` `#fff1dc`, `--app-warn-border` `#f6dfbf`, `--app-warn-text` `#8a4b12` | | Cautions, "stale", price-target alerts. |
| **AI / insight** | `--color-violet-bg` `#e7e4ff`, `--color-violet-text` `#40389c` | | Marks AI-generated content only. |
| Dark surface | `--color-surface-dark` | `#15171c` | Rare accent panels. Not a theme. |

There is **no dark mode** today. Do not add one screen at a time; a dark theme is a system-level decision (see §18).

### 3.2 Meaning must never rest on colour alone

Gain and loss are always shown with **a sign and a glyph** as well as colour: `▲ +₹20 (0.0%)`, `▼ −₹189 (0.3%)`. Warning and critical always carry a word ("Warning", "Critical"). Charts use line style or labels, not only hue.

### 3.3 Approved text-on-fill pairs

Use these pairs; they are measured. Do not invent others without measuring.

| Text on fill | Ratio | OK for |
| --- | --- | --- |
| `--app-cream` on `--app-ink` | 16.6:1 | Primary button, active nav |
| `#fff` on `--app-loss-text` | 6.7:1 | Destructive confirm button |
| `--app-text-muted` on white | 6.5:1 | Body text |
| `--app-teal-strong` on white | 5.7:1 | Links |
| `--app-teal-strong` on `--app-teal-bg` | 5.2:1 | Positive chip text |
| `--app-loss-text` on `--app-loss-bg` | 5.7:1 | Loss chips, critical alerts |
| `--app-warn-text` on `--app-warn-bg` | 6.1:1 | Warning chips, alerts |
| `--color-violet-text` on `--color-violet-bg` | 7.5:1 | AI tags |
| `--app-loss` on white | 4.8:1 | P&L loss text, 13px and up |
| `--app-gain` (`#0a7a60`) on `--app-teal-bg` | 4.8:1 (5.3:1 on white) | Positive P&L text and delta chips. Darkened from `#0b8266` (4.3:1 on the chip) on 2026-12-15. |

---

## 4. Typography

**Manrope** (UI and content) and **JetBrains Mono** (labels and symbols). Shared with the landing page. Never add a font.

### 4.1 The app scale

The app is denser than the landing page, so it uses a smaller scale. These sizes exist in the code today; use exactly these.

| Role | Size / weight | Details |
| --- | --- | --- |
| Page title (`h1`) | 32px / 600 | `letter-spacing: -0.025em`; 28px on phones. |
| Section title (`h2`) | 19px / 600 | `-0.02em`. One per section. |
| Card / drawer title | 17–20px / 600 | Dialog titles 17px; drawer name 20px. |
| Sub-heading (`h3`) | 14px / 600 | Inside a card. |
| Body | 14–15px / 400 | `line-height: 1.5–1.55`; cap line length at `62ch`. |
| Control / table text | 13.5px / 400–600 | Buttons, inputs, table cells. |
| Caption, link, note | 12.5px / 400–500 | "View all →", helper text, notes. |
| Badge / chip | 11.5px / 500–600 | |
| Eyebrow, table header | mono 10.5–11.5px | `uppercase`, `letter-spacing: .08–.12em`, `--app-text-faint`. |
| Big number | 28–40px / 600–700 | `font-variant-numeric: tabular-nums`. |

### 4.2 Rules

- **Numbers are tabular.** Every figure that can change or sit in a column gets `font-variant-numeric: tabular-nums`, right-aligned in tables.
- **Mono is for labels and symbols**: eyebrows, table headers, tickers (`RELIANCE`), keyboard hints (`⌘K`), timestamps. Never for body text or buttons.
- **Sentence case** for everything: headings, buttons, tabs. Uppercase only for mono eyebrows and table headers (done in CSS, with `text-transform`, not typed in caps).
- One `h1` per page; do not skip levels.
- Weights used: 400, 500, 600 (app) and 700–800 (landing only). Do not use 300 or 900.
- Minimum size 11px, and only for eyebrows and badges.
- **Numbers use the Indian format**: `Intl.NumberFormat('en-IN')`, `₹` before the figure with no space (`₹56,932`), lakh/crore grouping, a real minus sign `−` for negatives, and units spelled out (`₹1.2 Cr`, `12.4 L`). Prices to two decimals, percentages to one or two, never mixed in one column.

---

## 5. Spacing and layout

### 5.1 Grid

- **4px base.** Use the `--space-*` scale (4, 8, 12, 16, 20, 24, 32 …). In the app the common steps are 8, 12, 16, 20, 24.
- **Page container**: `max-width: 1240px`, centred, `padding: 32px 24px 0`; **16px side padding under 760px**. Content area bottom padding leaves room for the floating assistant (120px) and, on phones, the bottom bar (`4.5rem` + safe area).
- **Gaps**: 16px between cards in a grid, 12px inside a card between small items, 18–20px between sections.
- **Columns**: always `grid-template-columns: repeat(n, minmax(0, 1fr))`, **never plain `1fr`** (it overflows on mobile).
- **Readable measure**: prose is capped at `62ch`.

### 5.2 Breakpoints

| Name | Width | What changes |
| --- | --- | --- |
| Phone | ≤ 760px | Sidebar becomes a bottom bar (5 slots + "More" sheet), 16px gutters, strips become snap carousels, tables scroll sideways. |
| Tablet | 761–1179px | Metric strips go 2 × 2. |
| Desktop | ≥ 1180px | Metric strips go 4 across. Sidebar 240px (collapsible). |

Design **phone first**, then widen. Test at 360px, 760px and 1280px.

### 5.3 Page anatomy

```
┌──────── sidebar ────────┬────────────── header (sticky, z 40) ─────────────┐
│ logo        collapse    │ search ⌘K            bell  ₹  account            │
│ OVERVIEW                ├──────────────────────────────────────────────────┤
│  ● Dashboard (active)   │  EYEBROW (mono)                  [primary action]│
│  Portfolio              │  Page title (h1)                                 │
│ MARKETS …               │  Section title (h2)                  View all →  │
│ AI & TOOLS …            │  ┌ card ┐ ┌ card ┐ ┌ card ┐ ┌ card ┐             │
│ SETTINGS …              │  └──────┘ └──────┘ └──────┘ └──────┘             │
└─────────────────────────┴──────────────────────────────────────────────────┘
```

Every page: **eyebrow → h1 → optional one-line description → one primary action at the top right → sections**. One primary action per screen region.

---

## 6. Shape: edges, radii and borders

**"Soft edges"** is the signature. Corners are never sharp. The ladder, from large to small:

| Token | px | Use |
| --- | --- | --- |
| `--radius-pill` | 999 | **Every interactive control**: buttons, inputs (single-line), selects, tabs, chips, badges, nav items. |
| `50%` | circle | Icon buttons, avatars, notification dots. |
| `--radius-xl` | 28 | **Cards**, dialogs, large panels. |
| `--radius-lg` | 22 | Alerts, empty-state boxes, nested panels, multi-line inputs. |
| `--radius-md` | 16 | Inset panels, skeleton blocks, small cards. |
| `--radius-sm` | 12 | Menus and popovers. |
| `--radius-xs` | 8 | Menu rows inside a 12px menu, small inset chips. |

**Nesting rule:** an inner radius = outer radius − padding between them (never larger than the outer). A 28px card with 18px padding holds 10–16px panels, not 28px ones.

**Borders**: 1px, always. `--app-border-soft` on cards, `--app-border` on controls, `--app-border-softer` for row dividers. Strong borders (`--app-ink`) only for the selected state of a choice card. No 2px borders except the 2px left accent on alert rows and timeline items (`--app-*-accent`).

**Never**: sharp (0px) corners, mixed radii on one component, raw `8px/10px/12px/14px` in new code, drop shadows on controls, double borders (card inside card with both bordered: use a fill instead).

---

## 7. Elevation and layers

Elevation separates; it does not decorate. Four levels:

| Level | Looks like | Value | Use |
| --- | --- | --- | --- |
| 0 — flat | border only | `1px solid var(--app-border-soft)` | Inset panels, table rows, chips. |
| 1 — card | soft, long, low | `--shadow-card` | Cards on the wash. |
| 2 — raised | menu | `--shadow-menu` | Menus, popovers, sticky bars. |
| 3 — overlay | dialog / drawer | dialog `--shadow-overlay`, drawer `--shadow-drawer` | Modals, drawers. |

Scrims: drawer `rgba(22,25,28,.32)`, dialog `rgba(22,25,28,.45)`.

**z-index**: content 0 · menus/popovers 30 · sticky header 40 · drawers 70 · dialogs use the native `<dialog>` top layer. Do not invent new z-index numbers; add a step here first.

Hover-lift (a card rising on hover) is only for **clickable** cards and only inside `@media (hover: hover) and (pointer: fine)`. A static data card never moves.

---

## 8. Components

Every component has **states**: default, hover, focus-visible, active/pressed, disabled, loading, error. A component is not finished until all are designed. Hover styles are always wrapped in `@media (hover: hover) and (pointer: fine)`.

### 8.1 Buttons

All buttons: **pill**, `font-family: var(--font-sans)`, 13.5px, weight 600, no underline, `cursor: pointer`, label in sentence case, 2–3 words, starts with a verb ("Add holding", "Save changes").

| Kind | Look | When |
| --- | --- | --- |
| **Primary** | `--app-ink` fill, `--app-cream` text, no border. `padding: 11px 22px` (compact `8px 18px`). Hover: fill `#292c33`. | The one main action in a region: Save, Add, Run. **One per region.** |
| **Secondary** | `--color-surface` fill, `1px solid --app-border`, ink text. Hover: `--app-pill-bg` fill. | Alternative actions: Cancel, Manage, Export. |
| **Tertiary / link-button** | No fill, no border, `--app-teal-strong`, 12.5–13px / 500. Hover: underline. | Low-emphasis inline actions: "Show more", "Reset". |
| **Destructive (outline)** | Secondary look, text `--app-loss-text`. | Start of a destructive flow: "Delete…". |
| **Destructive (confirm)** | `--app-loss-text` fill, white text. | Only inside a confirm dialog, as the final step. |
| **Icon button** | 36px circle, `1px solid --app-border`, white. | Close, collapse, kebab. Needs `aria-label`. |
| **Chip / toggle** | Pill, `--app-pill-bg` off, `--app-ink` + cream on. | Filters; presets (§8.6). |

**States**
- **Focus-visible**: `outline: 2px solid var(--focus-ring); outline-offset: 2px` (`--focus-ring` = `--app-teal-strong`, 3.1–5.7:1 on every surface incl. the dark landing and ink buttons). This is the global `:focus-visible` rule; do not override it per component. Never `outline: none` without a replacement.
- **Pressed**: no movement. Colour change only (primary → `#16191c` stays; secondary → `--app-border` fill).
- **Disabled**: `opacity: .6; cursor: not-allowed`; keep the label. Explain why in adjacent text (`aria-describedby`), not a tooltip alone.
- **Loading**: keep the width, swap the label for the progressive verb ("Saving…"), `cursor: progress`, `aria-busy="true"`; do not show a spinner inside a pill smaller than the label.
- **Tap target**: ≥ 44px on touch. `app/globals.css` already gives every button, select, tab and text input that minimum height on a coarse pointer, so a module needs no rule of its own. A **fixed-size** control (round icon button, chip ×, dot) also takes `data-touch`, or the minimum height would stretch it: `"grow"` makes it 44 × 44 on touch, `"halo"` keeps its look and widens only the hit area, `"halo-y"` only upwards and downwards (controls side by side). `role="switch"` gets the halo by itself.

**Do not**: put two primaries side by side; use teal as a button fill; use red fills outside a confirm; use all-caps labels; ship an icon-only button without `aria-label`.

### 8.2 Links

| Type | Look | Example |
| --- | --- | --- |
| **In prose** | `--app-teal-strong`, **always underlined** (`text-underline-offset: 3px`), hover thickens. | "Read the methodology." |
| **Section "view all"** | 12.5px / 500, `--app-teal-strong`, no underline, ends with `→`; hover: underline. Sits right-aligned on the section's title row. | `Open Markets →` |
| **Item link in a list** | Ink, 13.5px, no underline; hover: underline. | News headlines |
| **Navigation** | Sidebar pill rules (§8.9). | |
| **External** | Same as above plus a trailing `↗`, `target="_blank"`, `rel="noopener noreferrer"`; say "opens in a new tab" in an `aria-label` or visually-hidden text. | Source filings |

Rules: a link goes **somewhere** (a URL); an action that changes data is a **button**. Link text says where it goes ("View all alerts", not "Click here"). Visited state is not styled. A link in running text must not rely on colour alone, so it is underlined. Links on the wash use `--app-teal-strong` (4.6:1 there).

### 8.3 Cards

- **Surface** `--color-surface`, **border** `1px solid --app-border-soft`, **radius** `--radius-xl`, **shadow** `--shadow-card`.
- **Padding** `18–22px`; **16px on phones**.
- **Head row**: title (h2/h3) left, optional link or segmented control right, `align-items: baseline`, 12px gap, 12px below.
- **Metric card** (index strip): label 12.5px muted → value 22–28px/600 tabular → change chip + sparkline. Equal heights in a row.
- **Inset panel** inside a card: no shadow, `--app-teal-tint` or `--app-pill-bg` fill, `--radius-md`.
- **Clickable cards** are one `<a>` or `<button>` covering the card (not a click handler on a div), with the hover-lift rule and a focus ring on the card.
- **Never** nest a bordered card in a bordered card; never put a card on a card of the same colour without a fill change.

### 8.4 Collapses (accordions, disclosures)

Use a collapse when content is **secondary, long, or repeated** (FAQ, filters, methodology, per-chapter detail). Do not hide the one thing the user came for.

**Anatomy**: a bordered row (card style: white, hairline border, `--radius-lg`) → a header **button** spanning the whole row → an animated panel.

| Part | Spec |
| --- | --- |
| Header | `<button type="button">`, full width, `min-height: 44px`, `padding: 20px 24px` (16px 20px compact), title 15–17px / 700 (app: 600), left-aligned. |
| Indicator | Right side. App: a **chevron** 18px, rotates 90° → closed ▸ / open ▾. Marketing: a 28px circle with `+` rotating 45° to `×`, filled ink when open. Pick one per page; the app uses the chevron. |
| Semantics | `aria-expanded` on the button, `aria-controls` → panel `id`; panel `role="region"` + `aria-labelledby` for important sections. Native `<details>/<summary>` is acceptable for simple disclosures and gives this for free. |
| Animation | Grid-rows trick: `display: grid; grid-template-rows: 0fr → 1fr; transition: grid-template-rows var(--duration-base) var(--ease-out)`; inner wrapper `overflow: hidden`. Chevron rotates over `--duration-fast`. |
| Reduced motion | `@media (prefers-reduced-motion: reduce) { transition: none }`, final state instantly. |
| Closed content | Must not be focusable or announced: add `visibility: hidden` (transitioned) or `inert` while closed. |
| Default | **Closed** for secondary detail, **open** for the first of a list of primary chapters. Never persist open state across visits unless the user set it. |
| Behaviour | Independent (multiple open) by default. Use exclusive (one open) only for FAQs. Keyboard: Enter/Space toggles; Tab moves on; no arrow-key magic needed. |
| Spacing | 12px between stacked collapse rows; panel text `padding: 0 24px 24px`, `line-height: 1.6`, muted text colour. |

### 8.5 Inputs and forms

- **Text input / select**: pill (`--radius-pill`), `padding: 10px 16px`, 13.5px, `1px solid --app-border-control` (`#b4ad9b`; never `--app-border`, which is for cards and dividers), white fill, ink text, placeholder `--app-text-subtle`. Multi-line (`textarea`) uses `--radius-lg`, not a pill.
- **Label** above the control, 12.5px / 500, `--app-text-muted`. Placeholder is a hint, **never the label**.
- **Focus**: `border-color: var(--focus-ring)` **and** `box-shadow: var(--focus-glow)` (a 3px teal halo). Already applied to every input, select, search, composer and notes field.
- **Helper text** 12.5px `--app-text-faint`, linked by `aria-describedby`.
- **Error**: border `--app-loss`, message 12.5px `--app-loss-text` *with* an icon or "Error:" prefix, `aria-invalid="true"`, message linked by `aria-describedby`. Say what is wrong and how to fix it; never "Invalid input".
- **Validate on blur and on submit**, not on every keystroke. Validate with Zod on the server too.
- **Checkbox / switch / radio**: 20–22px target visible, 44px hit area; switch = pill track, ink when on; label to the right; the whole row is clickable.
- **Search**: pill, leading magnifier icon, keyboard hint (`⌘K`) in a mono chip at the end.
- **Forms**: single column; related fields grouped under an h3; the primary button at the bottom-left of the form, secondary next to it; Enter submits.
- **Dangerous input** (delete account, wipe data) uses the **typed-confirm dialog** (§8.8).

### 8.6 Segmented controls, tabs, chips

- **Segmented control** (range 1W/1M/1Y/5Y, view toggles): a `--app-pill-bg` track, pill options, the **selected option is a white pill with a hairline shadow** and ink text; unselected are `--app-text-muted`. `role="tablist"` or radio group; arrow keys move.
- **Page tabs** (Settings): same pill language as the sidebar: selected = ink fill + cream text (the rule; check `SettingsTabs.tsx` matches when you touch it).
- **Filter chips**: pill, `--app-pill-bg` off, ink fill on, ≥ 32px tall, ≥ 44px hit area on touch.
- Tabs switch **views of the same thing**; they are not navigation between pages (use links).
- **Keyboard**: a `tablist` or `radiogroup` puts `onKeyDown={onRovingKeys}` (`components/common/rovingKeys.ts`) on the container and `tabIndex={selected ? 0 : -1}` on each choice: one Tab stop, arrows, Home and End.

### 8.7 Badges, pills and status

Small, pill, 11.5px / 500–600, `padding: 2–3px 8–10px`, never wrapping. Always **text + colour**.

| Status | Fill | Text |
| --- | --- | --- |
| Positive / ok / open | `--app-teal-bg` | `--app-teal-strong` |
| Negative / critical | `--app-loss-bg` | `--app-loss-text` |
| Warning / stale | `--app-warn-bg` | `--app-warn-text` |
| Neutral | `--app-border-softer` | `--app-text-subtle` |
| AI-generated | `--color-violet-bg` | `--color-violet-text` |
| Count (notifications) | `--app-loss-text` fill | white, 9+ cap |

Delta chips carry a **glyph and sign**: `▲ +₹20 (0.0%)`.

### 8.8 Overlays: dialogs, drawers, menus, popovers

| Overlay | Spec | Use |
| --- | --- | --- |
| **Dialog** (native `<dialog>`) | `width: min(92vw, 400px)`, white, `--radius-xl`, padding 24, level-3 shadow, scrim .45. Title 17px / 600 → message 14px muted → actions right-aligned, 10px gap (Cancel secondary, confirm primary or destructive). | Confirmations and short decisions. |
| **Typed-confirm dialog** | As above plus an input where the user types the exact word. Confirm disabled until it matches. | Irreversible deletion. |
| **Drawer** | Right-aligned, `width: min(480px, 100%)`, full height, white, 20px padding, left hairline, scrim .32; slides in 24px / 220ms (motion-safe). Header: mono symbol + 20px name + 36px close. | Detail of one item without leaving the page (holding, skill vault). |
| **Menu** (kebab, export) | White, `--radius-sm`, padding 6, level-2 shadow, rows 10×12 padding with 8px radius, hover `--app-pill-bg`, `min-width: 150px`. Opens below-right, 6px offset. | Row actions. |
| **Popover / info** | Same surface as a menu, max 280px, arrow-less. | Explaining a term. |

**Shared behaviour** (keep your own markup and CSS, do not write another dismiss effect):

- A menu or option list uses `useMenu` (focus moves to the first or chosen item, arrows, Home and End, Esc and Tab return to the button). `KebabMenu` is the ready-made row menu.
- A popover with other content (form controls, links, a list to read) uses `useDismiss` and does **not** claim `role="menu"`.
- `ConfirmDialog` and `TypedConfirmDialog` take `busyLabel` with the verb in progress ("Deleting…", "Removing…"); the default is "Working…".

All overlays: `Esc` closes; focus moves in and returns to the trigger; focus is trapped in modals; scrim click closes non-destructive ones only; `aria-modal="true"` (or native `<dialog>`); the page behind does not scroll. A menu or popover closes on outside click and on `Esc`.

**Confirmation language**: name the object and the consequence ("Delete 3 holdings? This cannot be undone."), button says the action ("Delete holdings"), never "OK".

### 8.9 Navigation

- **Sidebar** (desktop): 240px, collapsible to icons. The collapse control is the **panel icon** (the same glyph as the Mitra chat list toggle), a borderless 32px round button. **Collapsed, only the logo shows; hover or keyboard focus swaps it for the panel icon and clicking expands** (touch: tap the logo). Collapsed, the header's single divider is the only one above the first icon. Group labels in mono eyebrow style. **Item** = pill, `padding: 9px 12px`, 14px, 18–20px icon + label, muted text; hover `--app-pill-bg`; **active = `--app-ink` fill with `--app-cream` text**; `aria-current="page"` on the active link. Collapsed: icon only with tooltip and `aria-label`.
- **Header** (sticky, z 40): search pill (grows), notification bell with count badge, account chip. No hide-values or shortcut buttons on desktop: `H` and `?` do those. The phone header keeps its ₹ hide-values button, since it has no keyboard. Bottom hairline only.
- **Phone bottom bar**: a fixed 5-slot bar, one slot opening the "More" sheet; icon over a 11–12px label, active = ink, safe-area padding.
- **Breadcrumbs / "Back"**: a text link with `←` at the top of a detail page.
- **Order of items follows the user's journey** (Overview → Markets → AI & tools → Settings), and never reorders itself.

### 8.10 Tables and lists

- **Header cell**: mono 10.5px, uppercase, `.08–.1em` tracking, `--app-text-faint`, sticky (`top: 0`, white), `padding: 12px 14px`.
- **Body cell**: 13.5px, `padding: 12px 14px`, row divider `--app-border-softer`, row hover `--app-teal-tint`.
- **Alignment**: text left, **numbers right**, never centre. Tabular numerals. Symbol in mono.
- **Gain / loss**: coloured text *and* glyph/sign.
- **Sort**: header is a button with an arrow and `aria-sort`; the sorted column is ink.
- **Overflow**: wrap in a scroll container (`overflow-x: auto`) with the first column sticky; never shrink text below 12.5px.
- **Dense lists** (alerts, news): rows separated by hairlines, not cards; 14px gap.
- **Pagination**: pill buttons, "Page 2 of 14", prev/next; keep the user's sort and filters.
- **Empty table**: never an empty grid; use an empty state (§9).

### 8.11 Charts and sparklines

- Line 1.5–2px, round caps; area fill 8–12% of the line colour; baseline dashed hairline; labels mono 10.5–11px `--app-text-faint`.
- Up series `--app-gain`/teal, down series `--app-loss`; the chart title or an adjacent chip states the direction in words.
- Tooltips follow the menu surface (§8.8). Charts are keyboard-reachable (arrow keys read each value, as the portfolio chart does) and have a text summary.
- Never truncate the y-axis to exaggerate a move without saying so. Show the period and the as-of time.
- No gradients under lines that suggest a "profit zone"; no 3D, no animation on data change.

### 8.12 Icons

Inline SVG, **18–22px**, `stroke-width: 1.9`, round caps and joins, `currentColor`, from `NavIcons.tsx` where one exists. Decorative icons are `aria-hidden="true"`; icon-only controls get an `aria-label`. One icon per concept across the product. Provider/brand logos use the shared `ProviderLogo` with its fallback.

### 8.13 Keyboard shortcuts

Every page of the app is reachable from the keyboard, and the user can change any key. The model is the one Gmail, GitHub and Linear use, so it is already in people's fingers. Logic lives in `src/lib/shortcuts/shortcuts.ts` (pure, tested); the registry `SHORTCUT_DEFS` is the only place a shortcut is defined.

| Kind | How it works | Defaults |
| --- | --- | --- |
| **Go to a page** | `G`, then one letter (within 1.2 s). Mnemonic, one per sidebar page. | D Dashboard, P Portfolio, M Markets, E Screener, F Funds, I IPOs, R Research, N News, C Mitra chat, T Agents, V Advisor (local only), A Alerts, O Notes, S Settings, X API |
| **Interface action** | A bare key. | `/` search, `[` collapse or expand the sidebar, `H` hide or show values |
| **Fixed, not editable** | | `Ctrl/⌘ K` search, `?` this list, `G` the chord leader |

Rules:
- **A new page ships with a go-to shortcut** (add it to `SHORTCUT_DEFS`; a test fails if a sidebar page has none). Pick the first free letter that is a fair mnemonic; never reuse `G` or `?`.
- **Never fire while typing** (input, textarea, select, contenteditable) or while a modal is open, and never with Ctrl, Alt or ⌘ held (those belong to the browser and OS). The master switch in Settings turns them all off.
- **Plain keys only**: letters and digits for go-to, plus `[ ] \ / , . ; ' - =` for actions. No function keys, no chords of three.
- **Discoverable**: `?` (and Settings > Preferences) opens the reference; the header has no shortcut or hide-values buttons, because `?` and `H` do those; the sidebar tooltip shows "G then X"; both always show the user's own keys. Never document a key anywhere except by reading the registry.
- **Editable in Settings > Preferences > Keyboard shortcuts**: press the new key; a key already used (same kind) or a reserved key is refused with the name of what holds it; per-row Reset and Reset all. Only differences from the defaults are stored (`shortcuts.bindings` in preferences).
- **Robust key detection**: `?` is accepted as `key === "?"` or as the physical Shift + `/`.

### 8.14 The Mitra mascot

Mitra's face is **one component, `MitraOrb`** (`src/components/mitra/MitraOrb.tsx`, [ADR 0110](./decisions/0110-mitra-orb-single-mascot.md)). It is the same character on every page because every page renders it from there. **Never redraw it, copy its CSS, or build a lookalike** (no gradient circle with two dots). A change to the character is an edit to that one component.

**Anatomy.** A teal gradient sphere (`--app-teal-strong` core to `--app-teal-bg` rim) with a high highlight and a faint grain, two cream pill eyes with a soft shadow, and a glow. Everything is sized in `em` from the single `size` prop.

**Poses** (`orbState.ts` is the only list; `idle` is the default):

| State | Reads as | Used for today |
| --- | --- | --- |
| `idle` | Resting, breathing, blinking | Default; floating assistant; empty AI card |
| `focus` | Flat-topped, slightly tilted eyes, tight glow | The user is composing: the message box is focused with text in it |
| `thinking` | Looks up, glowing thought bubble | Waiting for a reply or an insight |
| `writing` | Looks down, three typing dots inside | Reply or insight text streaming |
| `searching` | Radar sweep across the face plus an outer ring | Web or research tools running |
| `listening` | Leans in, strong teal ripples | The dictation mic is on |
| `working` | Squinting eyes, spinning arc | Other tools running |
| `done` | Chunky smile, one pop and sparks | A reply just finished (holds about 2.6s, then settles to `idle`) |
| `sleeping` | Closed lids, rising "z" | No pointer, key or touch for 2 minutes, or the tab is hidden; any activity wakes it |
| `alert` | Same character in amber, wide eyes, thin pulse ring | The last request failed (it clears on the next send). The only place amber appears on the mascot |

**Choosing a pose.** Never pick one ad hoc. A conversation takes its pose from `useMitraPresence`, which feeds `presenceState` with what it knows (the reply's activity stage, a failure, the mic, whether the user is composing) and owns the two timers (the `done` hold, and sleep). The priority is alert, listening, the work stages, done, focus, sleeping, idle. Per-reply avatars use `orbStateForChat`. A new surface that needs a new meaning extends `orbState.ts`, with a test.

**Where it shows.** Mitra chat has one always-visible orb in the page header that follows the whole conversation (so every pose is reachable, not only the ones a message avatar can show); each assistant message also carries its own avatar for the reply it belongs to. The floating assistant's panel header uses the same hook, and its launcher rests and sleeps.

**Sizes.** 26-30px beside text (headers, chat avatar), 44px launcher, 76px as the hero of an empty card. Below 28px the glow, grain and shading are dropped for a crisp edge; do not go under 16px.

**Behaviour.** The eyes follow the pointer and the body leans a few pixels toward it (`track={false}` turns it off). It is decorative: `aria-hidden` unless you pass `label` because the orb is the only thing saying what state Mitra is in. Under `prefers-reduced-motion` every loop and the pointer tracking stop and each pose shows as a still.

**Motion exception.** §10 bans auto-playing loops on data screens; the mascot's breathing, blinking and per-pose loops are the one allowed exception, because they carry state and stay inside a 26-76px avatar. Do not add loops anywhere else.

---

---

## 9. States: loading, empty, error, stale

Every data surface designs all four.

| State | Pattern |
| --- | --- |
| **Loading** | A **skeleton** of the final layout: `--app-border-softer` blocks, `--radius-md`, a 1.4s shimmer that is **motion-safe only** (static block under reduced motion). Heights match the real content so nothing jumps. No spinners for page-level loads; a small inline "Loading…" is fine inside a button. |
| **Empty** | A white box (`--radius-lg`, hairline border, 18×20 padding): one sentence of what this will show, one sentence of how to fill it, **one** primary button. 14px, max 62ch, left-aligned, no illustration clutter. |
| **Error** | Plain words: what failed, whether the data is safe, what to do. A secondary "Try again" button. Never a stack trace, never blame. Network failure of one card must not blank the page. |
| **Unavailable data** | `—` plus a muted reason ("Not reported yet"). **Never `0`, never a guess.** Use the shared `DataUnavailable` pattern. |
| **Stale** | Warning chip with the as-of time ("Prices as of 3:30 pm, 15 Dec"). Market data without a timestamp is not allowed. |
| **Success** | Inline confirmation next to the action ("Saved"), through `LiveStatus` (`components/common`): it stays mounted and changes its text, which screen readers announce reliably. Without a `className` it announces but shows nothing. There is no global toast system today; do not add one without a design pass. |

Progress for long jobs (research reports, imports): a determinate bar when the total is known, otherwise a labelled step list; always cancellable.

---

## 10. Motion

Motion explains change; it never decorates and never blocks.

| Token | Value | Use |
| --- | --- | --- |
| `--duration-fast` | 180ms | Hover, press, chevron rotation |
| `--duration-base` | 320ms | Collapses, nav item colour, sidebar width |
| `--duration-slow` | 500ms | Page-load fades |
| `--ease-out` | `cubic-bezier(.2,.8,.3,1)` | Everything that moves in |

Allowed: fade-and-rise (12px) on first paint of AI content, drawer slide (24px, 220ms), collapse height, skeleton shimmer, hover colour change. **Not allowed**: bouncing, parallax, number "slot machines", flashing price changes, auto-playing loops on data screens.

`@media (prefers-reduced-motion: reduce)` (or wrap in `no-preference`) must render the **final state instantly**. A reduced-motion user must never see something stuck hidden.

---

## 11. Accessibility (non-negotiable)

- **Contrast**: text 4.5:1 (3:1 for ≥ 18.66px bold / 24px), UI components and focus rings 3:1. Measure on the real background, including the wash.
- **Focus**: every interactive element shows the 2px `--focus-ring` outline with 2px offset on `:focus-visible`; inputs add the `--focus-glow` halo. Tab order follows reading order. No keyboard traps except modals (which trap deliberately).
- **Targets**: 44 × 44px minimum on touch.
- **Semantics**: real `button`, `a`, `nav`, `main`, `header`, one `h1`, lists for lists, tables for tabular data with `<th scope>`. Landmarks labelled when repeated.
- **Names**: icon-only controls have `aria-label`; charts have a text alternative; status changes use `aria-live="polite"`.
- **Forms**: visible labels, programmatic errors, no placeholder-as-label.
- **Colour alone** never carries meaning (§3.2).
- **Zoom/reflow**: usable at 200% zoom and 320px width without two-axis scroll.
- **Reduced motion**, **forced colours** (do not rely on background-colour alone for state: pair with border or text).
- **Masking**: the "hide values" toggle must hide **every** monetary value on the page, including chart labels and tooltips.

---

## 12. Content and voice

- **Plain, exact, calm.** "Your portfolio is down ₹189 (0.3%) over the last year." not "Ouch!" or "Huge gains 🚀".
- **Describe, never instruct.** "RELIANCE rose to ₹1,278.40" / "Stock is above your target" ✓. "Buy", "Sell now", "Don't miss" ✗. No return promises, no guarantees, no urgency.
- **AI is labelled** with the violet tag and a one-line caveat ("AI-generated from the sources below; check before you rely on it"). It always shows its sources.
- **No fake precision or invented stats** (also: no user counts or "battle-tested" in copy).
- **Sentence case**, active voice, second person for the user's own data ("Your holdings"), first person plural almost never.
- **Buttons are verbs**; empty states say what happens next; errors say how to recover.
- **Dates**: `15 Dec 2026`, times in IST with the zone shown the first time (`3:30 pm IST`), relative time only with the absolute on hover.
- **Never** use emoji in UI chrome, exclamation marks in errors, ALL CAPS sentences, or jargon without an info popover.
- **Disclaimers** are short, persistent where advice could be inferred, and linked to the full text.

---

## 13. Responsive behaviour

- Mobile-first CSS: base = phone, `@media (min-width: …)` widens. (The code today mostly uses `max-width: 760px`; new modules should pick one direction per file and not mix.)
- Metric strips: horizontal **snap carousels** on phones, 2×2 on tablets, 4-up on desktop.
- Tables: horizontal scroll with a sticky first column, or switch to stacked "key: value" cards under 600px for ≤ 5 fields.
- Dialogs become full-width sheets from the bottom on phones; drawers become full-screen.
- Hover-only information must have a touch equivalent (tap to reveal).
- Fixed UI (bottom bar, assistant button) respects `env(safe-area-inset-*)` and never covers the last row of content.
- Test: 360px, 414px, 760px, 1024px, 1280px, 1920px, plus 200% zoom.

---

## 14. Patterns for this product

- **Metric / index card**: label, value, change chip, sparkline. Value masks with the global toggle.
- **P&L display**: `▲/▼` + signed amount + percentage in brackets; colour by sign; the period beside it.
- **Alert row**: 2px left accent in the tone colour, tone chip (Warning / Critical), mono type label ("PRICE TARGET"), age on the right, one sentence of body.
- **AI block**: violet tag, answer, collapsible sources, feedback controls; no icon that implies authority (no scales, no shields).
- **Provenance line**: "Source · as of time" under any externally sourced figure (11.5–12.5px, `--app-text-subtle`).
- **Confirmation of risky action**: dialog → typed confirm for irreversible → a plain "what happens next" line.

---

## 15. Do and don't (the agent checklist)

**Before you write a line of CSS**
- [ ] Re-read §3 (colour roles), §6 (radii), §8 (the component you are building).
- [ ] Find the closest existing component (`components/common`, `appshell`, `dashboard-charts`) and reuse it.

**Do**
- Use tokens (`var(--app-*)`, `--radius-*`, `--space-*`, `--shadow-*`, `--duration-*`).
- Make every interactive thing a pill, every container a large-radius card.
- Put data on white cards; keep the wash for titles and links.
- Add sign + glyph + colour for gain/loss.
- Wrap hover in `(hover: hover) and (pointer: fine)` and motion in `prefers-reduced-motion`.
- Design the loading, empty, error and stale states.
- Give every icon-only control an `aria-label`.

**Don't**
- Don't hardcode hex, `px` radii, shadows or durations (except the shell gradient recipe).
- Don't add Tailwind, shadcn, a UI library, a font, or a second gradient.
- Don't use teal for decoration, red for loss, or colour as the only signal.
- Don't nest cards, centre numbers in tables, or truncate numbers silently.
- Don't show `0`, a guess, or a stale number without its time.
- Don't write "Buy/Sell", return promises, or urgency.
- Don't ship a state you did not look at in a browser at 360px and 1280px.

**Definition of done for a screen**
1. Looks right at 360 / 760 / 1280px on the wash.
2. All states reachable and designed.
3. Keyboard-only run-through works; focus ring visible everywhere.
4. Axe/Lighthouse accessibility shows no new violations; contrast measured for any new colour.
5. Reduced motion renders the final state.
6. Docs updated (this file if a pattern is new), and an API endpoint documented alongside the UI ([AGENTS.md](../AGENTS.md)).

---

## 16. Token reference (app)

Source of truth: `src/styles/tokens.css`. Quick list of what the app uses:

`--app-ink`, `--app-cream`, `--app-bg-top|mid|bottom`, `--app-border|-soft|-softer`, `--app-pill-bg`, `--app-text-muted|faint|subtle`, `--app-teal`, `--app-teal-strong`, `--app-teal-bg`, `--app-teal-bg-strong`, `--app-teal-tint`, `--app-gain`, `--app-loss`, `--app-loss-soft|bg|border|text`, `--app-warn-bg|border|text|accent`, `--color-surface`, `--color-violet-bg|text`, `--radius-sm|md|lg|xl|pill`, `--space-*`, `--shadow-card|card-lg|nav`, `--duration-fast|base|slow`, `--ease-out`, `--font-sans`, `--font-mono`.

**Added 2026-12-15 (#549):** `--focus-ring`, `--focus-glow`, `--shadow-menu`, `--shadow-overlay`, `--shadow-drawer`, `--radius-xs`.

**Still proposed** (do not use until added to `tokens.css` in their own change): `--text-app-*` for the 11.5/12.5/13.5/14 sizes, `--app-shell-bg`.

---

## 17. Known drift (fix when you touch it)

Found while writing this kit. Each is a real mismatch between the rules above and the code on 2026-12-15; the Status column says what has been fixed. When you edit an open one, bring it in line; do not copy the old pattern.

| # | Where | Drift | Rule it breaks | Status |
| --- | --- | --- | --- | --- |
| 1 | Global `:focus-visible` and per-module outlines | Ring was mint `#34c17c` (2.2:1 on cream) or `--app-teal` (2.1:1). | §8.1, §11 | **Fixed**: one `--focus-ring` (3.1-5.7:1 everywhere). |
| 2 | `--app-gain` on `--app-teal-bg` chips | 4.3:1. | §3.3 | **Fixed**: `--app-gain` is now `#0a7a60` (4.8:1). |
| 3 | Inputs: focus | Focus swapped to a 1.3:1 pale border. | §8.5 | **Fixed**: teal-strong border + 3px glow in all 13 modules. |
| 3b | Inputs: resting border | `--app-border` was 1.2:1 on white. | §8.5, §11 | **Improved**: fields use `--app-border-control` `#b4ad9b` (2.2:1) in 64 rules. Full WCAG 1.4.11 (3:1) is `#9a9484`: a one-value change if wanted. |
| 4 | App buttons (`.btnPrimary` etc.) | About 38-40px tall; no touch min-height. Drawer close is 36px. | §8.1, §11 | **Fixed**: one coarse-pointer rule in `globals.css` (#722). Not yet checked on a device. |
| 5 | About 23 button class names across modules | Same look re-declared per file; values drift. Candidate for one shared `Button`. | §8.1 | Open |
| 6 | Raw radii (`8px` ×24, `12px` ×22, `10px` ×20, `14px` ×17, `999px` ×31) | Outside the radius ladder. Menu and kebab now use `--radius-sm`/`--radius-xs`. | §6 | Partly fixed |
| 7 | Type sizes `13.5px`, `12.5px`, `11.5px`, `14px` hardcoded | The app scale has no tokens. | §4 | Open |
| 8 | Heading weight 600 (app) vs 800 (landing) | Intentional by surface; do not "fix" across surfaces. | §4 | By design |
| 9 | `FAQAccordion` | Closed answers stayed in the accessibility tree. | §8.4 | **Fixed**: `visibility: hidden` after the collapse. |
| 10 | Hardcoded shadows | Menu, dialog and drawer now use `--shadow-menu/-overlay/-drawer`; other modules still hardcode theirs. | §7 | Partly fixed |
| 11 | Emails and print exports (`src/emails/templates`, `lib/research/report/export`) | Carry their own hardcoded greys (`#606870`, `#656d72`, `#6d7379`, `#0b7e63`); they did not follow the darkening. Intentional (separate renderers). | §3 | By design |

---

## 18. Open design decisions (not made yet)

- **Dark theme.** A proper dark palette for the app is a separate design and ADR; do not approximate it with filters.
- **A shared `Button`, `Card`, `Badge`, `Collapse`** in `components/ui/`. The patterns above are ready to be extracted once the maintainer agrees.
- **Toasts.** No global notification pattern exists; inline confirmation is the rule until one is designed.
- **Illustration and empty-state art.** None today; text-first by choice.
- **Density modes** (comfortable / compact) for tables.

---

*Updating this file:* change it when a screen introduces a genuinely new pattern, or when drift in §17 is fixed (delete the row). Keep one rule per line, keep every value traceable to a token or a measurement, and never document a value the code does not have without marking it "proposed".
