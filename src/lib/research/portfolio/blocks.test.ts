import { describe, expect, it } from 'vitest';
import { blocksToMarkdown } from '../blocksMarkdown';
import { factorBlocks, healthBlocks, losersBlocks, qualityBlocks, riskBlocks, scenarioBlocks } from './blocks';
import { toPositions } from './analysis';
import { book, fundamentals } from './fixtures';
import { holdingsFacts } from './tasks';

const kpi = (blocks: ReturnType<typeof healthBlocks>) => blocks.find((b) => b.type === 'kpi_grid') as Extract<(typeof blocks)[number], { type: 'kpi_grid' }>;

describe('portfolio blocks', () => {
  it('shows the health strip and a chart of winners and losers', () => {
    const blocks = healthBlocks(book());
    const items = kpi(blocks).items;
    expect(items.map((i) => i.label)).toEqual(['Health score', 'Gain concentration', 'Critical drawdowns', 'Weighted ROCE · P/E']);
    expect(items[2].value).toBe('3');
    const chart = blocks.find((b) => b.type === 'bar_chart') as Extract<(typeof blocks)[number], { type: 'bar_chart' }>;
    expect(chart.categories[0]).toBe('LAURUSLABS');
    expect(chart.categories.at(-1)).toBe('BANDHANBNK'); // the biggest loss in rupees
  });

  it('tags every holding below cost, worst first, and only those', () => {
    const blocks = losersBlocks(book());
    const cards = (blocks[0] as Extract<(typeof blocks)[number], { type: 'card_grid' }>).cards;
    expect(cards.map((c) => c.tag)).toEqual(['CRITICAL', 'CRITICAL', 'CRITICAL', 'NORMAL']);
    expect(cards[0].heading).toMatch(/^LATENTVIEW: −64/); // a true minus: no doubled dash
    expect(cards.every((c) => !/--| - -/.test(c.heading))).toBe(true);
    expect(cards.some((c) => c.heading.startsWith('PNB'))).toBe(false);
  });

  it('adds the biggest winners with what they trade at', () => {
    const blocks = losersBlocks(book());
    const table = blocks.find((b) => b.type === 'data_table' && b.title === 'Winners carrying the book') as Extract<(typeof blocks)[number], { type: 'data_table' }>;
    expect(table.rows.map((r) => r.name)).toEqual(['LAURUSLABS Ltd', 'PNB Ltd']);
    expect(table.rows[0].pe).toBe(18);
  });

  it('groups the book by economic driver', () => {
    const chart = factorBlocks(book())[0] as Extract<ReturnType<typeof factorBlocks>[number], { type: 'bar_chart' }>;
    expect(chart.categories[0]).toBe('Rate and credit cycle');
  });

  it('weights quality and counts loss-makers', () => {
    const items = kpi(qualityBlocks(book())).items;
    expect(items.find((i) => i.label === 'Profitable · loss-making')?.value).toBe('5 · 1');
  });

  it('keeps a negative net worth out of the weighted debt to equity, and names it', () => {
    const hold = (symbol: string, debt: number) => ({
      symbol, name: symbol, sector: 'Telecom', quantity: 1, avgPrice: 100, ltp: 100, volatilityPct: null,
      fundamentals: fundamentals(symbol, { debt_to_equity: debt }),
    });
    const debt = kpi(qualityBlocks(toPositions([hold('SOUND', 1.2), hold('ALSO', 0.8), hold('SUNK', -4.6)]))).items.find((i) => i.label === 'Weighted debt / equity');
    expect(debt?.value).toBe('1.0');
    expect(debt?.note).toContain('negative net worth left out: SUNK');
    expect(kpi(qualityBlocks(book())).items.find((i) => i.label === 'Weighted debt / equity')?.note).not.toContain('negative');
  });

  it('treats a negative P/B as negative net worth when zero borrowings left debt at 0', () => {
    const hold = (symbol: string, debt: number, pb: number) => ({
      symbol, name: symbol, sector: 'Telecom', quantity: 1, avgPrice: 100, ltp: 100, volatilityPct: null,
      fundamentals: fundamentals(symbol, { debt_to_equity: debt, pb }),
    });
    const debt = kpi(qualityBlocks(toPositions([hold('SOUND', 1, 3), hold('SUNK', 0, -2)]))).items.find((i) => i.label === 'Weighted debt / equity');
    expect(debt?.value).toBe('1.0');
    expect(debt?.note).toContain('negative net worth left out: SUNK');
  });

  it('draws the scenario range from volatility, with base equal to today', () => {
    const md = blocksToMarkdown(scenarioBlocks(book()));
    expect(md).toMatch(/Bear/);
    expect(md).toMatch(/not a forecast/);
    const items = kpi(scenarioBlocks(book())).items;
    expect(items[1].note).toBe('Today’s value');
  });

  it('puts the worst weakness first in the register', () => {
    const cards = (riskBlocks(book())[0] as Extract<ReturnType<typeof riskBlocks>[number], { type: 'card_grid' }>).cards;
    expect(cards[0].tag).toBe('CRITICAL');
  });

  it('builds nothing for an empty book', () => {
    expect(healthBlocks([])).toEqual([]);
    expect(factorBlocks([])).toEqual([]);
    expect(qualityBlocks([])).toEqual([]);
  });
});

describe('portfolio report with negative net worth', () => {
  const hold = (symbol: string, over: Parameters<typeof fundamentals>[1]) => ({
    symbol, name: symbol, sector: 'Telecom', quantity: 1, avgPrice: 100, ltp: 50, volatilityPct: null, fundamentals: fundamentals(symbol, over),
  });
  const positions = toPositions([hold('SOUND', { debt_to_equity: 1.2 }), hold('NEG', { debt_to_equity: -4.6 }), hold('ZERO', { debt_to_equity: 0, pb: -2 }), hold('NONE', { debt_to_equity: null, pb: null, book_value: -0.44 })]);
  const tableOf = (blocks: ReturnType<typeof qualityBlocks>, title: string) => blocks.find((b) => b.type === 'data_table' && b.title.startsWith(title)) as Extract<(typeof blocks)[number], { type: 'data_table' }>;

  it('blanks debt to equity in both tables and says why', () => {
    for (const table of [tableOf(qualityBlocks(positions), 'Each holding'), tableOf(losersBlocks(positions), 'Holdings below cost')]) {
      expect(table.rows.map((r) => r.debt)).toEqual([1.2, null, null, null]);
      expect(table.note).toContain('Debt / equity is blank for NEG, ZERO, NONE: net worth is negative.');
    }
  });
  it('tells the model what it means instead of giving the figure', () => {
    const lines = holdingsFacts(positions, 0)[0].body.split('\n');
    expect(lines[0]).toContain('debt/equity 1.2,');
    for (const line of lines.slice(1)) expect(line).toContain('debt/equity not meaningful (net worth is negative)');
  });
});
