import { openPageSearch } from './search-helpers';
import { expect, test } from '@playwright/test';
import * as fs from 'node:fs';
import { addSuiteMember, as, BASE, createTenant, deleteTenant, inTenant, itemsOf, NEW_PW, U, uid } from './30-helpers';

// SA — Painel Super Admin (doc 05 §8 e §9.2): guarda 404, dashboard, escritórios (filtros/CSV/criação/suspensão/reativação),
// impersonação somente leitura, exclusão com digitação do nome, planos, feature flags, auditoria e regra do último Super Admin.
test.describe.configure({ mode: 'serial' });

let sa: Awaited<ReturnType<typeof as>>;
let T: Awaited<ReturnType<typeof createTenant>>;
const created: { id: string; name: string }[] = [];

test.beforeAll(async ({ browser }) => {
  test.setTimeout(600_000);
  sa = await as(browser, U.sa);
  T = await createTenant(sa.api, browser, { prefix: 'E2E30 SA' });
  created.push(T);
});
test.afterAll(async () => {
  for (const t of created) await deleteTenant(sa.api, t).catch(() => undefined);
  await sa?.ctx.close();
});

test('SA-11 usuário sem papel de plataforma recebe 404 em /superadmin (UI e API)', async ({ browser }) => {
  const s = await as(browser, U.silva);
  for (const p of ['/superadmin/dashboard', '/superadmin/tenants', '/superadmin/plans', '/superadmin/ops/servers']) expect((await s.api.get(p)).status(), p).toBe(404);
  await s.page.goto('/superadmin');
  await expect(s.page.getByText('Página não encontrada')).toBeVisible();
  await s.page.goto('/superadmin/tenants');
  await expect(s.page.getByText('Página não encontrada')).toBeVisible();
  await expect(s.page.getByRole('heading', { name: 'Escritórios' })).toHaveCount(0);
  await s.ctx.close();
});

test('SA dashboard da plataforma carrega com KPIs e cartões', async () => {
  const errors: string[] = [];
  sa.page.on('pageerror', (e) => errors.push(e.message));
  await sa.page.goto('/superadmin');
  await expect(sa.page.getByRole('heading', { name: 'Visão geral' })).toBeVisible();
  for (const c of ['Receita recorrente — últimos 12 meses', 'Escritórios por status', 'Saúde da plataforma', 'O que precisa de atenção', 'Atividade recente']) await expect(sa.page.getByText(c, { exact: true })).toBeVisible();
  const d = await sa.api.json('/superadmin/dashboard');
  expect(d).toBeTruthy();
  expect(errors).toEqual([]);
});

test('SA escritórios: busca/filtro de status e EXPORTAR CSV com as linhas filtradas', async () => {
  const p = sa.page;
  await p.goto('/superadmin/tenants');
  await expect(p.getByRole('heading', { name: 'Escritórios' })).toBeVisible();
  await (await openPageSearch(p, 'Buscar escritório')).fill(T.name);
  await (await openPageSearch(p, 'Buscar escritório')).press('Enter');
  await expect(p).toHaveURL(/q=/);
  await expect(p.getByRole('link', { name: T.name })).toBeVisible();
  await expect(p.getByRole('link', { name: 'Silva & Associados' })).toHaveCount(0);
  // filtro de status (multi) — TRIAL mantém, ACTIVE exclui o escritório em trial
  await p.getByRole('button', { name: /^Status/ }).and(p.locator('[aria-expanded]')).click();
  await p.getByLabel('Ativo', { exact: true }).click();
  await expect(p.getByLabel('Ativo', { exact: true })).toBeChecked();
  await p.keyboard.press('Escape');
  await expect(p).toHaveURL(/status=ACTIVE/);
  await expect(p.getByText('Nenhum escritório', { exact: false }).or(p.getByText(/Nenhum resultado/))).toBeVisible();
  await p.goto(`/superadmin/tenants?status=TRIAL&q=${encodeURIComponent(T.name)}`);
  await expect(p.getByRole('link', { name: T.name })).toBeVisible();
  const [dl] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Exportar CSV' }).click()]);
  const csv = fs.readFileSync((await dl.path())!, 'utf8');
  expect(csv.charCodeAt(0), 'BOM UTF-8').toBe(0xfeff);
  const lines = csv.slice(1).trim().split(/\r?\n/);
  expect(lines[0]).toContain(';');
  expect(lines.length, 'cabeçalho + 1 linha filtrada').toBe(2);
  expect(lines[1]).toContain(T.name);
});

