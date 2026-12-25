/** The data service did not answer. Kept apart from "it answered: there is nothing", which callers must not confuse with it (#726). */
export class DataServiceUnavailableError extends Error {
  constructor(path: string) {
    super(`The data service did not answer: ${path}`);
    this.name = 'DataServiceUnavailableError';
  }
}
