# 0110: One Mitra mascot, the teal orb, drawn in one place

- **Status:** accepted (2026-12-19, #601)
- **Replaces:** the mint "visor" character (`MitraCharacter`) introduced with the AI card redesign

## Context

Mitra had a small illustrated character with four poses (idle, thinking, writing, done). It was used by the floating assistant, the chat avatar and the unused `InsightCard`, had no
listening, searching or error pose, and did not match the softer, brand-teal look the maintainer approved after several design
rounds (reviewed as a standalone gallery before any code reached the app).

The maintainer's requirement is that the mascot is **identical on every page** and is **never recreated**: no page may draw its
own version, and a change to the character must be one edit.

## Decision

- The mascot is the `MitraOrb` component (`src/components/mitra/MitraOrb.tsx` + `.module.css`): a brand-teal gradient sphere with
  two eyes. It is pure CSS (no animation library, no Tailwind), sized from one `size` prop in `em`.
- It has ten poses, defined once in `orbState.ts`: idle, focus, thinking, writing, searching, listening, working, done,
  sleeping, alert. Pages choose a pose only through the mappers there (`orbStateForStage`, `orbStateForChat`,
  `presenceState`), which are unit-tested. Chat poses come from the existing `ActivityStage`, so the avatar shows what Mitra
  is really doing.
- The eyes follow the pointer (`useOrbGaze`): one shared listener for the whole page, written straight to CSS variables, skipping
  orbs that are off screen. Under `prefers-reduced-motion` all motion and tracking stop and each pose stays as a still.
- Below 28px the outer glow, grain and soft shading are dropped for a crisp edge.
- Colour is the brand teal tokens. **Amber is used only by the alert pose**, as a state colour, not as a second brand accent.
- `MitraCharacter` is deleted. Any new surface imports `MitraOrb`; drawing a mascot inline or copying its CSS is a defect.

## Consequences

- The floating assistant (launcher and panel header) and the chat (message avatar and typing placeholder) changed look together.
  `InsightCard` was moved to the orb too but is mounted on no page; it was deleted afterwards (#603,
  [archive](../archive/insight-card.md)) together with its `orbStateForInsight` mapper.
- The old "react harder on card hover" behaviour is gone; the orb reacts to the pointer wherever it is instead.
- Every pose has a real trigger. `useMitraPresence` turns a conversation's signals into one pose by a fixed priority (alert,
  listening, work stages, done, focus, sleeping, idle) and owns the two timers: `done` holds for 2.6s after a reply, and Mitra
  sleeps after 2 minutes without pointer, key or touch (or at once when the tab is hidden). Mitra chat shows it as one orb in
  the page header, because a message avatar scrolls away and can only ever show its own reply.
- Ten looping poses are a deliberate exception to the "no auto-playing loops on data screens" motion rule in the design kit,
  limited to the mascot itself (design kit §8.14).
