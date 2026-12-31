// One fund read that keeps "no such scheme" (null) apart from "could not ask" ('unavailable'), so a data service outage is
// never shown as "not found" (#1059). The list filters cannot tell the two apart: they are cached for an hour.

import { DataServiceUnavailableError } from '@/lib/dashboard/dataServiceError';
import { getFundStrict } from './api';
import type { FundDetail } from './types';

export function getFundOrUnavailable(schemeCode: number): Promise<FundDetail | null | 'unavailable'> {
  return getFundStrict(schemeCode).catch((error: unknown) => {
    if (error instanceof DataServiceUnavailableError) return 'unavailable';
    throw error;
  });
}
