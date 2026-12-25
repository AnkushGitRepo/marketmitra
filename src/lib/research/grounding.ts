import type { GroundingPassage } from '@/lib/rag/insightContext';
import { untrusted, wrapUntrusted } from '@/lib/ai/untrusted';

const PASSAGE_CHARS = 700;

/**
 * Retrieved passages (scraped news, filings, the investor's notes) as one fenced, sanitised block. They are outside
 * text like any web page: tags, fences and role prefixes are stripped so a poisoned headline cannot pose as an
 * instruction to a call that can fetch pages (#742, the same rule as announcements and web results).
 */
export function fencedPassages(passages: readonly GroundingPassage[]): string {
  return wrapUntrusted(
    passages.map((p) => `(${untrusted(p.source, 80)}) ${untrusted(p.text, PASSAGE_CHARS)}`),
    PASSAGE_CHARS + 100
  );
}