test('SA-12/13 criar escritório pela UI (slug duplicado → erro no campo; criado em TRIAL)', async () => {
  const p = sa.page;
  const id = uid();
  const name = `E2E30 UI Escritório ${id}`;
  await p.goto('/superadmin/tenants/new');
  await p.locator('#t-name').fill(name);
  await p.getByLabel('E-mail do responsável', { exact: false }).fill(`e2e30-ui-${id}@e2e.test`);
  await p.getByLabel('Nome do responsável', { exact: false }).fill(`Titular UI ${id}`);
  await p.getByRole('combobox', { name: 'Plano', exact: false }).selectOption('SMART');
  // O identificador é opcional, fica nos dados adicionais e o servidor o gera quando vazio.
  await p.getByText('Dados adicionais e exceção de avaliação', { exact: true }).click();
  const slug = p.getByLabel('Identificador dos links (opcional)', { exact: true });
  await expect(slug).toHaveValue('');
  await slug.fill('silva-associados');
  await p.getByRole('button', { name: 'Criar escritório' }).click();
  await expect(p.getByText('Este identificador já está em uso.').first()).toBeVisible();
  await slug.fill(`e2e30-ui-${id}`);
  await p.getByRole('button', { name: 'Criar escritório' }).click();
  await expect(p).toHaveURL(/\/superadmin\/tenants\/[a-z0-9]+/);
  await expect(p.getByRole('heading', { name: new RegExp(name) })).toBeVisible();
  await expect(p.locator('main').getByText('Trial', { exact: true }).first()).toBeVisible();
  const tid = p.url().split('/tenants/')[1].split(/[/?]/)[0];
  created.push({ id: tid, name });
  const d = await sa.api.json(`/superadmin/tenants/${tid}`);
  expect(d.status).toBe('TRIAL');
  expect(new Date(d.trialEndsAt).getTime()).toBeGreaterThan(Date.now() + 8 * 86400_000);
  const members = itemsOf(await sa.api.json(`/superadmin/tenants/${tid}/members`));
  expect(members[0].status).toBe('INVITED');
});

test('SA-16 suspender → admin em somente leitura (403 TENANT_READ_ONLY) e não-admin bloqueado; reativar restaura', async ({ browser }) => {
  test.setTimeout(400_000);
  await addSuiteMember(sa.api, browser, T.id, T.users);
  const owner = await inTenant(browser, T.users.owner.email, T.id);
  const member = await inTenant(browser, T.users.member.email, T.id);
  expect((await member.api.get('/contacts')).status()).toBe(200);

  const p = sa.page;
  await p.goto(`/superadmin/tenants/${T.id}`);
  await p.getByRole('button', { name: 'Ações' }).click();
  await p.getByRole('menuitem', { name: 'Suspender' }).click();
  const dlg = p.getByRole('dialog');
  await dlg.locator('#su-reason').selectOption('ABUSE');
  await dlg.locator('#su-detail').fill('Teste E2E de suspensão');
  await dlg.getByRole('button', { name: 'Suspender' }).click();
  await expect(p.getByText(/Suspenso em .* Abuso/)).toBeVisible();
  expect((await sa.api.json(`/superadmin/tenants/${T.id}`)).status).toBe('SUSPENDED');

  // admin: leitura ok, escrita 403 TENANT_READ_ONLY, banner de somente leitura
  expect((await owner.api.get('/contacts')).status()).toBe(200);
  const w = await owner.api.post('/contacts', { kind: 'PERSON', name: 'Não deve salvar' });
  expect(w.status()).toBe(403);
  expect((await w.json()).error?.code ?? (await w.json()).code).toBe('TENANT_READ_ONLY');
  await owner.page.goto('/app/workspace');
  await expect(owner.page.getByText('Escritório em modo somente leitura')).toBeVisible();
  // não-admin: sessão revogada
  expect((await member.api.get('/contacts')).status()).toBe(401);
  await member.ctx.close();

  // reativar
  await p.reload();
  await p.getByRole('button', { name: 'Ações' }).click();
  await p.getByRole('menuitem', { name: 'Reativar' }).click();
  await p.getByRole('dialog').getByRole('button', { name: 'Reativar' }).click();
  await expect(p.getByText(/Suspenso em/)).toHaveCount(0);
  const after = await sa.api.json(`/superadmin/tenants/${T.id}`);
  expect(after.status).not.toBe('SUSPENDED');
  const ok = await owner.api.post('/contacts', { name: `E2E30 ${uid()}`, kind: 'PERSON' });
  expect(ok.status(), await ok.text()).not.toBe(403);
  await owner.ctx.close();
});

