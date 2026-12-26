// The Skill Vault behaves as a modal panel for keyboard users (#754).

import { expect, test } from '@playwright/test';

test('focus stays in the Skill Vault and returns to the button that opened it', async ({ page }) => {
  await page.goto('/mitra');
  const opener = page.getByRole('button', { name: /skill vault/i }).first();
  await opener.click();
  const vault = page.getByRole('dialog', { name: 'Skill Vault' });
  await expect(vault).toBeVisible();

  // Past the last control the browser may park focus on the body (its own chrome); it must never reach the page behind.
  const inside = () => vault.evaluate((node) => node.contains(document.activeElement) || document.activeElement === document.body);
  await expect.poll(() => vault.evaluate((node) => node.contains(document.activeElement))).toBe(true);
  for (let i = 0; i < 80; i += 1) {
    await page.keyboard.press('Tab');
    expect(await inside()).toBe(true);
  }

  await page.keyboard.press('Escape');
  await expect(vault).toBeHidden();
  await expect(opener).toBeFocused();
});

test('using a skill closes the vault and puts the command in the message box', async ({ page }) => {
  await page.goto('/mitra');
  await page.getByRole('button', { name: /skill vault/i }).first().click();
  const vault = page.getByRole('dialog', { name: 'Skill Vault' });
  await vault.getByRole('button', { name: 'Use', exact: true }).first().click();
  await expect(vault).toBeHidden();
  await expect(page.getByRole('combobox', { name: /ask|message/i }).first()).toHaveValue(/^\//);
  await expect(page.getByRole('combobox', { name: /ask|message/i }).first()).toBeFocused();
});
