// What a save control shows while a change is on its way to the screen (#530).
//
// A save has two steps: the request, then `router.refresh()`, which re-renders the server page and can take several
// seconds. Controls used to re-enable the moment the request ended, so the old value sat on screen with no sign
// that anything was happening. "Working" now covers both steps.

export const SAVING_LABEL = 'Saving…';

export interface SavingStatus {
  readonly working: boolean;
  readonly label: string | null;
}

export function savingStatus(requestInFlight: boolean, refreshing: boolean): SavingStatus {
  const working = requestInFlight || refreshing;
  return { working, label: working ? SAVING_LABEL : null };
}
