// The Screener against the stub data service (#685): the default screen, a filter change and an impossible range.

import { expect, test } from '@playwright/test';

test('a filter narrows the results and is kept in the URL', async ({ page }) => {
  await page.goto('/screener');
  const results = page.getByRole('region', { name: 'Screener results' });
  // The default screen asks for ROE of at least 15, which leaves the third company out.
  await expect(results.getByRole('link', { name: 'ALPHA' })).toBeVisible();
  await expect(results.getByRole('link', { name: 'GAMMA' })).toHaveCount(0);

  await page.getByRole('button', { name: /^More filters/ }).click();
  await page.getByRole('spinbutton', { name: 'ROE minimum' }).fill('25');
  await expect(results.getByRole('link', { name: 'BETA' })).toHaveCount(0);
  await expect(results.getByRole('link', { name: 'ALPHA' })).toBeVisible();
  await expect(page).toHaveURL(/roe_min=25/);
});

test('the table still matches the URL after a visit to the SIP tab', async ({ page }) => {
  await page.goto('/screener');
  const results = page.getByRole('region', { name: 'Screener results' });
  await expect(results.getByRole('link', { name: 'BETA' })).toBeVisible();
  await page.getByRole('button', { name: /^More filters/ }).click();
  await page.getByRole('spinbutton', { name: 'ROE minimum' }).fill('25');
  await expect(results.getByRole('link', { name: 'BETA' })).toHaveCount(0);

  await page.getByRole('tab', { name: 'SIP Returns' }).click();
  await expect(page).toHaveURL(/tab=sip/);
  await page.getByRole('tab', { name: 'Fundamentals' }).click();

  await expect(page).toHaveURL(/roe_min=25/);
  await expect(results.getByRole('link', { name: 'ALPHA' })).toBeVisible();
  await expect(results.getByRole('link', { name: 'BETA' })).toHaveCount(0);
});

test('a screen that finishes loading behind the SIP tab keeps that tab in the URL', async ({ page }) => {
  await page.goto('/screener');
  await page.getByRole('button', { name: /^More filters/ }).click();
  await page.getByRole('spinbutton', { name: 'ROE minimum' }).fill('25');
  // Switched before the typing pause ends, so the screen runs while the other tab is showing.
  await page.getByRole('tab', { name: 'SIP Returns' }).click();

  await expect(page).toHaveURL(/roe_min=25/);
  await expect(page).toHaveURL(/tab=sip/);
});

test('the API refuses a minimum above the maximum', async ({ request }) => {
  const response = await request.get('/api/screener?roe_min=20&roe_max=10');
  expect(response.status()).toBe(400);
  expect(await response.json()).toMatchObject({ message: 'roe_min cannot be more than roe_max' });
});
