// When the analyst and CIO chat should show the "Mitra is working" row (#614). Pure, so it tests without a browser.

export type ChatStatus = 'submitted' | 'streaming' | 'ready' | 'error';

/**
 * The reply has been asked for but has no part yet: the last message is still the user's. From then on the assistant
 * row shows the orb itself, so the placeholder steps aside. Nothing shows when idle, after Stop, or after an error.
 */
export function showPendingReply(status: ChatStatus, lastRole: 'user' | 'assistant' | 'system' | undefined): boolean {
  return (status === 'submitted' || status === 'streaming') && lastRole === 'user';
}
