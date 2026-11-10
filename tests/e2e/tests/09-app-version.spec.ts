import { expect, test } from '@playwright/test';
import { seedCsrfCookie } from './helpers';

for (const outcome of ['SUCCEEDED', 'FAILED'] as const) {
  test(`versão do app acompanha a atualização dos containers: ${outcome}`, async ({ page, context, baseURL }, info) => {
    await seedCsrfCookie(context, baseURL);
    let version = '1.0.2';
    let release: { id: string; version: string; status: string; error?: string } | undefined;
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/api/v1/**', async route => {
      const path = new URL(route.request().url()).pathname.replace('/api/v1', '');
      if (path === '/superadmin/settings/app.version' && route.request().method() === 'PUT') {
        expect(route.request().postDataJSON()).toEqual({ value: { version: '1.0.3' } });
        release = { id: 'release', version: '1.0.3', status: 'RUNNING' };
        return route.fulfill({ json: { value: { version }, release } });
      }
      const json = path === '/auth/me' ? {
        sessionKind: 'APP', user: { id: 'admin', name: 'Admin', email: 'admin@example.test', hasPhoto: false, platformRole: 'SUPER_ADMIN', isPrimarySuperAdmin: true, platformAreas: ['PLATFORM', 'OPERATIONS'] },
        tenant: null, membership: null, memberships: [], impersonation: null, plan: null, features: {}, preferences: null, appVersion: version,
      } : path === '/superadmin/settings' ? { 'app.version': { value: { version }, release } }
        : [];
      return route.fulfill({ json });
    });
    await page.goto('/superadmin/settings?tab=maintenance');
    const input = page.getByRole('textbox', { name: 'Versão do app', exact: true });
    await expect(input).toHaveValue('1.0.2');
    await input.fill('1.0.3');
    await page.getByRole('button', { name: 'Salvar', exact: true }).click();
    await page.getByRole('button', { name: 'Aplicar versão', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Aplicando versão 1.0.3' })).toBeVisible();
    await expect(input).toBeDisabled();
    // A operação permanece visível quando a página reconecta após a recriação da API.
    await page.reload();
    await expect(input).toHaveValue('1.0.3');
    await expect(input).toBeDisabled();
    release!.status = outcome;
    if (outcome === 'SUCCEEDED') version = '1.0.3';
    else release!.error = 'A versão anterior foi restaurada.';
    await expect(page.getByRole('status').filter({ hasText: outcome === 'SUCCEEDED' ? 'Versão 1.0.3 aplicada ao app e aos containers.' : 'A versão anterior foi restaurada.' })).toBeVisible();
    await expect(input).toBeEnabled();
    const save = page.getByRole('button', { name: 'Salvar', exact: true });
    if (outcome === 'SUCCEEDED') await expect(save).toBeDisabled();
    else await expect(save).toBeEnabled();
    await page.screenshot({ path: info.outputPath(`version-${outcome}.png`), fullPage: true });
    expect(errors).toEqual([]);
  });
}
