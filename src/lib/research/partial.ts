// A research brief can be written from part of a company's figures, but it has to say which part is missing: a read that failed
// must not pass for "the company has no such data" (#1059). Reads here are strict ones, so null still means "not held".

import { DataServiceUnavailableError } from '@/lib/dashboard/dataServiceError';
import type { FactBlock } from '@/lib/ai/researchPrompts';

export interface Part<T> {
  readonly value: T | null;
  /** The part's name when the data service did not answer for it, else null. */
  readonly missing: string | null;
}

export async function readPart<T>(label: string, read: Promise<T | null>): Promise<Part<T>> {
  try {
    return { value: await read, missing: null };
  } catch (err) {
    if (err instanceof DataServiceUnavailableError) return { value: null, missing: label };
    throw err;
  }
}

export const missingParts = (parts: readonly Part<unknown>[]): string[] => parts.flatMap((p) => (p.missing === null ? [] : [p.missing]));

/** Tells the model what was not read, so it does not write that the figures do not exist. */
export const missingFacts = (missing: readonly string[]): FactBlock[] =>
  missing.length === 0
    ? []
    : [{ heading: 'Not loaded for this brief', body: `${missing.join(', ')}. The data service did not answer for these. Do not say or imply that the company has no such figures.` }];

/** The line a reader sees above the summary; empty when everything loaded. */
export const missingNotice = (missing: readonly string[]): string =>
  missing.length === 0 ? '' : `_Could not be loaded just now, so left out of this brief: ${missing.join(', ')}. Try again in a minute._`;
