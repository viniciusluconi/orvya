import { expect, test, type Page } from '@playwright/test';
import { sessionFile, U } from './20-helpers';

test.skip(
  process.env.ORVYA_DEV_E2E !== '1',
  'Execute contra a instalação isolada de desenvolvimento com ORVYA_DEV_E2E=1.',
);

// As consultas judiciais (antiga "API Buscas") ficam em Integrações › Buscas judiciais; a API continua em
// `/api/v1/superadmin/api-buscas`.
const PAGE = '/superadmin/integrations/courts';
const API = '/api/v1/superadmin/api-buscas';

test.use({ storageState: async ({}, use) => use(await sessionFile(U.sa)) });

const csrfOf = async (page: Page) => (await page.context().cookies()).find((c) => c.name === 'orvya_csrf')?.value ?? '';

/** As consultas judiciais seguem acessíveis pelo menu: Integrações e, na lista, o item Buscas judiciais. */
async function expectSearchApiLink(page: Page) {
  const nav = page.getByRole('navigation', { name: 'Menu do Super Admin', exact: true });
  await nav.getByRole('link', { name: 'Integrações', exact: true }).click();
  await expect(page).toHaveURL(/\/superadmin\/integrations$/);
  await page.getByRole('link', { name: /^Buscas judiciais/ }).click();
  await expect(page).toHaveURL(new RegExp(`${PAGE}$`));
  await expect(page.getByRole('heading', { level: 1, name: 'Consultas judiciais', exact: true })).toBeVisible();
}

test('API Buscas: navegação real, persistência e formulário responsivo', async ({ page }) => {
  test.setTimeout(180000);
  const mode = await page.request.get('/__orvya_dev');
  expect(mode.status()).toBe(200);
  expect((await mode.json()).database).toMatch(/^orvya_dev/);
  const csrf = await csrfOf(page);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const cases = [
    ['', 'Consultas públicas'],
    ['tribunais', 'Consultas públicas'],
    ['cobertura', 'Matriz de capacidades'],
    ['jusbr', 'JUS.BR (PDPJ)'],
    ['datajud', 'DataJud'],
    ['djen', 'Publicações (DJEN)'],
    ['lista-diaria', 'Histórico de leituras'],
    ['2captcha', 'Configurações e orçamento'],
    ['credenciais', 'Credenciais da plataforma'],
  ];
  for (const [path, title] of cases) {
    await page.goto(PAGE + (path ? '/' + path : ''));
    await expect(page.getByRole('heading', { level: 1, name: 'Consultas judiciais', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
    await expect(page.getByText('Não foi possível carregar', { exact: false })).toHaveCount(0);
  }
  const beforeResponse = await page.request.get(API + '/courts/tjsp');
  expect(beforeResponse.status()).toBe(200);
  const before = await beforeResponse.json();
  try {
    await page.goto(PAGE + '/tribunais/tjsp');
    await expect(page.getByRole('heading', { name: 'Configurações do conector' })).toBeVisible();
    const limit = page.getByLabel('Limite diário de consultas');
    await limit.fill(String(Number(before.config.dailyLimit) + 1));
    await page.getByRole('button', { name: 'Salvar configurações' }).click();
    await expect(page.getByText('Configurações salvas.', { exact: true })).toBeVisible();
    const saved = await (await page.request.get(API + '/courts/tjsp')).json();
    expect(saved.config.dailyLimit).toBe(Number(before.config.dailyLimit) + 1);
    await page.reload();
    await expect(page.getByLabel('Limite diário de consultas')).toHaveValue(String(saved.config.dailyLimit));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(PAGE + '/datajud');
    await expect(page.getByLabel('Chave pública do DataJud')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Salvar configurações' })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(overflow).toBe(false);
  } finally {
    const restored = await page.request.put(API + '/courts/tjsp', {
      headers: { 'X-CSRF-Token': csrf },
      data: { dailyLimit: before.config.dailyLimit },
    });
    expect(restored.status()).toBe(200);
  }
  expect(errors).toEqual([]);
});

test('API Buscas: quantidade de processos monitorados persiste no plano', async ({ page }) => {
  const headers = { 'X-CSRF-Token': await csrfOf(page) };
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
    // O plano abre na gaveta de edição da página Planos (`?edit=`).
    await page.goto('/superadmin/plans?edit=' + plan.id);
    const drawer = page.getByRole('dialog', { name: /^Editar plano · / });
    await expect(drawer.getByRole('spinbutton', { name: 'Processos monitorados', exact: true })).toHaveValue('2');
    await drawer.getByRole('spinbutton', { name: 'Processos monitorados', exact: true }).fill('3');
    const response = page.waitForResponse(
      (r) => r.request().method() === 'PATCH' && r.url().endsWith('/superadmin/plans/' + plan.id),
    );
    await drawer.getByRole('button', { name: 'Salvar', exact: true }).click();
    expect((await response).status()).toBe(200);
    expect((await (await page.request.get('/api/v1/superadmin/plans/' + plan.id)).json()).monitoredLawsuits).toBe(3);
    await page.reload();
    await expect(drawer.getByRole('spinbutton', { name: 'Processos monitorados', exact: true })).toHaveValue('3');
    await drawer.getByRole('button', { name: 'Cancelar', exact: true }).click();
    await expect(drawer).toHaveCount(0);
    await expectSearchApiLink(page);
  } finally {
    expect((await page.request.delete('/api/v1/superadmin/plans/' + plan.id, { headers })).status()).toBe(204);
  }
});

test('API Buscas: suporte vê configurações com os campos bloqueados', async ({ page }) => {
  const identity = await (await page.request.get('/api/v1/auth/me')).json();
  // Exercises the support presentation without creating another account. HTTP authorization
  // for a real SUPPORT session is covered in search-api.api.test.ts.
  await page.route('**/api/v1/auth/me', route => route.fulfill({ json: {
    ...identity, user: { ...identity.user, platformRole: 'SUPPORT', platformAreas: ['OPERATIONS'], isPrimarySuperAdmin: false },
  } }));
  await page.goto(PAGE + '/datajud');
  await expect(page.getByRole('heading', { name: 'DataJud', exact: true })).toBeVisible();
  await expect(page.getByLabel('Chave pública do DataJud')).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Salvar configurações', exact: true })).toHaveCount(0);
  await expectSearchApiLink(page);
});
