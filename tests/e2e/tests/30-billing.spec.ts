import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { as, createContact, createEntry, createTenant, deleteTenant, inTenant, itemsOf, pageTab, U, uid } from './30-helpers';
import { auditA11y } from './a11y';

// F-20 (plano e trial) e AS (Asaas em modo simulado): contratação num escritório NOVO em trial, simulação de
// pagamento pelo Super Admin (pipeline real de webhook), idempotência, vencimento → PAST_DUE → pago → ACTIVE,
// conciliação e a integração A2 (credenciamento simulado + cobrança de lançamento baixada pelo webhook).
test.describe.configure({ mode: 'serial' });

let sa: Awaited<ReturnType<typeof as>>;
let T: Awaited<ReturnType<typeof createTenant>>;
let owner: Awaited<ReturnType<typeof inTenant>>;

function cpf() {
  const n = Array.from({ length: 9 }, () => Math.floor(Math.random() * 10));
  for (const len of [9, 10]) {
    const s = n.slice(0, len).reduce((acc, d, i) => acc + d * (len + 1 - i), 0);
    const r = (s * 10) % 11;
    n.push(r === 10 ? 0 : r);
  }
  return n.join('');
}

test.beforeAll(async ({ browser }) => {
  test.setTimeout(300_000);
  sa = await as(browser, U.sa);
  expect((await sa.api.json('/superadmin/billing/asaas/webhook-status')).mode, 'A suíte financeira exige pagamentos simulados.').toBe('SIMULATED');
  T = await createTenant(sa.api, browser, { prefix: 'E2E30 AS', planCode: 'PROFISSIONAL', trialDays: 7 });
  owner = await inTenant(browser, T.users.owner.email, T.id);
});
test.afterAll(async () => {
  if (sa && T) await deleteTenant(sa.api, T).catch(() => undefined);
  await owner?.ctx.close();
  await sa?.ctx.close();
});

const invoicesOf = async (tenantId: string) => itemsOf(await sa.api.json('/superadmin/invoices', { tenantId, pageSize: 50 }));

test('F-20 Oliveira (TRIAL) mostra "N dias restantes" e CONTRATAR; página de planos', async ({ browser }) => {
  const o = await as(browser, U.oliveira);
  const me = await o.api.json('/auth/me');
  expect(me.tenant.status).toBe('TRIAL');
  const n = me.tenant.trialDaysLeft;
  expect(n).toBeGreaterThan(0);
  await o.page.goto('/app/workspace');
  // Os dias restantes e o Contratar ficam no card do rodapé do menu lateral, não no cabeçalho.
  const menu = o.page.getByRole('navigation', { name: 'Menu principal' });
  await expect(menu).toContainText(n === 1 ? '1 dia restante' : `${n} dias restantes`);
  await expect(o.page.getByRole('banner')).not.toContainText('restante');
  await menu.getByRole('link', { name: 'Contratar', exact: true }).click();
  await expect(o.page).toHaveURL(/\/app\/plan/);
  await expect(o.page.getByRole('heading', { name: 'Escolha o seu plano' })).toBeVisible();
  await expect(o.page.getByText(/Você está testando o plano/)).toBeVisible();
  await expect(o.page.getByText(`${n === 1 ? 'Resta 1 dia' : `Restam ${n} dias`} de teste`, { exact: false })).toBeVisible();
  for (const name of ['Essencial', 'Profissional', 'Business', 'Enterprise']) await expect(o.page.getByRole('article', { name: `Plano ${name}`, exact: true })).toBeVisible();
  // O plano Interno do primeiro escritório não é oferecido aos escritórios.
  await expect(o.page.getByRole('article', { name: 'Plano Interno', exact: true })).toHaveCount(0);
  await expect(o.page.getByRole('article', { name: 'Plano Profissional', exact: true }).getByRole('link', { name: 'Contratar', exact: true })).toBeVisible();
  await o.ctx.close();
});

