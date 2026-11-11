import { request as pwRequest } from '@playwright/test';
import { BASE } from '../target';
import { test, expect, api, cnpj, sessionFile, U, uid } from './20-helpers';

/** Gera um número CNJ válido (dígito verificador módulo 97). */
function cnj(court = '8.26.0100') {
  const n = String(Math.floor(Math.random() * 9_000_000) + 1_000_000);
  const year = '2026';
  const [j, tr, o] = court.split('.');
  const base = BigInt(`${n}${year}${j}${tr}${o}00`);
  const dd = String(98n - (base % 97n)).padStart(2, '0');
  return `${n}-${dd}.${year}.${j}.${tr}.${o}`;
}

// F-15 Busca automática (provider mock).
test.describe('F-15 Busca automática de processos', () => {
  test.describe.configure({ timeout: 180_000 });
  test.use({ storageState: async ({}, use) => use(await sessionFile(U.coord)) });

  test('CNJ válido inicia uma busca sem consumir vagas de monitoramento', async ({ page }) => {
    const a = api(page);
    const before = await a.get('/lawsuit-monitors/quota');
    await page.goto('/app/lawsuit-search/new');
    await page.getByRole('tab', { name: 'Pelo número CNJ' }).click();
    const panel = page.locator('aside').filter({ hasText: /Você possui .* vagas de monitoramento/ });
    await expect(panel).toContainText(`Você possui ${before.available.toLocaleString('pt-BR')} vagas de monitoramento`);

    // dígito verificador inválido é rejeitado no cliente (sem consumir vaga)
    const ta = page.locator('#cnj-list');
    await ta.fill('1234567-00.2026.8.26.0100');
    await page.getByRole('button', { name: 'Buscar processos' }).click();
    await expect(page.getByText(/Número CNJ inválido/)).toBeVisible();

    const num = cnj();
    await ta.fill(num);
    await expect(panel).toContainText('Pesquisar não consome vagas.');
    const resp = page.waitForResponse((r) => r.url().endsWith('/api/v1/lawsuit-monitors') && r.request().method() === 'POST');
    await page.getByRole('button', { name: 'Buscar processos' }).click();
    const r = await resp;
    expect(r.status()).toBe(202);
    const body = await r.json();
    expect(body.creditsUsed).toBe(0);
    await expect(page.getByText(/1 busca\(s\) iniciada\(s\)/)).toBeVisible();
    const after = await a.get('/lawsuit-monitors/quota');
    expect(after.active).toBe(before.active);
    const list = await a.get('/lawsuit-monitors?limit=50');
    const search = list.items.find((m: { id: string; cnjNumber: string }) => m.cnjNumber === num.replace(/\D/g, ''));
    expect(search).toBeTruthy();
    try {
      await page.goto('/app/lawsuit-search/new');
      await expect(page.locator('aside').filter({ hasText: /vagas de monitoramento/ })).toContainText(`Você possui ${after.available.toLocaleString('pt-BR')} vagas de monitoramento`);
    } finally {
      // A busca de teste não fica entre os resultados do escritório de demonstração.
      await a.del(`/lawsuit-monitors/${search.id}`);
    }
  });

  test('cota zero permite pesquisar sem ativar monitoramento', async () => {
    const sfx = uid();
    const file = await sessionFile(U.sa);
    const ctx = await pwRequest.newContext({ baseURL: BASE, storageState: file });
    const csrf = async () => (await ctx.storageState()).cookies.find((c) => c.name === 'orvya_csrf')?.value ?? '';
    const call = async (method: 'get' | 'post' | 'put' | 'delete', path: string, data?: unknown) => ctx[method](`/api/v1${path}`, { data: data as never, headers: { 'X-CSRF-Token': await csrf() } });
    const me = await (await call('get', '/auth/me')).json();
    const homeTenant = me.tenant?.id as string | undefined;
    const name = `E2E Monitoramento ${sfx}`;
    const created = await call('post', '/superadmin/tenants', {
      name,
      document: cnpj(),
      planCode: 'LIGHT_1GB',
      cycle: 'MONTHLY',
      initialState: { mode: 'COMPLIMENTARY' },
      owner: { mode: 'EXISTING', email: U.sa.email },
      internalNotes: 'Criado pela suíte E2E (F-15) para validar pesquisas com cota zero.',
    });
    expect(created.status(), await created.text()).toBeLessThan(300);
    const tenant = await created.json();
    const tenantId = tenant.id ?? tenant.tenant?.id;
    let removal = { status: 0, text: '' };
    try {
      const lim = await call('put', `/superadmin/tenants/${tenantId}/limits`, { limits: { monitoredLawsuits: { value: 0 } }, reason: 'E2E F-15' });
      expect(lim.status(), await lim.text()).toBeLessThan(300);
      const sw = await call('post', '/auth/switch-tenant', { tenantId });
      expect(sw.status(), await sw.text()).toBeLessThan(300);
      const credits = await (await call('get', '/lawsuit-monitors/quota')).json();
      expect(credits.available).toBe(0);
      const r = await call('post', '/lawsuit-monitors', { mode: 'CNJ', cnjNumbers: [cnj()] });
      expect(r.status()).toBe(202);
      expect((await (await call('get', '/lawsuit-monitors/quota')).json()).active).toBe(0);
    } finally {
      if (homeTenant) await call('post', '/auth/switch-tenant', { tenantId: homeTenant });
      // O escritório de teste é excluído definitivamente (não fica suspenso entre os dados de demonstração).
      const removed = await call('delete', `/superadmin/tenants/${tenantId}`, { confirmName: name, reason: 'Escritório de teste E2E (F-15) com cota zero.', skipExport: true });
      removal = { status: removed.status(), text: await removed.text() };
      await ctx.dispose();
    }
    expect(removal.status, removal.text).toBeLessThan(300);
  });
});
