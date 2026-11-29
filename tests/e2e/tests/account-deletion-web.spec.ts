import { expect, test } from '@playwright/test';
import { DEMO, login, logout } from './helpers';

test('exclusão pública encaminha ao login e a conta autenticada segue a prévia do servidor', async ({ page }) => {
  await page.goto('/excluir-conta');
  await expect(page.getByRole('heading', { name: 'Excluir minha conta do Orvya' })).toBeVisible();
  await page.getByRole('link', { name: 'Acessar minha conta e solicitar exclusão' }).click();
  await expect(page.getByLabel('Senha', { exact: true })).toBeVisible();
  await login(page, DEMO.coordinator);
  try {
    const response = page.waitForResponse(r => r.url().endsWith('/me/account-deletion'));
    await page.goto('/app/conta/exclusao');
    const preview = await response;
    expect(preview.status()).toBe(200);
    const { mode, reasons } = await preview.json();
    await expect(page.getByRole('heading', { name: 'Excluir minha conta', exact: true })).toBeVisible();
    if (mode === 'BLOCKED') {
      for (const reason of reasons) await expect(page.getByText(reason.message, { exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Excluir conta', exact: true })).toHaveCount(0);
    } else {
      expect(['REQUEST', 'IMMEDIATE']).toContain(mode);
      await expect(page.getByRole('button', { name: mode === 'REQUEST' ? 'Solicitar exclusão' : 'Excluir conta', exact: true })).toBeDisabled();
    }
  } finally {
    await logout(page);
  }
});