test('AS-2/3 contratação em trial (simulada) → Super Admin simula pagamento → escritório ACTIVE', async () => {
  const p = owner.page;
  await p.goto('/app/plan');
  await p.getByRole('article', { name: 'Plano Profissional', exact: true }).getByRole('link', { name: 'Contratar', exact: true }).click();
  await expect(p).toHaveURL(/\/app\/plan\/checkout/);
  await expect(p.getByRole('heading', { name: 'Dados de cobrança', exact: true })).toBeVisible();
  await p.locator('#co-name').fill(T.name);
  await p.locator('#co-doc').fill(cpf());
  await p.locator('#co-email').fill(T.users.owner.email);
  await expect(p.getByRole('radio', { name: 'Escolher na fatura' })).toHaveCount(0);
  await p.getByRole('radio', { name: /^PIX/ }).check();
  await p.getByRole('button', { name: 'Confirmar contratação', exact: true }).click();
  await expect(p.getByRole('heading', { name: 'Contratação registrada' })).toBeVisible();
  await expect(p.getByText(/esta cobrança é simulada/)).toBeVisible();
  const sub = await owner.api.json('/subscription');
  expect(JSON.stringify(sub)).toContain('PENDING_PAYMENT');

  const [inv] = (await invoicesOf(T.id)).filter((i: any) => ['PENDING', 'OVERDUE'].includes(i.status));
  expect(inv, 'fatura simulada').toBeTruthy();
  const sp = sa.page;
  await sp.goto(`/superadmin/billing/invoices/${inv.id}`);
  await sp.getByRole('button', { name: 'Simular pagamento' }).click();
  await sp.getByRole('dialog').getByRole('button', { name: 'Simular pagamento' }).click();
  await expect(sp.getByText(/Recebid|Confirmad/).first()).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => (await sa.api.json(`/superadmin/tenants/${T.id}`)).status, { timeout: 30_000 }).toBe('ACTIVE');
  const me = await owner.api.json('/auth/me');
  expect(me.tenant.status).toBe('ACTIVE');
  expect(me.tenant.subscriptionStatus).toBe('ACTIVE');
  await p.goto('/app/workspace');
  await expect(p.getByText(/dias\s*restantes/)).toHaveCount(0);
});

test('AS-4/5 idempotência: pagamento repetido não reprocessa; webhook com token errado → 401 sem gravar', async () => {
  const before = await invoicesOf(T.id);
  const paid = before.find((i: any) => ['RECEIVED', 'CONFIRMED'].includes(i.status));
  expect(paid).toBeTruthy();
  const subBefore = (await sa.api.json(`/superadmin/tenants/${T.id}`)).subscription;
  const again = await sa.api.post(`/superadmin/invoices/${paid.id}/simulate`, { event: 'PAYMENT_RECEIVED' });
  // a repetição é aceita (200/202) ou recusada por já estar paga (409) — em nenhum caso há efeito duplicado
  expect([200, 202, 409, 422]).toContain(again.status());
  const after = await invoicesOf(T.id);
  expect(after.length).toBe(before.length);
  const subAfter = (await sa.api.json(`/superadmin/tenants/${T.id}`)).subscription;
  expect(subAfter.currentPeriodEnd).toBe(subBefore.currentPeriodEnd);
  expect(after.find((i: any) => i.id === paid.id).status).toBe(paid.status);

  const total = async () => (await sa.api.json('/superadmin/billing/webhook-events', { pageSize: 1 })).total;
  const n0 = await total();
  const bad = await sa.ctx.request.post('/api/v1/webhooks/asaas/platform', {
    headers: { 'asaas-access-token': 'token-errado' },
    data: { id: `evt_e2e_${uid()}`, event: 'PAYMENT_RECEIVED', dateCreated: '2026-10-27 10:00:00', payment: { id: paid.asaasPaymentId ?? 'pay_x', status: 'RECEIVED' } },
  });
  expect(bad.status()).toBe(401);
  expect(await total()).toBe(n0);
  // eventos visíveis nas notificações de pagamento (Cobranças › Conferência)
  await sa.page.goto('/superadmin/billing?tab=reconciliation&section=webhooks');
  await expect(sa.page.getByRole('heading', { level: 1, name: 'Cobranças' })).toBeVisible();
  await expect(pageTab(sa.page, 'Cobranças', /^Conferência/)).toHaveAttribute('aria-selected', 'true');
  await expect(sa.page.getByRole('tab', { name: 'Notificações de pagamento', exact: true })).toHaveAttribute('aria-selected', 'true');
  // O evento aparece na tabela das notificações (o filtro "Evento" também lista o nome, como opção oculta).
  const events = sa.page.getByRole('region', { name: 'Notificações de pagamento', exact: true });
  await expect(events).toBeVisible();
  await expect(events.getByText('Pagamento recebido').first()).toBeVisible();
});

