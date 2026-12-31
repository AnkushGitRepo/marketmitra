// A sampled server-log line for refused requests (#671), so token guessing or a blocked cross-site write leaves a trace.
// The server log, not the System log: these requests are anonymous, and must not be able to drive database writes.

export type AuthFailure = 'cross-site' | 'token-route' | 'token-invalid';

export interface AuthFailureContext {
  readonly method: string;
  readonly path: string;
}

export interface AuthFailureSink {
  readonly now: () => number;
  readonly warn: (line: string) => void;
}

const QUIET_MS = 60_000;
const METHOD = /^(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)$/;
/** Only the first part under /api: what follows can be a record id, and all of it is the caller's to choose. */
const AREA = /^\/api\/[a-z][a-z-]{0,29}(?=\/|$)/;

function describe(context: AuthFailureContext | undefined): string {
  if (!context) return '';
  const area = AREA.exec(context.path)?.[0];
  return METHOD.test(context.method) && area ? ` ${context.method} ${area}` : '';
}

/** One line for each reason a minute on each instance, with a count of the ones in between. */
export function createAuthFailureLog({ now, warn }: AuthFailureSink) {
  const state = new Map<AuthFailure, { readonly at: number; readonly held: number }>();
  return (reason: AuthFailure, context?: AuthFailureContext): void => {
    const at = now();
    const last = state.get(reason);
    if (last && at - last.at < QUIET_MS) {
      state.set(reason, { at: last.at, held: last.held + 1 });
      return;
    }
    state.set(reason, { at, held: 0 });
    const held = last?.held ? ` (${last.held} more since the last line)` : '';
    warn(`[auth] refused: ${reason}${describe(context)}${held}`);
  };
}

export const logAuthFailure = createAuthFailureLog({ now: Date.now, warn: (line) => console.warn(line) });
