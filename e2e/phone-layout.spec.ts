// Phone layout faults found at 390px (#785).

import { expect, test, type Locator } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

/** Whether the element is what a tap at its centre would hit. */
const tappable = (el: Locator) =>
  el.evaluate((node) => {
    const r = node.getBoundingClientRect();
    return node.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  });

test('the screener Filters button sits above the bottom navigation', async ({ page }) => {
  await page.goto('/screener');
  const filters = page.getByRole('button', { name: /^Filters/ });
  await expect(filters).toBeVisible();
  await expect.poll(() => tappable(filters)).toBe(true);
});

test('the selected screener pill has its text in the middle', async ({ page }) => {
  await page.goto('/screener');
  const pill = page.getByRole('radio', { name: /All stocks/ });
  await expect(pill).toBeVisible();
  const offset = await pill.evaluate((node) => {
    const box = node.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(node);
    const text = range.getBoundingClientRect();
    return Math.abs(text.top - box.top - (box.bottom - text.bottom));
  });
  expect(offset).toBeLessThanOrEqual(3);
});

test('the AI key link does not stretch its sentence on News', async ({ page }) => {
  await page.goto('/news');
  const link = page.getByRole('button', { name: 'Add a free AI key' });
  await expect(link).toBeVisible();
  expect((await link.boundingBox())!.height).toBeLessThan(30);
});
