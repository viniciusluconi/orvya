import { expect, test } from '@playwright/test';
import { login } from './ui-helpers';

test.skip(process.env.ORVYA_DEV_E2E !== '1', 'Validação explícita da interface com respostas controladas.');

test('cadastro e convite não pedem gênero', async ({ page }) => {
  await page.route('**/api/v1/public/settings', (route) => route.fulfill({ json: { signupEnabled: true, googleLoginEnabled: true } }));
  await page.route('**/api/v1/auth/invite/test-token', (route) => route.fulfill({ json: {
    email: 'convite@example.test', name: 'Pessoa de teste', tenantName: 'Escritório de teste', hasPassword: false, requiresGoogle: false,
  } }));
  await page.goto('/signup');
  await expect(page.getByRole('checkbox', { name: 'Feminino', exact: true })).toHaveCount(0);
  await page.goto('/invite/test-token');
  const google = page.getByRole('link', { name: 'Continuar com o Google', exact: true });
  await expect(google).toHaveAttribute('href', /invite=test-token/);
  await expect(google).not.toHaveAttribute('href', /gender=/);
  await expect(page.getByRole('checkbox', { name: 'Masculino', exact: true })).toHaveCount(0);
});

for (const width of [1366, 390]) {
  test(`ilustração do lugar cabe no estado vazio em ${width}px`, async ({ page }, info) => {
    await login(page);
    await page.route('**/api/v1/alerts?*', (route) => route.fulfill({ json: { items: [], nextCursor: null, total: 0 } }));
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/app/alerts');
    const art = page.locator('[data-slot="empty"] svg.ill-art');
    await expect(art).toHaveAttribute('data-illustration', 'notifications');
    expect((await art.boundingBox())!.width).toBeGreaterThan(100);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath(`empty-${width}.png`) });
  });
}
