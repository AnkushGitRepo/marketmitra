// The refusals of the one-off duplicate-holdings cleanup (#677, scripts/dedupe-holdings.mjs). Pure: no database here.

/** Which database a backup was taken from, and which one is about to be written. */
export interface DatabaseSource {
  readonly host: string;
  readonly database: string;
}

/** Null when the operator named exactly the host that is about to be written, else why not. */
export function hostProblem(confirmed: string | undefined, actual: string): string | null {
  if (confirmed === actual) return null;
  return 'writing needs --confirm-host=<the host on the "database:" line above>. Read it first: it must be the database you mean to change';
}

/** Null when the backup says it was taken from this database, else why it must not be restored here. */
export function sourceProblem(backup: Partial<DatabaseSource> | undefined, current: DatabaseSource): string | null {
  if (!backup?.host || !backup.database) return 'the backup does not say which database it came from';
  if (backup.host === current.host && backup.database === current.database) return null;
  return `the backup was taken from ${backup.database} on ${backup.host}, not from the database you are connected to`;
}

/** An error as its kind and code only: a database error's message can quote a user id or a symbol. */
export function describeError(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown error';
  const { code } = error as Error & { code?: unknown };
  return typeof code === 'number' ? `${error.name} (code ${code})` : error.name;
}
