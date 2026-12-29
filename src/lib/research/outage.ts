// A read that failed must not look like an empty answer (#744): an outage of the data service or the database is a 503 with a
// plain message, never "no such company" or "no holdings".

import { NextResponse } from 'next/server';
import { DataServiceUnavailableError } from '@/lib/dashboard/dataServiceError';
import { getCompanyStrict, searchSymbolsStrict } from '@/lib/dashboard/fundamentalsApi';
import type { ResolveSymbolDeps } from './resolveSymbol';

export class HoldingsUnavailableError extends Error {
  constructor() {
    super('The holdings could not be read');
    this.name = 'HoldingsUnavailableError';
  }
}

const DATA_MESSAGE = 'The market data service is not answering right now. Try again in a minute.';
const HOLDINGS_MESSAGE = 'Could not load your holdings. Try again in a minute.';

/** What the data service accepts as a symbol (`services/fundamentals-api/app/api/deps.py`); it answers anything else with 422. */
const SYMBOL = /^[A-Za-z0-9&._-]{1,30}$/;

/** `resolveSymbol`'s reads, which throw when the service cannot be asked. Typed names with spaces go straight to the search. */
export const strictLookups: ResolveSymbolDeps = {
  getCompany: async (symbol) => (SYMBOL.test(symbol) ? getCompanyStrict(symbol) : null),
  searchSymbols: (query) => searchSymbolsStrict(query),
};

/** Turns a failed read inside a route handler into a 503; any other error is left to the caller. */
export function answerOutages(handler: (request: Request) => Promise<Response>): (request: Request) => Promise<Response> {
  return async (request) => {
    try {
      return await handler(request);
    } catch (err) {
      const message = err instanceof DataServiceUnavailableError ? DATA_MESSAGE : err instanceof HoldingsUnavailableError ? HOLDINGS_MESSAGE : null;
      if (message === null) throw err;
      return NextResponse.json({ success: false, error: message }, { status: 503 });
    }
  };
}
