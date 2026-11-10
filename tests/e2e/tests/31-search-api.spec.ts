import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';

test.skip(
  process.env.ORVYA_DEV_E2E !== '1',
  'Execute contra a instalação isolada de desenvolvimento com ORVYA_DEV_E2E=1.',
);

const BASE = '/superadmin/api-buscas';
/** A página da API Buscas segue no menu, como Consultas judiciais, dentro do grupo recolhível de operação técnica. */
async function expectSearchApiLink(page: Page) {
  const nav = page.getByRole('navigation', { name: 'Menu do Super Admin', exact: true });
  await nav.getByText('Operação técnica', { exact: true }).click();
  await expect(nav.getByRole('link', { name: 'Consultas judiciais', exact: true })).toBeVisible();
}

test('API Buscas: navegação real, persistência e formulário responsivo', async ({ page }) => {
  test.setTimeout(180000);
  const env = parseEnv(readFileSync(resolve(__dirname, '../../.env.development'), 'utf8'));
  const mode = await page.request.get('/__orvya_dev');
  expect(mode.status()).toBe(200);
  expect((await mode.json()).database).toMatch(/^orvya_dev/);
  await page.request.get('/api/v1/auth/csrf');
  const csrf = (await page.context().cookies()).find((c) => c.name === 'orvya_csrf')?.value ?? '';
  const login = await page.request.post('/api/v1/auth/login', {
    headers: { 'X-CSRF-Token': csrf },
    data: { email: 'superadmin@orvya.demo', password: process.env.DEMO_PASSWORD || env.DEMO_PASSWORD },
  });
  expect(login.status()).toBe(200);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const cases = [
    ['', 'Consultas públicas'],
    ['cobertura', 'Matriz de capacidades'],
    ['jusbr', 'JUS.BR (PDPJ)'],
    ['datajud', 'DataJud'],
    ['djen', 'Publicações (DJEN)'],
    ['lista-diaria', 'Histórico de leituras'],
    ['2captcha', 'Configurações e orçamento'],
    ['credenciais', 'Credenciais da plataforma'],
    ['referencia', 'Referência de mercado'],
  ];
  for (const [path, title] of cases) {
    await page.goto(BASE + (path ? '/' + path : ''));
    await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
    await expect(page.getByText('Não foi possível carregar', { exact: false })).toHaveCount(0);
  }
  const beforeResponse = await page.request.get('/api/v1' + BASE + '/courts/tjsp');
  expect(beforeResponse.status()).toBe(200);
  const before = await beforeResponse.json();
  try {
    await page.goto(BASE + '/tribunais/tjsp');
    await expect(page.getByRole('heading', { name: 'Configurações do conector' })).toBeVisible();
    const limit = page.getByLabel('Limite diário de consultas');
    await limit.fill(String(Number(before.config.dailyLimit) + 1));
    await page.getByRole('button', { name: 'Salvar configurações' }).click();
    await expect(page.getByText('Configurações salvas.', { exact: true })).toBeVisible();
    const saved = await (await page.request.get('/api/v1' + BASE + '/courts/tjsp')).json();
    expect(saved.config.dailyLimit).toBe(Number(before.config.dailyLimit) + 1);
    await page.reload();
    await expect(page.getByLabel('Limite diário de consultas')).toHaveValue(String(saved.config.dailyLimit));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(BASE + '/datajud');
    await expect(page.getByLabel('Chave pública do DataJud')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Salvar configurações' })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(overflow).toBe(false);
  } finally {
    const restored = await page.request.put('/api/v1' + BASE + '/courts/tjsp', {
      headers: { 'X-CSRF-Token': csrf },
      data: { dailyLimit: before.config.dailyLimit },
    });
    expect(restored.status()).toBe(200);
  }
  expect(errors).toEqual([]);
});

test('API Buscas: quantidade de processos monitorados persiste no plano', async ({ page }) => {
  const env = parseEnv(readFileSync(resolve(__dirname, '../../.env.development'), 'utf8'));
  await page.request.get('/api/v1/auth/csrf');
  const csrf = (await page.context().cookies()).find((c) => c.name === 'orvya_csrf')?.value ?? '';
  const headers = { 'X-CSRF-Token': csrf };
  const login = await page.request.post('/api/v1/auth/login', {
    headers,
    data: { email: 'superadmin@orvya.demo', password: process.env.DEMO_PASSWORD || env.DEMO_PASSWORD },
  });
  expect(login.status()).toBe(200);
  const created = await page.request.post('/api/v1/superadmin/plans', {
    headers,
    data: {
      code: 'BUSCAS_' + Date.now(),
      name: 'Plano de teste API Buscas',
      maxUsers: 2,
      storageGb: 1,
      monitoredLawsuits: 2,
      publicationNames: 0,
      isActive: false,
      isPublic: false,
      prices: [{ cycle: 'MONTHLY', value: '10.00' }],
    },
  });
  expect(created.status()).toBe(201);
  const plan = await created.json();
  try {
    await page.goto('/superadmin/plans/' + plan.id);
    await expect(page.getByRole('spinbutton', { name: 'Processos monitorados', exact: true })).toHaveValue('2');
    await page.getByRole('spinbutton', { name: 'Processos monitorados', exact: true }).fill('3');
    const response = page.waitForResponse(
      (r) => r.request().method() === 'PATCH' && r.url().endsWith('/superadmin/plans/' + plan.id),
    );
    await page.getByRole('button', { name: 'Salvar', exact: true }).click();
    expect((await response).status()).toBe(200);
    expect((await (await page.request.get('/api/v1/superadmin/plans/' + plan.id)).json()).monitoredLawsuits).toBe(3);
    await page.reload();
    await expect(page.getByRole('spinbutton', { name: 'Processos monitorados', exact: true })).toHaveValue('3');
    await expectSearchApiLink(page);
  } finally {
    expect((await page.request.delete('/api/v1/superadmin/plans/' + plan.id, { headers })).status()).toBe(204);
  }
});

test('API Buscas: suporte vê configurações com os campos bloqueados', async ({ page }) => {
  const env = parseEnv(readFileSync(resolve(__dirname, '../../.env.development'), 'utf8'));
  await page.request.get('/api/v1/auth/csrf');
  const csrf = (await page.context().cookies()).find(cookie => cookie.name === 'orvya_csrf')?.value ?? '';
  expect((await page.request.post('/api/v1/auth/login', {
    headers: { 'X-CSRF-Token': csrf },
    data: { email: 'superadmin@orvya.demo', password: process.env.DEMO_PASSWORD || env.DEMO_PASSWORD },
  })).status()).toBe(200);
  const identity = await (await page.request.get('/api/v1/auth/me')).json();
  // Exercises the support presentation without creating another account. HTTP authorization
  // for a real SUPPORT session is covered in search-api.api.test.ts.
  await page.route('**/api/v1/auth/me', route => route.fulfill({ json: {
    ...identity, user: { ...identity.user, platformRole: 'SUPPORT', platformAreas: ['OPERATIONS'], isPrimarySuperAdmin: false },
  } }));
  await page.goto(BASE + '/datajud');
  await expect(page.getByRole('heading', { name: 'DataJud', exact: true })).toBeVisible();
  await expect(page.getByLabel('Chave pública do DataJud')).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Salvar configurações', exact: true })).toHaveCount(0);
  await expectSearchApiLink(page);
});