test('AS-11 fatura vencida → PAST_DUE (banner de fatura vencida); pagamento → ACTIVE', async () => {
  let pending = (await invoicesOf(T.id)).find((i: any) => i.status === 'PENDING');
  if (!pending) {
    const due = new Date(Date.now() + 3 * 86400_000).toISOString().slice(0, 10);
    const c = await sa.api.post('/superadmin/invoices', { operationId: randomUUID(), tenantId: T.id, value: '50.00', dueDate: due, description: 'Cobrança avulsa E2E', billingType: 'PIX' });
    expect(c.status(), await c.text()).toBeLessThan(300);
    pending = (await invoicesOf(T.id)).find((i: any) => i.status === 'PENDING');
  }
  const r = await sa.api.post(`/superadmin/invoices/${pending.id}/simulate`, { event: 'PAYMENT_OVERDUE' });
  expect(r.status(), await r.text()).toBeLessThan(300);
  await expect.poll(async () => (await sa.api.json(`/superadmin/tenants/${T.id}`)).status, { timeout: 30_000 }).toBe('PAST_DUE');
  await owner.page.goto('/app/plan');
  await expect(owner.page.getByText(/Há uma fatura vencida desde/)).toBeVisible();
  const pay = await sa.api.post(`/superadmin/invoices/${pending.id}/simulate`, { event: 'PAYMENT_RECEIVED' });
  expect(pay.status(), await pay.text()).toBeLessThan(300);
  await expect.poll(async () => (await sa.api.json(`/superadmin/tenants/${T.id}`)).status, { timeout: 30_000 }).toBe('ACTIVE');
});

