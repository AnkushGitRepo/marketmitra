// Bounds shared by the analyst sweep and the local catch-up loop (ADR 0058, ADR 0062).

/** Dossiers built in one sweep. */
export const MAX_INITIATIONS = 4;
/** End-of-day checks in one sweep. */
export const MAX_HEARTBEATS = 12;
/** Catch-up passes after the app starts, so a long queue cannot spin forever. */
export const MAX_CATCHUP_PASSES = 15;

/** A sweep stops starting new checks after this long, so searching analysts cannot run the route past its 300 s limit. The rest are still due next time. */
export const SWEEP_CHECK_DEADLINE_MS = 200_000;
