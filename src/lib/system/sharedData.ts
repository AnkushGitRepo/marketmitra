// A local instance may point at the same database as the live site (#572). These say what each one may touch.

/** Who a probe writes the status history as: the public site, a self-hosted install for itself, or nobody. */
export type StatusHistoryWriter = 'hosted' | 'own' | 'none';

/**
 * Never `next dev` or a preview. In hosted mode only the Vercel production deployment writes, so a local
 * build cannot add to the public history (#895). A self-hosted install needs no Vercel variable.
 */
export function statusHistoryWriter(
  hosted: boolean,
  env: Readonly<Record<string, string | undefined>> = process.env
): StatusHistoryWriter {
  if (env.NODE_ENV === 'development') return 'none';
  if (hosted) return env.VERCEL_ENV === 'production' ? 'hosted' : 'none';
  return (env.VERCEL_ENV ?? 'production') === 'production' ? 'own' : 'none';
}

/** The hosted site serves signed-in accounts; a local instance serves only its single user (ADR 0010, 0062). */
export function servesUser(userId: string, hosted: boolean): boolean {
  return hosted ? userId !== 'local' : userId === 'local';
}
