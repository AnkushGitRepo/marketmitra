// The mutual fund pages against the stub data service (#691): the list and its lenses, a fund's page with its chart and
// SIP simulator, and the side-by-side comparison.

import { expect, test } from '@playwright/test';

const ALPHA = 'Alpha Test Flexi Cap Fund';
const BETA = 'Beta Test Flexi Cap Fund';

test('a lens stays highlighted when its link is opened again', async ({ page }) => {
  await page.goto('/funds');
  const lens = page.getByRole('button', { name: 'Tax saver (ELSS)' });
  await lens.click();
  await expect(lens).toHaveAttribute('aria-pressed', 'true');
  await expect(page).toHaveURL(/sub_category=/);

  await page.reload();
  await expect(lens).toHaveAttribute('aria-pressed', 'true');
});

test('a fund opens from the list and simulates a SIP', async ({ page }) => {
  await page.goto('/funds');
  await page.getByRole('region', { name: 'Mutual funds table' }).getByRole('link', { name: ALPHA }).click();
  await expect(page.getByRole('heading', { level: 1, name: ALPHA })).toBeVisible();

  await page.getByRole('button', { name: 'SIP simulator' }).click();
  await expect(page.getByRole('region', { name: 'SIP simulator' }).getByText('Value today')).toBeVisible();
});

test('two funds compare side by side, and a fourth code is mentioned', async ({ page }) => {
  await page.goto('/funds/compare?codes=119551,120503');
  const table = page.getByRole('region', { name: 'Mutual fund comparison table' });
  await expect(table.getByRole('link', { name: ALPHA })).toBeVisible();
  await expect(table.getByRole('link', { name: BETA })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Growth of ₹10,000' }).getByRole('img')).toBeVisible();

  await page.goto('/funds/compare?codes=1,2,3,4');
  await expect(page.getByText('Only the first 3 funds in this link are compared.')).toBeVisible();
});
