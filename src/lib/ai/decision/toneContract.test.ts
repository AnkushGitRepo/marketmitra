import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MIN_CONFIDENCE, toneRequest } from './tasks';

/** Also checked by the data service's test_news_decision.py: the Decision prompt is written in both (#703). */
const contract = JSON.parse(
  readFileSync(resolve(process.cwd(), 'services/fundamentals-api/tests/fixtures/news_tone_contract.json'), 'utf8')
) as { items: { title: string; summary: string | null }[]; input: string; questions: unknown; minConfidence: number };

describe('news tone prompt contract', () => {
  it('builds the same request as the data service', () => {
    const request = toneRequest(contract.items.map((item, i) => ({ id: String(i), ...item })));

    expect(request.input).toBe(contract.input);
    expect(request.questions).toEqual(contract.questions);
    expect(MIN_CONFIDENCE).toBe(contract.minConfidence);
  });
});
