import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { as, apiOf, apiLogin, deleteTenant, itemsOf, pageTab, U, PW, uid, BASE } from './30-helpers';

let context: BrowserContext, page: Page, api: ReturnType<typeof apiOf>;
test.describe.configure({ mode: 'serial' });
const run = uid();
let tenantId: string, subscriptionId: string, planId: string, planCode: string, commercialId: string;

// O Atendimento entra com `features.support` do servidor (versão com o módulo de suporte pelo WhatsApp).
// Desde 01/12/2026 a Equipe Superadmin é uma aba de Configurações e Atividades é um ícone no cabeçalho (`headerOnly`).
const MENU = ['Painel', 'Contas e usuários', 'Aquisição', 'Atendimento', 'E-mail', 'Planos', 'Cobranças', 'Integrações', 'Repositório', 'Configurações'];

test.beforeAll(async ({ browser }) => {
  const session = await as(browser, U.sa, PW, { fresh: true });
  context = session.ctx; page = session.page; api = session.api;
});
// Desfaz o que a revisão criou: acesso de plataforma, escritório (exclusão definitiva) e contas. O plano teve
// assinatura e o histórico comercial é preservado, então só pode ser arquivado.
test.afterAll(async () => {
  if (!api) return;
  if (commercialId) {
    await api.del(`/superadmin/admins/${commercialId}`).catch(() => undefined);
    await api.del(`/superadmin/users/${commercialId}`).catch(() => undefined);
  }
  if (tenantId) await deleteTenant(api, { id: tenantId, name: `Escritório revisão ${run}` }).catch(() => undefined);
  const owner = itemsOf(await api.json('/superadmin/users', { q: `owner-review-${run}@example.test` }).catch(() => ({ data: [] })))[0];
  if (owner) await api.del(`/superadmin/users/${owner.id}`).catch(() => undefined);
  if (planId) {
    const removed = await api.del(`/superadmin/plans/${planId}`).catch(() => undefined);
    if (removed?.status() === 409) await api.post(`/superadmin/plans/${planId}/archive`).catch(() => undefined);
  }
  await context?.close();
});

test('dez destinos no menu, numa lista única, sem o grupo recolhido de operação técnica', async () => {
  await page.goto('/superadmin');
  await expect(page.getByRole('heading', { level: 1, name: 'Painel' })).toBeVisible();
  const nav = page.getByRole('navigation', { name: 'Menu do Super Admin' });
  for (const name of MENU) await expect(nav.getByRole('link', { name, exact: true })).toBeVisible();
  await expect(nav.locator('[data-slot="sidebar-menu-button"]')).toHaveCount(MENU.length);
  // A operação técnica deixou de ser um grupo recolhível, e o menu não tem títulos de seção entre os destinos.
  await expect(nav.getByText('Operação técnica', { exact: true })).toHaveCount(0);
  for (const title of ['Comercial', 'Plataforma', 'Administração']) await expect(nav.getByText(title, { exact: true })).toHaveCount(0);
  await expect(nav.getByRole('link', { name: 'Banco de dados', exact: true })).toHaveCount(0);
});

test('cadastra plano comercial com identificador automático e mantém os valores contratados', async () => {
  await page.goto('/superadmin/plans');
  await page.getByRole('button', { name: 'Adicionar plano', exact: true }).click();
  const drawer = page.getByRole('dialog', { name: 'Novo plano' });
  await drawer.getByLabel(/^Nome\s*\*?$/).fill(`Plano revisão ${run}`);
  await drawer.getByLabel('Preço mensal', { exact: true }).fill('199,00');
  await drawer.getByLabel('Situação do plano').selectOption('INTERNAL');
  await drawer.getByRole('button', { name: 'Criar plano', exact: true }).click();
  await expect(page).not.toHaveURL(/edit=new/);
  await expect(page).toHaveURL(/\/superadmin\/plans\?edit=[a-z0-9]+$/);
  planId = new URL(page.url()).searchParams.get('edit')!;
  const plan = await api.json(`/superadmin/plans/${planId}`);
  planCode = plan.code;
  expect(planCode).toMatch(/^PL_[A-Z0-9]+$/);
  expect(plan.prices[0].value).toBe('199.00');
  expect(plan.isPublic).toBe(false);
  await expect(page.getByRole('dialog', { name: /^Editar plano · / }).locator('#pl-code')).toHaveValue(planCode);
});

