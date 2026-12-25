import { isReverificationCancelledError } from '@clerk/nextjs/errors';

// The account API call and how its answer reads on screen (#535). Kept apart from the React hooks so it is testable.

export type AccountActionBody =
  | { action: 'deactivate' }
  | { action: 'reactivate' }
  | { action: 'schedule_deletion'; confirm: string }
  | { action: 'delete_now'; confirm: string };

interface ActionData {
  readonly status?: string;
  readonly erased?: number;
}

export interface AccountResponse {
  readonly success?: boolean;
  readonly error?: string;
  readonly data?: ActionData;
}

export interface ApiResult {
  readonly ok: boolean;
  readonly error?: string;
  readonly data?: ActionData;
}

export type PostAccountAction = (body: AccountActionBody) => Promise<AccountResponse>;

/**
 * Returns the parsed body whatever the status: `useReverification` recognises a deletion that needs a recent sign-in
 * (ADR 0121) by the `clerk_error` in it, asks the user to verify, then calls this again.
 */
export async function postAccountAction(body: AccountActionBody): Promise<AccountResponse> {
  const res = await fetch('/api/settings/account', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const json = (await res.json().catch(() => null)) as AccountResponse | null;
  return { ...json, success: res.ok && json?.success === true };
}

export async function sendAccountAction(post: PostAccountAction, body: AccountActionBody): Promise<ApiResult> {
  try {
    const answer = await post(body);
    if (answer.success) return { ok: true, data: answer.data };
    return { ok: false, error: answer.error ?? 'That did not work. Please try again.' };
  } catch (e) {
    if (isReverificationCancelledError(e)) return { ok: false, error: 'Nothing was changed: you need to confirm it is you first. If you were not offered a way to, sign out, sign in again and retry within 10 minutes.' };
    return { ok: false, error: 'Could not reach the server. Please try again.' };
  }
}