test('SA não-admin de escritório suspenso vê a tela de bloqueio após login', async ({ browser }) => {
  test.setTimeout(400_000);
  const t2 = await createTenant(sa.api, browser, { prefix: 'E2E30 SA blk' });
  created.push(t2);
  await addSuiteMember(sa.api, browser, t2.id, t2.users);
  const member = await inTenant(browser, t2.users.member.email, t2.id);
  await sa.api.post(`/superadmin/tenants/${t2.id}/suspend`, { reason: 'OTHER', notify: false });
  // sessão revogada → novo login (o membro só tem este e o escritório-base; volta para o suspenso)
  const s = await as(browser, t2.users.member.email, NEW_PW);
  await s.api.post('/auth/switch-tenant', { tenantId: t2.id });
  await s.page.goto('/app/workspace');
  await expect(s.page.getByText('O acesso a este escritório está temporariamente suspenso. Procure o administrador do escritório.')).toBeVisible();
  // volta ao escritório-base para não afetar os demais testes
  await s.api.post('/auth/switch-tenant', { tenantId: t2.users.baseTenantId });
  await member.ctx.close();
  await s.ctx.close();
});

test('SA-21/22 impersonação somente leitura: banner, mutação bloqueada, voltar ao painel e auditoria', async ({ browser }) => {
  // contexto separado (a sessão do painel continua válida durante a impersonação)
  const ctx = await browser.newContext({ storageState: await sa.ctx.storageState(), baseURL: BASE, viewport: { width: 1366, height: 800 } });
  const page = await ctx.newPage();
  await page.goto(`/superadmin/tenants/${T.id}`);
  await page.getByRole('button', { name: 'Acessar para atendimento', exact: true }).click();
  const dlg = page.getByRole('dialog');
  await dlg.getByText('Detalhar motivo (opcional)', { exact: true }).click();
  await dlg.locator('#imp-reason').fill('Atendimento de suporte E2E');
  await dlg.getByLabel('Somente leitura').check();
  await dlg.getByRole('button', { name: 'Entrar como escritório' }).click();
  await page.waitForURL(/\/app\//);
  await expect(page.getByText(`Você está acessando "${T.name}" como Super Admin (somente leitura)`)).toBeVisible();
  const csrf = (await ctx.cookies()).find((c) => c.name === 'orvya_csrf')?.value ?? '';
  const r = await ctx.request.post('/api/v1/contacts', { data: { kind: 'PERSON', name: 'Bloqueado' }, headers: { 'X-CSRF-Token': csrf } });
  expect(r.status()).toBe(403);
  expect(JSON.stringify(await r.json())).toContain('IMPERSONATION_READ_ONLY');
  // a sessão impersonada não acessa o painel
  expect((await ctx.request.get('/api/v1/superadmin/dashboard')).status()).toBe(404);
  await page.getByRole('button', { name: 'Voltar ao painel' }).click();
  await page.waitForURL(new RegExp(`/superadmin/tenants/${T.id}`));
  expect((await ctx.request.get('/api/v1/superadmin/dashboard')).status()).toBe(200);
  const audit = itemsOf(await (await ctx.request.get(`/api/v1/superadmin/tenants/${T.id}/audit`, { params: { action: 'tenant.impersonate' } })).json());
  const actions = audit.map((a: any) => a.action);
  expect(actions).toContain('tenant.impersonate.start');
  expect(actions).toContain('tenant.impersonate.stop');
  await ctx.close();
});

test('SA planos: criar (não público) pela UI, editar, excluir; plano com assinantes → 409 e arquivar', async () => {
  const p = sa.page;
  const code = `E2E30_${uid().toUpperCase().slice(0, 8)}`;
  await p.goto('/superadmin/plans/new');
  await p.locator('#pl-name').fill(`Plano ${code}`);
  await p.getByText('Detalhes comerciais e identificador', { exact: true }).click();
  await p.locator('#pl-code').fill(code);
  // Fora da página de planos: a situação substituiu a chave "Público".
  await p.getByLabel('Situação do plano').selectOption('INTERNAL');
  await p.getByLabel('Preço mensal', { exact: true }).fill('199,00');
  await p.getByRole('button', { name: 'Criar plano' }).first().click();
  await expect(p.getByText('Plano criado.')).toBeVisible();
  await expect(p).not.toHaveURL(/\/plans\/new$/);
  await expect(p).toHaveURL(/\/superadmin\/plans\/[a-z0-9]+$/);
  const planId = p.url().split('/plans/')[1];
  const pl = await sa.api.json(`/superadmin/plans/${planId}`);
  expect(pl.code).toBe(code);
  expect(pl.isPublic).toBe(false);
  // editar
  await p.locator('#pl-name').fill(`Plano ${code} editado`);
  await p.getByRole('button', { name: 'Salvar' }).first().click();
  await expect(p.getByText('Plano salvo.')).toBeVisible();
  expect((await sa.api.json(`/superadmin/plans/${planId}`)).name).toBe(`Plano ${code} editado`);
  // excluir pela lista
  await p.goto('/superadmin/plans');
  const row = p.locator('tr', { hasText: code });
  await row.hover();
  await row.getByRole('button', { name: 'Ações' }).click();
  await p.getByRole('menuitem', { name: 'Excluir' }).click();
  await p.getByRole('dialog').getByRole('button', { name: 'Excluir' }).click();
  await expect(p.locator('tr', { hasText: code })).toHaveCount(0);
  // plano com assinantes (SMART) não pode ser excluído
  const smart = (await sa.api.json('/superadmin/plans')).find((x: any) => x.code === 'SMART');
  const del = await sa.api.del(`/superadmin/plans/${smart.id}`);
  expect(del.status()).toBe(409);
});

test('SA-32 feature flag: override por escritório desliga o recurso só nele', async ({ browser }) => {
  const p = sa.page;
  await p.goto('/superadmin/feature-flags');
  await expect(p.getByRole('heading', { name: 'Recursos em teste' })).toBeVisible();
  const row = p.getByRole('row').filter({ has: p.locator('code', { hasText: /^CRM$/ }) });
  await row.hover();
  await row.getByRole('button', { name: 'Exceções por escritório' }).click();
  const dlg = p.getByRole('dialog');
  await dlg.getByLabel('Escritório').fill(T.name.slice(0, 20));
  await p.getByRole('option', { name: new RegExp(T.name) }).click();
  await dlg.getByLabel('Valor').selectOption('off');
  await dlg.getByRole('button', { name: 'Aplicar' }).click();
  await expect(dlg.getByText(T.name)).toBeVisible();
  const owner = await inTenant(browser, T.users.owner.email, T.id);
  expect((await owner.api.json('/auth/me')).features.kanban).toBe(false);
  await owner.page.goto('/app/workspace');
  await expect(owner.page.getByRole('navigation', { name: 'Menu principal' }).getByRole('link', { name: 'CRM', exact: true })).toHaveCount(0);
  // outro escritório (Silva) continua com kanban
  const silva = await as(browser, U.silva);
  expect((await silva.api.json('/auth/me')).features.kanban).toBe(true);
  await silva.ctx.close();
  // remove o override
  await sa.api.put(`/superadmin/feature-flags/kanban/tenants/${T.id}`, { enabled: null });
  expect((await owner.api.json('/auth/me')).features.kanban).toBe(true);
  await owner.ctx.close();
});

test('SA-25/26 excluir escritório: botão desabilitado até digitar o nome exato; exclui definitivamente e remove da lista', async ({ browser }) => {
  const t = await createTenant(sa.api, browser, { prefix: 'E2E30 SA del' });
  const p = sa.page;
  await p.goto(`/superadmin/tenants/${t.id}`);
  await p.getByRole('button', { name: 'Ações' }).click();
  await p.getByRole('menuitem', { name: 'Excluir' }).click();
  const dlg = p.getByRole('dialog');
  const btn = dlg.getByRole('button', { name: 'Excluir escritório' });
  await dlg.locator('#del-reason').fill('Exclusão de teste automatizado');
  await dlg.getByLabel('Excluir sem exportação prévia').check();
  await dlg.locator('#del-confirm').fill(t.name.toLowerCase());
  await expect(btn).toBeDisabled();
  const bad = await sa.api.del(`/superadmin/tenants/${t.id}`, { confirmName: t.name.toLowerCase(), reason: 'Exclusão de teste automatizado', skipExport: true });
  expect(bad.status()).toBe(422);
  await dlg.locator('#del-confirm').fill(t.name);
  await expect(btn).toBeEnabled();
  await btn.click();
  await expect(p.getByText(/Escritório excluído/).first()).toBeVisible();
  await p.goto(`/superadmin/tenants?includeDeleted=1&q=${encodeURIComponent(t.name)}`);
  await expect(p.getByRole('row').filter({ hasText: t.name })).toHaveCount(0);
  expect((await sa.api.post(`/superadmin/tenants/${t.id}/restore`)).status()).toBe(409);
  // titular perde acesso ao escritório excluído
  const owner = await as(browser, t.users.owner.email, NEW_PW);
  expect((await owner.api.post('/auth/switch-tenant', { tenantId: t.id })).status()).toBe(404);
  await owner.ctx.close();
});

test('SA auditoria lista as ações feitas (suspensão com diff before/after)', async () => {
  const p = sa.page;
  await p.goto(`/superadmin/audit?entity=Tenant&entityId=${T.id}`);
  await expect(p.getByRole('heading', { name: 'Histórico de alterações', exact: true })).toBeVisible();
  const row = p.locator('tr', { hasText: 'Escritório suspenso' }).first();
  await expect(row).toBeVisible();
  await row.hover();
  await row.getByRole('button', { name: 'Ver detalhes' }).click();
  const dlg = p.getByRole('dialog');
  await expect(dlg.getByText(/SUSPENDED/).first()).toBeVisible();
  const list = itemsOf(await sa.api.json('/superadmin/audit-logs', { entityId: T.id }));
  const acts = list.map((a: any) => a.action);
  for (const a of ['tenant.create', 'tenant.suspend', 'tenant.impersonate.start']) expect(acts).toContain(a);
});

test('SA-8 administrador padrão não pode ser alterado/removido e mantém acesso total', async () => {
  const admins = await sa.api.json('/superadmin/admins');
  const me = admins.find((a: any) => a.isPrimary);
  expect(me, 'Administrador padrão registrado no onboarding').toBeTruthy();
  const r1 = await sa.api.patch(`/superadmin/admins/${me.id}`, { role: 'SUPPORT' });
  expect(r1.status()).toBe(409);
  expect(JSON.stringify(await r1.json())).toContain('PRIMARY_SUPER_ADMIN_PROTECTED');
  const r2 = await sa.api.del(`/superadmin/admins/${me.id}`);
  expect(r2.status()).toBe(409);
  const r3 = await sa.api.patch(`/superadmin/admins/${me.id}`, { role: 'SUPER_ADMIN', platformAreas: ['CLIENTS'] });
  expect(r3.status()).toBe(409);
  const p = sa.page;
  await p.goto('/superadmin/admins');
  const row = p.locator('tr', { hasText: me.email });
  await expect(row.getByText('Padrão · protegido')).toBeVisible();
  await expect(row.getByText('Acesso total')).toBeVisible();
  await expect(row.getByRole('button', { name: 'Remover' })).toHaveCount(0);
  await expect(row.getByRole('button', { name: 'Editar acesso' })).toHaveCount(0);
  expect((await sa.api.json('/superadmin/admins')).find((a: any) => a.id === me.id).platformRole).toBe('SUPER_ADMIN');
});

test('SA logout com falha preserva a sessão e informa o erro', async ({ browser }) => {
  const ctx = await browser.newContext({ storageState: await sa.ctx.storageState(), baseURL: BASE });
  const page = await ctx.newPage();
  try {
    await page.goto('/superadmin');
    await ctx.route('**/api/v1/auth/logout', route => route.fulfill({ status: 503, json: { error: { code: 'UPSTREAM_ERROR', message: 'Falha controlada ao encerrar sessão.' } } }));
    await page.getByRole('button', { name: 'Super Admin Demo', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Sair', exact: true }).click();
    await expect(page.locator('[data-sonner-toast]').filter({ hasText: 'Falha controlada ao encerrar sessão.' })).toBeVisible();
    await expect(page).toHaveURL(/\/superadmin$/);
    expect((await ctx.request.get('/api/v1/auth/me')).status()).toBe(200);
  } finally { await ctx.close(); }
});
