import { expect, test } from '@playwright/test';
import { login } from './ui-helpers';

test.skip(process.env.ORVYA_DEV_E2E !== '1', 'Exige base fictícia isolada.');

test('reajuste: cancelar e Escape não enviam PATCH; escolhas positivas enviam a decisão', async ({ page }) => {
  await login(page, 'superadmin@orvya.demo');
  const plansResponse = await page.request.get('/api/v1/superadmin/plans');
  expect(plansResponse.ok()).toBeTruthy();
  const list = await plansResponse.json();
  const first = (list.data ?? list)[0];
  const detailResponse = await page.request.get(`/api/v1/superadmin/plans/${first.id}`);
  const original = { ...(await detailResponse.json()), subscribers: 2 };
  const writes: { applyPriceToExisting: boolean }[] = [];
  await page.route(`**/api/v1/superadmin/plans/${first.id}`, async (route) => {
    if (route.request().method() === 'PATCH') {
      const body = route.request().postDataJSON();
      writes.push(body);
      return route.fulfill({ json: { ...original, prices: body.prices } });
    }
    return route.fulfill({ json: original });
  });
  // O plano abre na gaveta de edição da página Planos (`?edit=`).
  await page.goto(`/superadmin/plans?edit=${first.id}`);
  const drawer = page.getByRole('dialog', { name: `Editar plano · ${original.name}` });
  const monthly = drawer.getByRole('textbox', { name: 'Preço mensal', exact: true });
  await monthly.fill('987654');
  await drawer.getByRole('button', { name: 'Salvar', exact: true }).click();
  const review = page.getByRole('dialog', { name: 'Revisar alteração de preço' });
  await expect(review).toBeVisible();
  await review.getByRole('button', { name: 'Cancelar', exact: true }).click();
  expect(writes).toHaveLength(0);
  await drawer.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(review).toBeVisible();
  // Escape fecha só a revisão: a gaveta do plano continua aberta.
  await page.keyboard.press('Escape');
  await expect(review).not.toBeVisible();
  await expect(drawer).toBeVisible();
  expect(writes).toHaveLength(0);
  await drawer.getByRole('button', { name: 'Salvar', exact: true }).click();
  await review.getByRole('button', { name: 'Somente novas contratações' }).click();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0].applyPriceToExisting).toBe(false);
  await monthly.fill('876543');
  await drawer.getByRole('button', { name: 'Salvar', exact: true }).click();
  await review.getByRole('button', { name: 'Aplicar na renovação' }).click();
  await expect.poll(() => writes.length).toBe(2);
  expect(writes[1].applyPriceToExisting).toBe(true);
});

test('mobile: cabeçalho mostra emblema, menu, pesquisa e perfil', async ({ page }) => {
  await login(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/app/workspace');
  const header = page.getByRole('banner');
  await expect(header.getByRole('button')).toHaveCount(3);
  await expect(header.locator('[data-slot="logo-link"] svg')).toHaveAttribute('width', '28');
  await expect(header.locator('[data-profile-button]')).toBeVisible();
  await header.getByRole('button', { name: 'Abrir menu' }).click();
  await page.getByRole('button', { name: 'Fechar menu' }).click();
  await header.getByRole('button', { name: 'Pesquisar no escritório' }).click();
  await expect(page.getByRole('dialog', { name: 'Pesquisar no escritório' })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('pesquisa-mobile.png'), fullPage: true });
});

test('sessão: falha de rede inicial oferece recuperação sem redirecionar ao login', async ({ page }) => {
  await login(page);
  await page.route('**/api/v1/auth/me', (route) => route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE', message: 'Indisponível' } } }));
  await page.goto('/app/workspace');
  await expect(page.getByRole('button', { name: 'Tentar novamente', exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(page).toHaveURL(/\/app\/workspace/);
  await page.unroute('**/api/v1/auth/me');
  await page.getByRole('button', { name: 'Tentar novamente', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Adicionar', exact: true })).toBeVisible();
});
