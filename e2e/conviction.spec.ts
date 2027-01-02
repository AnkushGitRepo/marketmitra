// The conviction board (#411): add a stock with a target, see it, and get its alert. No live market data is needed.

import { expect, test } from '@playwright/test';

test('a target price creates one alert and shows on the board', async ({ page, request }) => {
  const entry = { symbol: 'INFY', kind: 'stock', tag: 'high', targetPrice: 1200 };
  for (let i = 0; i < 2; i++) {
    const saved = await request.put('/api/conviction', { data: entry });
    expect(saved.status(), await saved.text()).toBe(200);
  }

  const alerts = (await (await request.get('/api/alerts')).json()).data as Array<{ symbol?: string }>;
  expect(alerts.filter((a) => a.symbol === 'INFY')).toHaveLength(1);

  await page.goto('/markets');
  await expect(page.getByRole('link', { name: /INFY/ }).first()).toBeVisible();

  // Removing asks first, and Cancel keeps the entry (#1191).
  await page.getByRole('button', { name: 'Remove INFY' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('button', { name: 'Remove INFY' })).toBeVisible();
});