test('cria escritório com plano interno e cobrança recuperável sem exigir senha novamente', async () => {
  await page.goto('/superadmin/accounts');
  await page.getByRole('button', { name: 'Adicionar escritório', exact: true }).click();
  const drawer = page.getByRole('dialog', { name: 'Novo escritório' });
  await drawer.getByLabel('Nome do escritório', { exact: false }).fill(`Escritório revisão ${run}`);
  await drawer.getByLabel('E-mail do responsável', { exact: false }).fill(`owner-review-${run}@example.test`);
  await drawer.getByLabel('Nome do responsável', { exact: false }).fill('Titular da revisão');
  await drawer.getByRole('combobox', { name: 'Plano', exact: false }).selectOption(planCode);
  await drawer.getByRole('radio', { name: /^Criar e enviar cobrança/ }).check();
  await drawer.getByLabel('CPF/CNPJ', { exact: true }).fill('52998224725');
  await drawer.getByRole('button', { name: 'Criar e enviar cobrança', exact: true }).click();
  // Criado com cobrança, o detalhe do escritório abre direto na aba Cobranças.
  await expect(page).toHaveURL(/\/superadmin\/accounts\/offices\/[a-z0-9]+\?tab=billing$/);
  tenantId = new URL(page.url()).pathname.split('/').pop()!;
  const detail = await api.json(`/superadmin/tenants/${tenantId}`);
  subscriptionId = detail.subscription.id;
  expect(detail.subscription.status).toBe('PENDING_PAYMENT');
  expect(detail.subscription.asaasSubscriptionId).toBeTruthy();
  for (const name of [/^Cadastro/, /^Membros/, /^Plano e limites/, /^Assinatura e faturas/]) await expect(pageTab(page, 'Seções do escritório', name)).toBeVisible();
  await expect(pageTab(page, 'Seções do escritório', /^Assinatura e faturas/)).toHaveAttribute('aria-selected', 'true');
  const invoices = (await api.json(`/superadmin/tenants/${tenantId}/invoices`)).data;
  expect(invoices).toHaveLength(1);
  const payment = await api.post(`/superadmin/invoices/${invoices[0].id}/simulate`, { event: 'PAYMENT_RECEIVED' });
  expect(payment.status()).toBe(202);
});

test('lista de assinaturas preserva acordo e mostra cancelamento agendado que pode ser desfeito', async () => {
  const negotiated = await api.post(`/superadmin/subscriptions/${subscriptionId}/change-plan`, { planCode, cycle: 'MONTHLY', when: 'NOW_NO_CHARGE', customPrice: '77.00' });
  expect(negotiated.status()).toBe(200);
  await page.goto(`/superadmin/billing?tab=subscriptions&q=${encodeURIComponent(`Escritório revisão ${run}`)}`);
  await expect(pageTab(page, 'Cobranças', /^Assinaturas/)).toHaveAttribute('aria-selected', 'true');
  const row = page.getByRole('row').filter({ hasText: `Escritório revisão ${run}` });
  await row.getByRole('button', { name: 'Ações', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Alterar plano', exact: true }).click();
  await expect(page.getByText('Valor negociado atual:', { exact: false })).toBeVisible();
  await expect(page.getByRole('radio', { name: 'Manter o acordo atual', exact: true })).toBeChecked();
  await page.getByRole('radio', { name: 'Usar o novo preço de tabela (remover acordo)', exact: true }).check();
  await expect(page.getByText('199,00', { exact: false }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Cancelar', exact: true }).click();
  await page.goto(`/superadmin/accounts/offices/${tenantId}?tab=billing`);
  await page.getByRole('button', { name: 'Mais ações', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Cancelar assinatura', exact: true }).click();
  await page.getByRole('button', { name: 'Agendar cancelamento', exact: true }).click();
  await expect(page.getByText(/Cancelamento agendado para/).first()).toBeVisible();
  const scheduled = await api.json(`/superadmin/subscriptions/${subscriptionId}`);
  expect(scheduled.status).toBe('ACTIVE');
  expect(scheduled.cancelAt).toBeTruthy();
  await page.getByRole('button', { name: 'Desfazer agendamento', exact: true }).click();
  await expect.poll(async () => (await api.json(`/superadmin/subscriptions/${subscriptionId}`)).cancelAt).toBeNull();
});

test('perfil comercial tem início útil e recebe bloqueio real ao acessar a operação técnica', async ({ browser }) => {
  const email = `commercial-review-${run}@example.test`;
  const grant = await api.post('/superadmin/admins', { email, name: 'Comercial revisão', role: 'SUPER_ADMIN', platformAreas: ['CLIENTS', 'BILLING'] });
  expect(grant.status()).toBe(201);
  const user = await grant.json();
  commercialId = user.id;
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
    await expect(commercial.getByRole('heading', { level: 1, name: 'Painel' })).toBeVisible();
    const nav = commercial.getByRole('navigation', { name: 'Menu do Super Admin' });
    for (const name of ['Painel', 'Contas e usuários', 'Planos', 'Cobranças']) await expect(nav.getByRole('link', { name, exact: true })).toBeVisible();
    // Operação técnica e plataforma (funcionalidades, integrações, revisões, atividades e configurações) ficam fora do menu.
    for (const name of ['Atendimento', 'Funcionalidades', 'Integrações', 'Repositório', 'Atividades', 'Configurações']) await expect(nav.getByRole('link', { name, exact: true })).toHaveCount(0);
    for (const path of ['/superadmin/integrations', '/superadmin/api-buscas']) expect((await limited.request.get(`/api/v1${path}`)).status(), path).toBe(403);
    await commercial.goto('/superadmin/integrations/courts');
    await expect(commercial.getByText('Página não encontrada')).toBeVisible();
  } finally { await limited.close(); }
});
