import { getNews, type NewsItem } from '@/lib/dashboard/newsApi';

/** One page size for every reader of a stock's headlines: the data cache is keyed by URL, so different limits never share. */
const STOCK_NEWS_PAGE = 10;

/** The stock's newest headlines, at most `count` (up to 10). Empty when the news cannot be read. */
export async function latestStockNews(symbol: string, count: number): Promise<NewsItem[]> {
  const { items } = await getNews({ symbols: [symbol], limit: STOCK_NEWS_PAGE });
  return items.slice(0, count);
}
