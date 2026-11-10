import { expect, test } from '@playwright/test';
import { DEMO } from './helpers';

// SA-01/SA-02 — onboarding de instalação (executado uma única vez no ambiente recém-implantado).
test('instalação cria Super Admin e o primeiro escritório', async ({ page, request }) => {
  const status = await (await request.get('/api/v1/install/status')).json();
  test.skip(status.completed, 'Instalação já concluída neste ambiente');
  const token = process.env.INSTALL_TOKEN;
  test.skip(!token, 'Informe INSTALL_TOKEN');

  await page.goto('/app/workspace');
  await expect(page).toHaveURL(/\/install/);
  await page.locator('#token').fill('token-errado');
  await page.getByRole('button', { name: 'Continuar' }).click();
  await expect(page.getByText(/Token inválido/).first()).toBeVisible();
  await page.locator('#token').fill(token!);
  await page.getByRole('button', { name: 'Continuar' }).click();

  await expect(page.getByRole('heading', { name: 'Super Admin principal' })).toBeVisible();
  await page.locator('#a-name').fill('Super Admin Demo');
  await page.locator('#a-email').fill(DEMO.superAdmin.email);
  await page.locator('#a-pw').fill('curta');
  await page.locator('#a-pw2').fill('outra');
  await page.getByRole('button', { name: 'Continuar' }).click();
  await expect(page.getByText('A senha deve ter pelo menos 6 caracteres.')).toBeVisible();
  await page.locator('#a-pw').fill(DEMO.superAdmin.password);
  await page.locator('#a-pw2').fill(DEMO.superAdmin.password);
  await page.getByRole('button', { name: 'Continuar' }).click();

  await expect(page.getByRole('heading', { name: 'Primeiro escritório' })).toBeVisible();
  await page.locator('#t-name').fill('Silva & Associados');
  await page.locator('#t-doc').fill('11222333000181');
  await page.getByRole('button', { name: 'Continuar' }).click();

  await expect(page.getByRole('heading', { name: 'Vínculo' })).toBeVisible();
  await page.getByRole('button', { name: 'Continuar' }).click();

  await expect(page.getByRole('heading', { name: 'Configurações básicas' })).toBeVisible();
  await page.getByRole('button', { name: 'Continuar' }).click();

  await expect(page.getByRole('heading', { name: 'Revisão' })).toBeVisible();
  await page.getByRole('button', { name: 'Concluir instalação' }).click();
  await expect(page).toHaveURL(/\/superadmin/, { timeout: 30_000 });
  const after = await (await page.request.get('/api/v1/install/status')).json();
  expect(after.completed).toBe(true);
  // Rotas de instalação passam a responder 410
  const again = await page.request.post('/api/v1/install/verify-token', { data: { token }, headers: { 'X-CSRF-Token': (await page.context().cookies()).find((c) => c.name === 'orvya_csrf')?.value ?? '' } });
  expect(again.status()).toBe(410);
});
