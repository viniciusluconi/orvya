import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { as, apiOf, apiLogin, U, PW, uid, BASE } from './30-helpers';

let context: BrowserContext, page: Page, api: ReturnType<typeof apiOf>;
test.describe.configure({ mode: 'serial' });
const run = uid();
let tenantId: string, subscriptionId: string, planId: string, planCode: string;

test.beforeAll(async ({ browser }) => {
  const session = await as(browser, U.sa, PW, { fresh: true });
  context = session.ctx; page = session.page; api = session.api;
});
test.afterAll(async () => { await context?.close(); });

test('sete destinos comerciais e operação técnica recolhida', async () => {
  await page.goto('/superadmin');
  await expect(page.getByRole('heading', { name: 'Visão geral', exact: true })).toBeVisible();
  const nav = page.getByRole('navigation', { name: 'Menu do Super Admin' });
  for (const name of ['Visão geral', 'Escritórios', 'Planos', 'Cobranças', 'Integrações', 'Administradores', 'Configurações']) await expect(nav.getByRole('link', { name, exact: true })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Banco de dados', exact: true })).not.toBeVisible();
  await nav.getByText('Operação técnica', { exact: true }).click();
  await expect(nav.getByRole('link', { name: 'Banco de dados', exact: true })).toBeVisible();
});

test('cadastra plano comercial com identificador automático e mantém os valores contratados', async () => {
  await page.goto('/superadmin/plans/new');
  await page.getByLabel(/^Nome\s*\*?$/).fill(`Plano revisão ${run}`);
  await page.getByLabel('Preço mensal', { exact: true }).fill('199,00');
  await page.getByLabel('Situação do plano').selectOption('INTERNAL');
  await page.getByRole('button', { name: 'Criar plano', exact: true }).click();
  await expect(page).not.toHaveURL(/\/plans\/new$/);
  await expect(page).toHaveURL(/\/superadmin\/plans\/[a-z0-9]+$/);
  planId = page.url().split('/plans/')[1];
  const plan = await api.json(`/superadmin/plans/${planId}`);
  planCode = plan.code;
  expect(planCode).toMatch(/^PL_[A-Z0-9]+$/);
  expect(plan.prices[0].value).toBe('199.00');
  expect(plan.isPublic).toBe(false);
});

test('cria escritório com plano interno e cobrança recuperável sem exigir senha novamente', async () => {
  await page.goto('/superadmin/tenants/new');
  await page.getByLabel('Nome do escritório', { exact: false }).fill(`Escritório revisão ${run}`);
  await page.getByLabel('E-mail do responsável', { exact: false }).fill(`owner-review-${run}@example.test`);
  await page.getByLabel('Nome do responsável', { exact: false }).fill('Titular da revisão');
  await page.getByRole('combobox', { name: 'Plano', exact: false }).selectOption(planCode);
  await page.getByRole('radio', { name: /^Criar e enviar cobrança/ }).check();
  await page.getByLabel('CPF/CNPJ', { exact: true }).fill('52998224725');
  await page.getByRole('button', { name: 'Criar e enviar cobrança', exact: true }).click();
  await expect(page).toHaveURL(/\/superadmin\/tenants\/[a-z0-9]+\/billing$/);
  tenantId = page.url().split('/tenants/')[1].split('/')[0];
  const detail = await api.json(`/superadmin/tenants/${tenantId}`);
  subscriptionId = detail.subscription.id;
  expect(detail.subscription.status).toBe('PENDING_PAYMENT');
  expect(detail.subscription.asaasSubscriptionId).toBeTruthy();
  for (const name of ['Resumo', 'Pessoas', 'Assinatura e cobranças', 'Uso']) await expect(page.getByRole('link', { name, exact: true })).toBeVisible();
  const invoices = (await api.json(`/superadmin/tenants/${tenantId}/invoices`)).data;
  expect(invoices).toHaveLength(1);
  const payment = await api.post(`/superadmin/invoices/${invoices[0].id}/simulate`, { event: 'PAYMENT_RECEIVED' });
  expect(payment.status()).toBe(202);
});

test('lista de assinaturas preserva acordo e mostra cancelamento agendado que pode ser desfeito', async () => {
  const negotiated = await api.post(`/superadmin/subscriptions/${subscriptionId}/change-plan`, { planCode, cycle: 'MONTHLY', when: 'NOW_NO_CHARGE', customPrice: '77.00' });
  expect(negotiated.status()).toBe(200);
  await page.goto(`/superadmin/subscriptions?q=${encodeURIComponent(`Escritório revisão ${run}`)}`);
  const row = page.getByRole('row').filter({ hasText: `Escritório revisão ${run}` });
  await row.hover();
  await row.getByRole('button', { name: 'Ações', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Alterar plano', exact: true }).click();
  await expect(page.getByText('Valor negociado atual:', { exact: false })).toBeVisible();
  await expect(page.getByRole('radio', { name: 'Manter o acordo atual', exact: true })).toBeChecked();
  await page.getByRole('radio', { name: 'Usar o novo preço de tabela (remover acordo)', exact: true }).check();
  await expect(page.getByText('199,00', { exact: false }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Cancelar', exact: true }).click();
  await page.goto(`/superadmin/tenants/${tenantId}/billing`);
  await page.getByRole('button', { name: 'Ações', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Cancelar assinatura', exact: true }).click();
  await page.getByRole('button', { name: 'Agendar cancelamento', exact: true }).click();
  await expect(page.getByText(/Cancelamento agendado para/).first()).toBeVisible();
  const scheduled = await api.json(`/superadmin/subscriptions/${subscriptionId}`);
  expect(scheduled.status).toBe('ACTIVE');
  expect(scheduled.cancelAt).toBeTruthy();
  await page.getByRole('button', { name: 'Desfazer agendamento', exact: true }).click();
  await expect.poll(async () => (await api.json(`/superadmin/subscriptions/${subscriptionId}`)).cancelAt).toBeNull();
});

test('perfil comercial tem início útil e recebe bloqueio real ao acessar infraestrutura', async ({ browser }) => {
  const email = `commercial-review-${run}@example.test`;
  const grant = await api.post('/superadmin/admins', { email, name: 'Comercial revisão', role: 'SUPER_ADMIN', platformAreas: ['CLIENTS', 'BILLING'] });
  expect(grant.status()).toBe(201);
  const user = await grant.json();
  const reset = await api.post(`/superadmin/users/${user.id}/password-reset`, { delivery: 'LINK' });
  expect(reset.status()).toBe(200);
  const token = new URL((await reset.json()).link).pathname.split('/').pop();
  const limited = await browser.newContext({ baseURL: BASE });
  try {
    await limited.request.get('/api/v1/auth/csrf');
    const csrf = (await limited.cookies()).find(c => c.name === 'orvya_csrf')!.value;
    const password = 'Senha-Review-2026-Exclusiva!';
    const defined = await limited.request.post('/api/v1/auth/reset-password', { data: { token, password }, headers: { 'X-CSRF-Token': csrf } });
    expect(defined.status()).toBe(204);
    expect((await apiLogin(limited, email, password)).status()).toBe(200);
    const commercial = await limited.newPage();
    await commercial.goto('/superadmin');
    await expect(commercial.getByRole('heading', { name: 'Visão geral', exact: true })).toBeVisible();
    const nav = commercial.getByRole('navigation', { name: 'Menu do Super Admin' });
    await expect(nav.getByText('Operação técnica', { exact: true })).toHaveCount(0);
    await expect(nav.getByRole('link', { name: 'Escritórios', exact: true })).toBeVisible();
    expect((await limited.request.get('/api/v1/superadmin/database')).status()).toBe(403);
    expect((await limited.request.get('/api/v1/superadmin/system')).status()).toBe(403);
  } finally { await limited.close(); }
});
