import { expect, test } from '@playwright/test';
import { coordinator, uiLogin } from './10-helpers';

test('login adia gráficos e editor; as estatísticas carregam ao navegar', async ({ page }) => {
  const scripts: string[] = [];
  const errors: string[] = [];
  page.on('request', (request) => { if (request.resourceType() === 'script') scripts.push(request.url()); });
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/login');
  await expect(page.getByRole('button', { name: 'Entrar', exact: true })).toBeVisible();
  expect(scripts.filter((url) => /\/(charts|RichText)-/.test(url))).toEqual([]);
  expect(await uiLogin(page, coordinator.email, coordinator.password)).toBe(200);
  await expect(page.getByRole('heading', { name: /^(Bom dia|Boa tarde|Boa noite), /, level: 1 })).toBeVisible();
  await page.getByRole('link', { name: 'Agenda', exact: true }).first().click();
  await page.getByRole('link', { name: 'Business Intelligence', exact: true }).click();
  await expect(page).toHaveURL(/\/app\/dashboards\/overview/);
  await expect(page.getByRole('link', { name: 'Visão geral', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('.recharts-responsive-container').first()).toBeVisible();
  expect(scripts.some((url) => /\/charts-/.test(url))).toBe(true);
  expect(errors).toEqual([]);
});
