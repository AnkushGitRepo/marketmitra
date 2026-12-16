// A local instance may point at the same database as the live site (#572). These say what each one may touch.

/** Only a real deployment adds to the public status history: not `next dev`, not a preview. */
export function recordsStatusHistory(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return env.NODE_ENV !== 'development' && (env.VERCEL_ENV ?? 'production') === 'production';
}

/** The hosted site serves signed-in accounts; a local instance serves only its single user (ADR 0010, 0062). */
export function servesUser(userId: string, hosted: boolean): boolean {
  return hosted ? userId !== 'local' : userId === 'local';
}
