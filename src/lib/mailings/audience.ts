/** The ids that are not paused. A deactivated account or one waiting for deletion gets no optional email (#737, ADR 0097). */
export function withoutPausedUsers(ids: readonly string[], paused: readonly string[]): string[] {
  const skip = new Set(paused);
  return ids.filter((id) => !skip.has(id));
}
