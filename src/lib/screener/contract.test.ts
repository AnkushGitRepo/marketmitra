// The TypeScript half of the contract the fundamentals service asserts in
// services/fundamentals-api/tests/test_screener_contract.py (#685).

import { describe, expect, it } from 'vitest';
import contract from '../../../services/fundamentals-api/tests/fixtures/screener_contract.json';
import {
  MAX_SEARCH_LENGTH,
  MAX_TEXT_FILTER_LENGTH,
  SCREENER_BOARDS,
  SCREENER_RANGE_FIELDS,
  screenerFiltersSchema,
  screenerResultRowSchema,
} from '@/lib/dashboard/screenerSchema';
import { toScreenerQuoteRow } from './bulkQuotes';
import { MAX_PAGE_SIZE } from './params';

describe('screener contract with fundamentals-api', () => {
  it('has the same filter fields, boards and sort orders', () => {
    expect(SCREENER_RANGE_FIELDS.map((f) => f.key)).toEqual(contract.range_fields);
    expect([...SCREENER_BOARDS]).toEqual(contract.boards);
    expect(screenerFiltersSchema.shape.order.unwrap().options).toEqual(contract.orders);
  });

  it('has the same limits', () => {
    expect(MAX_TEXT_FILTER_LENGTH).toBe(contract.max_text_filter_length);
    expect(MAX_SEARCH_LENGTH).toBe(contract.max_search_length);
    expect(MAX_PAGE_SIZE).toBe(contract.max_page_size);
    const { sector, limit, offset } = screenerFiltersSchema.shape;
    expect(sector.safeParse('x'.repeat(contract.max_text_filter_length + 1)).success).toBe(false);
    expect(limit.safeParse(contract.max_page_size + 1).success).toBe(false);
    expect(offset.safeParse(contract.max_offset + 1).success).toBe(false);
    expect(offset.safeParse(contract.max_offset).success).toBe(true);
  });

  it('reads every field of a result row', () => {
    expect(Object.keys(screenerResultRowSchema.shape).sort()).toEqual([...contract.result_row_fields].sort());
  });

  it('posts only quote fields the service accepts, since it refuses unknown ones', () => {
    const row = toScreenerQuoteRow({
      symbol: 'TCS.NS',
      regularMarketPrice: 1,
      marketCap: 1,
      trailingPE: 1,
      priceToBook: 1,
      dividendYield: 1,
      longName: 'TCS',
    });
    expect(Object.keys(row ?? {}).sort()).toEqual([...contract.quote_row_fields].sort());
  });
});
