// The execution and review layer (#411 to #414). Nothing here depends on live market data.

import { expect, test } from '@playwright/test';

test.describe.configure({ mode: 'serial' });

test('a cash entry can be added, survives a reload and can be removed', async ({ page }) => {
  await page.goto('/portfolio/cash');
  await page.getByLabel('Cash name').fill('E2E savings');
  await page.getByLabel('Cash amount').fill('50000');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByText('E2E savings')).toBeVisible();
  await page.reload();
  await expect(page.getByText('E2E savings')).toBeVisible();
  const show = page.getByRole('checkbox', { name: 'Show in allocation' });
  await expect(show).toBeChecked();
  await show.uncheck();
  await expect(show).not.toBeChecked();
  await page.getByRole('button', { name: /remove|delete/i }).first().click();
  await page.getByRole('button', { name: 'Remove entry' }).click();
  // The closing confirm dialog names the entry too, so count only what is on screen.
  await expect(page.getByText('E2E savings').filter({ visible: true })).toHaveCount(0);
});

test('adding a holding writes a journal snapshot', async ({ request }) => {
  const added = await request.post('/api/holdings', { data: { symbol: 'TCS', quantity: 5, avgPrice: 3000, reason: 'E2E entry' } });
  expect(added.status()).toBe(201);
  // The snapshot is written after the response, once the default alerts exist.
  const entries = async () => (await (await request.get('/api/journal?symbol=TCS')).json()).data as unknown[];
  await expect.poll(async () => (await entries()).length).toBe(1);
  expect(JSON.stringify(await entries())).toContain('E2E entry');
});

test('the what-if tool puts money into a mutual fund', async ({ page }) => {
  await page.goto('/portfolio/cash');
  await page.getByRole('button', { name: '+ Put money in a fund' }).click();
  await page.getByLabel('Fund name').fill('E2E Flexi Cap Fund');
  await page.getByLabel('Amount in rupees').fill('10000');
  await expect(page.getByRole('rowheader', { name: 'Mutual funds' })).toBeVisible();
});

test('the tax page loads for a portfolio with a holding', async ({ page }) => {
  await page.goto('/portfolio/tax');
  await expect(page.getByRole('heading', { name: 'Tax & Harvesting' })).toBeVisible();
  await expect(page.getByText('TCS').first()).toBeVisible();
});
