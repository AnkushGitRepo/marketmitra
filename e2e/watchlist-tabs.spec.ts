// The watchlist tablist holds tabs only (#1192). No live market data is needed.

import { expect, test } from '@playwright/test';

test('New Watchlist is not part of the tablist', async ({ page, request }) => {
  const created = await request.post('/api/watchlists', { data: { name: 'Tabs check' } });
  expect(created.status(), await created.text()).toBeLessThan(300);

  await page.goto('/markets');
  const tablist = page.getByRole('tablist', { name: 'Your watchlists' });
  await expect(tablist.getByRole('tab', { name: /Tabs check/ })).toBeVisible();
  await expect(tablist.getByRole('button')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '+ New Watchlist' })).toBeVisible();
});
