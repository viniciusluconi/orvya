import { expect, test } from '@playwright/test';
import { login } from './ui-helpers';

test.skip(process.env.ORVYA_DEV_E2E !== '1', 'Validação explícita da interface com respostas controladas.');

test('cadastro exige uma única escolha de gênero antes de enviar', async ({ page }) => {
  let submitted: Record<string, unknown> | undefined;
  await page.route('**/api/v1/auth/signup', (route) => {
    submitted = route.request().postDataJSON();
    return route.fulfill({ status: 422, json: { error: { code: 'VALIDATION_ERROR', message: 'Resposta controlada do teste.' } } });
  });
  await page.goto('/signup');
  await page.locator('#officeName').fill('Escritório de teste');
  await page.locator('#name').fill('Pessoa de teste');
  await page.locator('#email').fill('cadastro@example.test');
  await page.locator('#password').fill('Senha-Cadastro-Segura-2026!');
  await page.getByRole('button', { name: 'Continuar', exact: true }).click();
  await expect(page.getByText('Selecione masculino ou feminino.', { exact: true })).toBeVisible();
  expect(submitted).toBeUndefined();
  await page.getByRole('checkbox', { name: 'Masculino', exact: true }).check();
  await page.getByRole('checkbox', { name: 'Feminino', exact: true }).check();
  await expect(page.getByRole('checkbox', { name: 'Masculino', exact: true })).not.toBeChecked();
  await page.getByRole('button', { name: 'Continuar', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Pesquisa no Google', exact: true }).check();
  await page.getByRole('button', { name: 'Enviar código de confirmação', exact: true }).click();
  await expect.poll(() => submitted?.gender).toBe('FEMALE');
});

test('convite com Google leva a escolha de gênero para o fluxo de autenticação', async ({ page }) => {
  await page.route('**/api/v1/public/settings', (route) => route.fulfill({ json: { signupEnabled: true, googleLoginEnabled: true } }));
  await page.route('**/api/v1/auth/invite/test-token', (route) => route.fulfill({ json: {
    email: 'convite@example.test', name: 'Pessoa de teste', gender: null, tenantName: 'Escritório de teste', hasPassword: false, requiresGoogle: false,
  } }));
  await page.goto('/invite/test-token');
  await expect(page.getByText('Aceitar com Google', { exact: true })).toHaveAttribute('aria-disabled', 'true');
  await page.getByRole('checkbox', { name: 'Masculino', exact: true }).check();
  const google = page.getByRole('link', { name: 'Aceitar com Google', exact: true });
  await expect(google).toHaveAttribute('href', /gender=MALE/);
  await expect(google).toHaveAttribute('href', /invite=test-token/);
});

for (const width of [1366, 390]) for (const gender of ['MALE', 'FEMALE']) {
  test(`ilustrações de ${gender} cabem no estado vazio em ${width}px`, async ({ page }, info) => {
    await login(page);
    const me = await (await page.request.get('/api/v1/auth/me')).json();
    await page.route('**/api/v1/auth/me', (route) => route.fulfill({ json: { ...me, user: { ...me.user, gender } } }));
    await page.route('**/api/v1/alerts?*', (route) => route.fulfill({ json: { items: [], nextCursor: null, total: 0 } }));
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/app/alerts');
    const image = page.locator('[data-slot="empty"] img');
    await expect(image).toHaveAttribute('src', new RegExp(`/illustrations/${gender === 'MALE' ? 'male' : 'female'}/`));
    await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBeGreaterThan(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath(`empty-${gender}-${width}.png`) });
  });
}
