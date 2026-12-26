import type { AvailableProviderGroup } from '@/lib/ai/modelRouterLogic';

// What the composer keeps after a send (#754). Nothing the user typed or attached is cleared until the send has
// started, so a chat that cannot be created (network, the conversation cap) loses nothing. Pure.

export function draftAfterSend(current: string, sent: string): string {
  if (!current.startsWith(sent)) return current;
  return current.slice(sent.length).trimStart();
}

export function pendingAfterSend<T extends { readonly key: string }>(pending: readonly T[], sentKeys: readonly string[]): T[] {
  return pending.filter((p) => !sentKeys.includes(p.key));
}

export function chatStartError(error: unknown): string {
  const reason = error instanceof Error && error.message ? error.message : 'Please try again.';
  return `Your message was not sent. ${reason}`;
}

/** True while an IME is composing text; Safari reports keyCode 229 even when isComposing is false (#754). */
export function isImeComposing(event: { readonly isComposing?: boolean; readonly keyCode?: number }): boolean {
  return Boolean(event.isComposing || event.keyCode === 229);
}

/** Returns `saved` when that model is still available, otherwise `'auto'` so the pill and request agree (#754). */
export function resolveValidModelSelection(saved: string, groups: readonly AvailableProviderGroup[]): string {
  if (!saved || saved === 'auto') return 'auto';
  for (const group of groups) {
    if (group.models.some((m) => m.selectionId === saved)) return saved;
  }
  return 'auto';
}