test('AS gestão: PIX, upgrade, downgrade, forma de pagamento, cancelamento e reativação', async ({}, info) => {
  test.setTimeout(120_000);
  const page = owner.page;
  await page.goto('/app/plan');
  const pix = page.getByRole('table', { name: 'Faturas da assinatura', exact: true }).getByRole('button', { name: 'Mais opções da fatura', exact: true }).first();
  await pix.click();
  await page.getByRole('menuitem', { name: 'PIX copia e cola', exact: true }).click();
  const pixDialog = page.getByRole('dialog', { name: 'PIX copia e cola', exact: true });
  await expect(pixDialog.getByRole('button', { name: 'Copiar código', exact: true })).toBeEnabled();
  await expect(pixDialog.getByRole('textbox', { name: 'Código PIX', exact: true })).not.toHaveValue('');
  await page.keyboard.press('Escape');
  await expect(pixDialog).not.toBeVisible();
  await expect(pix).toBeFocused();

  await page.getByRole('article', { name: 'Plano Business', exact: true }).getByRole('button', { name: 'Fazer upgrade para Business', exact: true }).click();
  const upgrade = page.getByRole('dialog', { name: 'Mudar para o plano Business', exact: true });
  await expect(upgrade.getByText('Mudança com efeito imediato', { exact: true })).toBeVisible();
  expect((await auditA11y(page, info, 'alterar-plano', (builder) => builder.include('[role="dialog"]'))).unexpected).toEqual([]);
  await upgrade.getByRole('button', { name: 'Confirmar mudança', exact: true }).click();
  await expect.poll(async () => (await owner.api.json('/subscription')).subscription.plan.code).toBe('BUSINESS');
  await expect(upgrade).not.toBeVisible();

  await page.getByRole('article', { name: 'Plano Profissional', exact: true }).getByRole('button', { name: 'Mudar para Profissional', exact: true }).click();
  const downgrade = page.getByRole('dialog', { name: 'Mudar para o plano Profissional', exact: true });
  await expect(downgrade.getByText('Mudança na próxima renovação', { exact: true })).toBeVisible();
  await downgrade.getByRole('button', { name: 'Confirmar mudança', exact: true }).click();
  await expect.poll(async () => (await owner.api.json('/subscription')).subscription.pendingPlan?.code).toBe('PROFISSIONAL');
  await page.getByRole('button', { name: 'Cancelar mudança', exact: true }).click();
  await expect.poll(async () => (await owner.api.json('/subscription')).subscription.pendingPlan).toBeNull();

  await page.getByRole('button', { name: 'Alterar forma de pagamento', exact: true }).click();
  const payment = page.getByRole('dialog', { name: 'Alterar forma de pagamento', exact: true });
  await payment.getByRole('radio', { name: 'Cartão de crédito', exact: true }).check();
  await payment.getByRole('button', { name: 'Salvar forma de pagamento', exact: true }).click();
  await expect.poll(async () => (await owner.api.json('/subscription')).subscription.billingType).toBe('CREDIT_CARD');

  await page.getByRole('button', { name: 'Cancelar assinatura', exact: true }).click();
  const cancel = page.getByRole('dialog', { name: 'Cancelar assinatura?', exact: true });
  await expect(cancel.getByRole('button', { name: 'Cancelar assinatura', exact: true })).toBeDisabled();
  await cancel.getByRole('combobox', { name: 'Motivo', exact: true }).selectOption('Não estou usando');
  await cancel.getByRole('button', { name: 'Cancelar assinatura', exact: true }).click();
  await expect(page.getByText('Cancelamento agendado', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Reativar assinatura', exact: true }).click();
  await expect.poll(async () => (await owner.api.json('/subscription')).subscription.cancelAt).toBeNull();
});

test('AS conciliação: página carrega e executa uma conciliação da plataforma', async () => {
  const p = sa.page;
  await p.goto('/superadmin/billing?tab=reconciliation');
  await expect(p.getByRole('heading', { level: 1, name: 'Cobranças' })).toBeVisible();
  await expect(pageTab(p, 'Cobranças', /^Conferência/)).toHaveAttribute('aria-selected', 'true');
  await expect(p.getByRole('tab', { name: 'Conferências' })).toHaveAttribute('aria-selected', 'true');
  const runs0 = (await sa.api.json('/superadmin/billing/reconciliation/runs')).total ?? itemsOf(await sa.api.json('/superadmin/billing/reconciliation/runs')).length;
  await p.getByRole('button', { name: 'Conferir agora' }).click();
  await expect
    .poll(async () => {
      const b = await sa.api.json('/superadmin/billing/reconciliation/runs');
      return b.total ?? itemsOf(b).length;
    }, { timeout: 30_000 })
    .toBeGreaterThan(runs0);
});

test('AS-17/19 A2: credenciamento simulado da conta, cobrança de um lançamento e pagamento simulado baixa o lançamento', async () => {
  const p = owner.page;
  const accounts = await owner.api.json('/financial/accounts');
  const acc = accounts.find((a: any) => a.isDefault) ?? accounts[0];
  await p.goto(`/app/financial/accounts/${acc.id}/asaas`);
  await expect(p.getByRole('heading', { name: 'Credenciamento Asaas' })).toBeVisible();
  // tolera indisponibilidade momentânea da API (reimplantações concorrentes): "Tentar novamente" recarrega
  const sim = p.getByLabel('Simulado (demonstração)');
  await expect(async () => {
    const retry = p.getByRole('button', { name: 'Tentar novamente' });
    if (await retry.isVisible()) await retry.click();
    await expect(sim).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 45_000 });
  await sim.check();
  await p.getByRole('button', { name: 'Salvar credenciamento' }).click();
  await expect(p.getByText('Conta credenciada no Asaas')).toBeVisible();
  const view = await owner.api.json(`/financial/accounts/${acc.id}/asaas`);
  expect(JSON.stringify(view)).not.toMatch(/\$aact_/);

  // AS-18: cliente sem CPF/CNPJ → 422 CONTACT_MISSING_DOCUMENT
  const noDoc = await createContact(owner.api, `Cliente sem doc ${uid()}`);
  const e0 = await createEntry(owner.api, { contactId: noDoc.id, description: `Sem doc ${uid()}` });
  const r0 = await owner.api.post(`/financial/entries/${e0.id}/charge`, { billingType: 'BOLETO' });
  expect(r0.status()).toBe(422);
  expect(JSON.stringify(await r0.json())).toContain('CONTACT_MISSING_DOCUMENT');
  const c = await createContact(owner.api, `Cliente boleto ${uid()}`, { documents: { cpf: cpf() } });
  const e = await createEntry(owner.api, { contactId: c.id, description: `Honorário boleto ${uid()}`, value: '250.00' });
  const ch = await owner.api.post(`/financial/entries/${e.id}/charge`, { billingType: 'BOLETO' });
  expect(ch.status(), await ch.text()).toBeLessThan(300);
  const charge = await owner.api.json(`/financial/entries/${e.id}/charge`);
  expect(JSON.stringify(charge)).toMatch(/PENDING/);
  const simR = await owner.api.post(`/financial/entries/${e.id}/charge/simulate-payment`, { event: 'PAYMENT_RECEIVED' });
  expect(simR.status(), await simR.text()).toBeLessThan(300);
  await expect.poll(async () => (await owner.api.json(`/financial/entries/${e.id}`)).settled, { timeout: 30_000 }).toBe(true);
  // tenant webhook com token errado → 401
  const bad = await owner.ctx.request.post(`/api/v1/webhooks/asaas/tenant/${T.id}`, { headers: { 'asaas-access-token': 'errado' }, data: { id: `evt_${uid()}`, event: 'PAYMENT_RECEIVED' } });
  expect(bad.status()).toBe(401);
});
