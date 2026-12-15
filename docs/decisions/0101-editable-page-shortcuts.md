# 0101 — A shortcut for every page, editable by the user

Status: accepted (2026-12-15, issue #553; extends the shortcuts added in #32).

## Context

Only five pages (Dashboard, Portfolio, Markets, Mitra chat, Settings) had a "G then a letter" shortcut, the keys were hardcoded, and the `?` reference had no
visible entry point. The maintainer reported that `?` stopped working. It opens the reference on all 13 main pages in a real browser when nothing is focused, and the
master switch was on, so the failure could not be reproduced; the code path depends on `KeyboardEvent.key === "?"`, which some layouts and input methods do not
report, and it is ignored while a field has focus (by design).

## Decision

- **One registry, `SHORTCUT_DEFS`** (`lib/shortcuts/shortcuts.ts`): go-to chords (`G` then a letter) for every sidebar page and three single-key actions
  (`/` search, `[` collapse the sidebar, `H` hide values). The original five go-to keys are kept. A test fails when a sidebar page has no shortcut.
- **User overrides** are stored as `preferences.shortcuts.bindings` (shortcut id to one key), only where they differ from the default. They are validated on save (unknown id,
  reserved `G` or `?`, a malformed key, two shortcuts of one kind on one key are refused with the name of the holder) and ignored on read if invalid, so a bad stored value
  can never break the keyboard. `Ctrl/⌘ K`, `?` and the `G` leader are fixed.
- **Editing UI** in Settings > Preferences: "Change" listens for the next key, with Esc to cancel, per-row Reset and Reset all. The shell, the sidebar hints and the `?`
  dialog all read the same resolved bindings.
- **`?` hardened, not just trusted.** It also matches the physical Shift + `/` (`code === "Slash"`), and the dialog got
  its own element id (it shared `shortcuts-title` with the Settings heading, which broke `aria-labelledby`).

## Amendment (2026-12-15, issue #555)

A round "?" button in the desktop header opened the reference for a day. The maintainer confirmed that the `?` key works and asked for it, and the existing ₹ hide-values button, to go from the
desktop header: `?` and `H` do those jobs. The phone header keeps its ₹ button (no keyboard). The reference stays reachable from Settings > Preferences.

## Consequences

- The sidebar collapse state moved to `components/appshell/sidebarState.ts` so the button and the `[` key share one source of truth.
- Page-specific actions (add a holding, new alert) are not covered; they need per-page wiring and are a follow-up.
- If `?` still fails for the maintainer after this, the next step is a repro (browser, keyboard layout, focused element), not more guessing.
