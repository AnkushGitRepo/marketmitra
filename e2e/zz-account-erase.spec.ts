// "Erase all data" needs the typed word and then a final review screen, and ends on a page that says so (#783).
// It erases the throwaway database, so the file name keeps it last.

import { expect, test } from '@playwright/test';

test.describe.configure({ mode: 'serial' });
// A phone-sized screen: the two dialogs and the closing page must work there.
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

test('nothing is erased until the review screen is confirmed', async ({ page, request }) => {
  const added = await request.post('/api/cash', { data: { label: 'Keep me', amount: 1000 } });
  expect(added.ok()).toBeTruthy();
  const sent: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/api/settings/account')) sent.push(r.url());
  });

  await page.goto('/settings?tab=data');
  await page.getByRole('button', { name: 'Erase all data' }).click();
  await page.getByLabel('Type DELETE to confirm').fill('DELETE');
  await page.getByRole('button', { name: 'Continue' }).click();

  const review = page.getByRole('dialog', { name: 'Are you sure?' });
  await expect(review).toBeVisible();
  await expect(review.getByRole('listitem').first()).toBeVisible();
  await review.getByRole('button', { name: 'Cancel' }).click();
  await expect(review).toBeHidden();
  expect(sent).toHaveLength(0);
  expect(await (await request.get('/api/cash')).text()).toContain('Keep me');
});

test('a double tap on Continue does not also confirm the review screen', async ({ page, request }) => {
  const sent: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/api/settings/account')) sent.push(r.url());
  });

  // A desktop width, where the two dialogs put their confirm buttons in the same place.
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/settings?tab=data');
  await page.getByRole('button', { name: 'Erase all data' }).click();
  await page.getByLabel('Type DELETE to confirm').fill('DELETE');
  const box = await page.getByRole('button', { name: 'Continue' }).boundingBox();
  expect(box).not.toBeNull();
  // Two clicks at the same spot, as a double click does.
  await page.mouse.dblclick(box!.x + box!.width * 0.75, box!.y + box!.height / 2);

  await expect(page.getByRole('dialog', { name: 'Are you sure?' })).toBeVisible();
  await page.waitForTimeout(1000);
  expect(sent).toHaveLength(0);
  expect(await (await request.get('/api/cash')).text()).toContain('Keep me');
});

test('confirming the review screen erases once and says it is done', async ({ page, request }) => {
  const sent: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/api/settings/account')) sent.push(r.url());
  });

  await page.goto('/settings?tab=data');
  await page.getByRole('button', { name: 'Erase all data' }).click();
  await page.getByLabel('Type DELETE to confirm').fill('DELETE');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('dialog', { name: 'Are you sure?' }).getByRole('button', { name: 'Erase all data' }).click();

  await expect(page).toHaveURL(/\/account-deleted$/);
  await expect(page.getByRole('heading', { name: 'Your data has been erased' })).toBeVisible();
  expect(sent).toHaveLength(1);
  expect(await (await request.get('/api/cash')).text()).not.toContain('Keep me');
});
