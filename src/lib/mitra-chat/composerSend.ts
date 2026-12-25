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
