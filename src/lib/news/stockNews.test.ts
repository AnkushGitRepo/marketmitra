import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NewsItem, NewsPage } from '@/lib/dashboard/newsApi';

const getNews = vi.fn<(opts: unknown) => Promise<NewsPage>>();
vi.mock('@/lib/dashboard/newsApi', () => ({ getNews: (opts: unknown) => getNews(opts) }));

const { latestStockNews } = await import('./stockNews');

const items = Array.from({ length: 10 }, (_, i) => ({ url: `https://a.test/${i}` }) as NewsItem);

beforeEach(() => {
  getNews.mockReset();
  getNews.mockResolvedValue({ items, next_cursor: null });
});

describe('latestStockNews', () => {
  it('asks for the same page whatever the count, so readers share one cached read', async () => {
    const five = await latestStockNews('TCS', 5);
    const ten = await latestStockNews('TCS', 10);
    expect(getNews.mock.calls[0]).toEqual(getNews.mock.calls[1]);
    expect(five).toEqual(items.slice(0, 5));
    expect(ten).toEqual(items);
  });
});
