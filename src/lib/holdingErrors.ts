/** The unique index on { userId, symbol } refused a second holding for one stock (#677). */
export class DuplicateHoldingError extends Error {
  constructor(readonly symbol: string) {
    super(`A holding of ${symbol} already exists`);
    this.name = 'DuplicateHoldingError';
  }
}
