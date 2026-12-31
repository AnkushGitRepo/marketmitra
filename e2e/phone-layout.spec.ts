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

test('the Manage link does not stretch its sentence on Alerts', async ({ page }) => {
  await page.goto('/alerts');
  const link = page.getByRole('button', { name: 'Manage', exact: true });
  await expect(link).toBeVisible();
  expect((await link.boundingBox())!.height).toBeLessThan(30);
});

// 44px for a finger (design kit §8.1), counting a `data-touch` halo that widens the hit area without changing the look (#787).
for (const path of ['/news', '/alerts', '/screener', '/mitra', '/settings']) {
  test(`every control on ${path} has a 44px touch target`, async ({ page }) => {
    await page.goto(path);
    await page.waitForLoadState('networkidle');
    const tooSmall = await page.evaluate(() =>
      [...document.querySelectorAll('button, [role=tab], select')].flatMap((el) => {
        const { width, height } = el.getBoundingClientRect();
        const halo = getComputedStyle(el, '::before');
        const hit = Math.max(height, halo.content === 'none' ? 0 : parseFloat(halo.height));
        return width && height && hit < 43.5 ? [`${el.getAttribute('aria-label') ?? el.textContent?.trim()} (${Math.round(hit)}px)`] : [];
      })
    );
    expect(tooSmall).toEqual([]);
  });
}

// No horizontal overflow at phone width so browsers do not zoom out or pan into blank space (#1071).
for (const path of ['/portfolio', '/portfolio/tax', '/alerts', '/news', '/screener', '/markets', '/settings']) {
  test(`${path} fits within a 390px phone screen without horizontal overflow`, async ({ page }) => {
    await page.goto(path);
    await page.waitForLoadState('networkidle');
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth);
  });
}
