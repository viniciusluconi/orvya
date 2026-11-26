import { expect, test } from '@playwright/test';
import * as fs from 'node:fs';
import { addSuiteMember, applyFilter, as, BASE, createTenant, deleteTenant, inTenant, itemsOf, NEW_PW, pageTab, U, uid } from './30-helpers';

// SA — Painel Super Admin (doc 05 §8 e §9.2): guarda 404, painel, contas (busca/filtro/CSV/criação/suspensão/reativação),
// impersonação somente leitura, exclusão com digitação do nome, planos, exceção de funcionalidade por escritório,
// atividades e regra do último Super Admin.
test.describe.configure({ mode: 'serial' });

let sa: Awaited<ReturnType<typeof as>>;
let T: Awaited<ReturnType<typeof createTenant>>;
const created: { id: string; name: string }[] = [];
const plans: string[] = [];

test.beforeAll(async ({ browser }) => {
  test.setTimeout(600_000);
  sa = await as(browser, U.sa);
  T = await createTenant(sa.api, browser, { prefix: 'E2E30 SA' });
  created.push(T);
});
test.afterAll(async () => {
  // A exceção da funcionalidade fica na própria chave (não some com o escritório): remove se o SA-32 parou no meio.
  if (T) await sa.api.put(`/superadmin/feature-flags/publications/tenants/${T.id}`, { enabled: null }).catch(() => undefined);
  for (const t of created) await deleteTenant(sa.api, t).catch(() => undefined);
  // Plano criado pela UI: já excluído pelo próprio teste quando ele termina; aqui só se ele parar no meio.
  for (const id of plans) await sa.api.del(`/superadmin/plans/${id}`).catch(() => undefined);
  await sa?.ctx.close();
});

test('SA-11 usuário sem papel de plataforma recebe 404 em /superadmin (UI e API)', async ({ browser }) => {
  const s = await as(browser, U.silva);
  for (const p of ['/superadmin/dashboard', '/superadmin/tenants', '/superadmin/accounts/stats', '/superadmin/plans', '/superadmin/features']) expect((await s.api.get(p)).status(), p).toBe(404);
  await s.page.goto('/superadmin');
  await expect(s.page.getByText('Página não encontrada')).toBeVisible();
  await s.page.goto('/superadmin/accounts');
  await expect(s.page.getByText('Página não encontrada')).toBeVisible();
  await expect(s.page.getByRole('heading', { name: 'Contas e usuários' })).toHaveCount(0);
  await s.ctx.close();
});

test('SA painel da plataforma carrega com os cartões de serviços, integrações, sistema e atividade', async () => {
  const errors: string[] = [];
  sa.page.on('pageerror', (e) => errors.push(e.message));
  await sa.page.goto('/superadmin');
  await expect(sa.page.getByRole('heading', { level: 1, name: 'Painel' })).toBeVisible();
  for (const c of ['Serviços', 'Integrações', 'Sistema', 'Histórico de versões', 'Últimos erros']) await expect(sa.page.getByRole('heading', { name: c, exact: true })).toBeVisible();
  // Os indicadores comerciais e os cartões de pendências, de resumo comercial e de versão e manutenção saíram do
  // Painel; o cartão Sistema (área Operação) ficou no lugar do de versão e manutenção.
  await expect(sa.page.getByRole('region', { name: 'Indicadores' })).toHaveCount(0);
  for (const c of ['O que precisa de atenção', 'Resumo comercial', 'Versão e manutenção', 'Atividade recente']) await expect(sa.page.getByRole('heading', { name: c, exact: true })).toHaveCount(0);
  const d = await sa.api.json('/superadmin/dashboard');
  expect(d).toBeTruthy();
  expect(errors).toEqual([]);
});

test('SA contas: busca e filtro de situação na URL e EXPORTAR CSV com as linhas filtradas', async () => {
  const p = sa.page;
  await p.goto('/superadmin/accounts');
  await expect(p.getByRole('heading', { level: 1, name: 'Contas e usuários' })).toBeVisible();
  await expect(pageTab(p, 'Contas e usuários', /^Escritórios/)).toHaveAttribute('aria-selected', 'true');
  const search = p.getByPlaceholder(/Nome, CPF\/CNPJ/);
  await search.fill(T.name);
  await search.press('Enter');
  await expect(p).toHaveURL(/[?&]q=/);
  await expect(p.getByRole('link', { name: T.name })).toBeVisible();
  await expect(p.getByRole('link', { name: 'Silva & Associados' })).toHaveCount(0);
  // filtro de situação (no botão único "Filtrar") — "Ativos" exclui o escritório em teste grátis; "Em teste grátis" o mantém
  await applyFilter(p, 'Filtros dos escritórios', /^Ativos/);
  await expect(p).toHaveURL(/status=ACTIVE/);
  await expect(p.getByText('Nenhum escritório encontrado', { exact: true })).toBeVisible();
  await p.goto(`/superadmin/accounts?status=TRIAL&q=${encodeURIComponent(T.name)}`);
  await expect(p.getByRole('link', { name: T.name })).toBeVisible();
  const [dl] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Exportar CSV' }).click()]);
  const csv = fs.readFileSync((await dl.path())!, 'utf8');
  expect(csv.charCodeAt(0), 'BOM UTF-8').toBe(0xfeff);
  const lines = csv.slice(1).trim().split(/\r?\n/);
  expect(lines[0]).toContain(';');
  expect(lines.length, 'cabeçalho + 1 linha filtrada').toBe(2);
  expect(lines[1]).toContain(T.name);
});

test('SA-12/13 criar escritório pela gaveta (slug duplicado → erro no campo; criado em teste grátis)', async () => {
  const p = sa.page;
  const id = uid();
  const name = `E2E30 UI Escritório ${id}`;
  await p.goto('/superadmin/accounts');
  await p.getByRole('button', { name: 'Novo escritório' }).click();
  await expect(p).toHaveURL(/new=office/);
  const drawer = p.getByRole('dialog', { name: 'Novo escritório' });
  await drawer.locator('#t-name').fill(name);
  await drawer.getByLabel('E-mail do responsável', { exact: false }).fill(`e2e30-ui-${id}@e2e.test`);
  await drawer.getByLabel('Nome do responsável', { exact: false }).fill(`Titular UI ${id}`);
  await drawer.getByRole('combobox', { name: 'Plano', exact: false }).selectOption('PROFISSIONAL');
  // O identificador é opcional, fica nos dados adicionais e o servidor o gera quando vazio.
  await drawer.getByText('Dados adicionais e exceção do teste grátis', { exact: true }).click();
  const slug = drawer.getByLabel('Identificador dos links (opcional)', { exact: true });
  await expect(slug).toHaveValue('');
  await slug.fill('silva-associados');
  await drawer.getByRole('button', { name: 'Criar escritório' }).click();
  const taken = p.locator('[data-sonner-toast]').filter({ hasText: 'Este identificador já está em uso.' });
  await expect(p.getByText('Este identificador já está em uso.').first()).toBeVisible();
  // O aviso fica sobre o rodapé da gaveta (botão "Criar escritório"): fecha antes de enviar de novo.
  if (await taken.count()) await taken.locator('button[aria-label="Fechar aviso"]').click();
  await expect(taken).toHaveCount(0);
  await slug.fill(`e2e30-ui-${id}`);
  await drawer.getByRole('button', { name: 'Criar escritório' }).click();
  await expect(p).toHaveURL(/\/superadmin\/accounts\/offices\/[a-z0-9]+$/);
  await expect(p.getByRole('heading', { level: 1, name })).toBeVisible();
  await expect(p.locator('main').getByText('Em teste grátis', { exact: true }).first()).toBeVisible();
  const tid = new URL(p.url()).pathname.split('/').pop()!;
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
  await p.goto(`/superadmin/accounts/offices/${T.id}`);
  await p.getByRole('button', { name: 'Mais ações' }).click();
  await p.getByRole('menuitem', { name: 'Suspender' }).click();
  const dlg = p.getByRole('dialog', { name: 'Suspender escritório?' });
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
  await p.getByRole('button', { name: 'Mais ações' }).click();
  await p.getByRole('menuitem', { name: 'Reativar' }).click();
  await p.getByRole('dialog', { name: 'Reativar escritório?' }).getByRole('button', { name: 'Reativar' }).click();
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
  await page.goto(`/superadmin/accounts/offices/${T.id}`);
  await page.getByRole('button', { name: 'Acessar para atendimento', exact: true }).click();
  const dlg = page.getByRole('dialog', { name: `Entrar como "${T.name}"?` });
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
  // O retorno abre o detalhe do escritório (o endereço antigo redireciona para Contas e usuários).
  await page.waitForURL(new RegExp(`/superadmin/accounts/offices/${T.id}`));
  await expect(page.getByRole('heading', { level: 1, name: T.name })).toBeVisible();
  expect((await ctx.request.get('/api/v1/superadmin/dashboard')).status()).toBe(200);
  const audit = itemsOf(await (await ctx.request.get(`/api/v1/superadmin/tenants/${T.id}/audit`, { params: { action: 'tenant.impersonate' } })).json());
  const actions = audit.map((a: any) => a.action);
  expect(actions).toContain('tenant.impersonate.start');
  expect(actions).toContain('tenant.impersonate.stop');
  await ctx.close();
});

test('SA planos: criar (interno) pela gaveta, editar, excluir; plano com assinantes → 409', async () => {
  const p = sa.page;
  const code = `E2E30_${uid().toUpperCase().slice(0, 8)}`;
  await p.goto('/superadmin/plans');
  await p.getByRole('button', { name: 'Novo plano' }).click();
  await expect(p).toHaveURL(/[?&]edit=new/);
  const create = p.getByRole('dialog', { name: 'Novo plano' });
  await create.locator('#pl-name').fill(`Plano ${code}`);
  await create.getByText('Detalhes comerciais e identificador', { exact: true }).click();
  await create.locator('#pl-code').fill(code);
  // A situação substituiu a chave "Público": "Interno" fica fora da página de planos.
  await create.getByLabel('Situação do plano').selectOption('INTERNAL');
  await create.getByLabel('Preço mensal', { exact: true }).fill('199,00');
  await create.getByRole('button', { name: 'Criar plano' }).click();
  await expect(p.getByText('Plano criado.')).toBeVisible();
  // A gaveta continua aberta, agora editando o plano criado (`?edit=<id>`).
  await expect(p).not.toHaveURL(/edit=new/);
  await expect(p).toHaveURL(/\/superadmin\/plans\?edit=[a-z0-9]+$/);
  const planId = new URL(p.url()).searchParams.get('edit')!;
  plans.push(planId);
  const pl = await sa.api.json(`/superadmin/plans/${planId}`);
  expect(pl.code).toBe(code);
  expect(pl.isPublic).toBe(false);
  // editar
  const edit = p.getByRole('dialog', { name: /^Editar plano · / });
  await expect(edit.locator('#pl-name')).toHaveValue(`Plano ${code}`);
  await edit.locator('#pl-name').fill(`Plano ${code} editado`);
  await edit.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(p.getByText('Plano salvo.')).toBeVisible();
  expect((await sa.api.json(`/superadmin/plans/${planId}`)).name).toBe(`Plano ${code} editado`);
  await edit.getByRole('button', { name: 'Cancelar', exact: true }).click();
  await expect(edit).toHaveCount(0);
  await expect(p).not.toHaveURL(/edit=/);
  // excluir pela lista
  const row = p.locator('tr', { hasText: code });
  await row.getByRole('button', { name: 'Ações' }).click();
  await p.getByRole('menuitem', { name: 'Excluir' }).click();
  await p.getByRole('dialog', { name: /^Excluir o plano/ }).getByRole('button', { name: 'Excluir', exact: true }).click();
  await expect(p.locator('tr', { hasText: code })).toHaveCount(0);
  // plano com assinantes (PROFISSIONAL) não pode ser excluído
  const profissional = (await sa.api.json('/superadmin/plans')).find((x: any) => x.code === 'PROFISSIONAL');
  const del = await sa.api.del(`/superadmin/plans/${profissional.id}`);
  expect(del.status()).toBe(409);
});

test('SA-32 funcionalidade: exceção por escritório desliga o recurso só nele', async ({ browser }) => {
  const p = sa.page;
  await p.goto('/superadmin/features');
  await expect(p.getByRole('heading', { level: 1, name: 'Funcionalidades' })).toBeVisible();
  const row = p.getByRole('row').filter({ has: p.getByText('publications', { exact: true }) });
  await row.getByRole('button', { name: /escritório\(s\)$/ }).click();
  const drawer = p.getByRole('dialog', { name: 'Exceções · Publicações' });
  await drawer.getByRole('combobox', { name: 'Escritório' }).click();
  await p.getByRole('combobox', { name: 'Escritório' }).fill(T.name.slice(0, 20));
  await p.getByRole('option', { name: new RegExp(T.name) }).click();
  await drawer.getByRole('button', { name: 'Desligar só neste escritório' }).click();
  const exception = drawer.getByRole('listitem').filter({ hasText: T.name });
  await expect(exception).toContainText('Desligada só aqui');
  const owner = await inTenant(browser, T.users.owner.email, T.id);
  expect((await owner.api.json('/auth/me')).features.publications).toBe(false);
  await owner.page.goto('/app/workspace');
  await expect(owner.page.getByRole('navigation', { name: 'Menu principal' }).getByRole('link', { name: 'Publicações', exact: true })).toHaveCount(0);
  // outro escritório (Silva) continua com publicações
  const silva = await as(browser, U.silva);
  expect((await silva.api.json('/auth/me')).features.publications).toBe(true);
  await silva.ctx.close();
  // remove a exceção pela mesma gaveta
  await exception.getByRole('button', { name: 'Remover' }).click();
  await expect(exception).toHaveCount(0);
  expect((await owner.api.json('/auth/me')).features.publications).toBe(true);
  await owner.ctx.close();
});

test('SA-25/26 excluir escritório: botão desabilitado até digitar o nome exato; exclui definitivamente e remove da lista', async ({ browser }) => {
  const t = await createTenant(sa.api, browser, { prefix: 'E2E30 SA del' });
  created.push(t); // limpeza no afterAll só se o teste parar antes da exclusão
  const p = sa.page;
  await p.goto(`/superadmin/accounts/offices/${t.id}`);
  await p.getByRole('button', { name: 'Mais ações' }).click();
  await p.getByRole('menuitem', { name: 'Excluir escritório' }).click();
  const dlg = p.getByRole('dialog', { name: 'Excluir escritório?' });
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
  await expect(p).toHaveURL(/\/superadmin\/accounts(\?|$)/);
  // nem entre os excluídos: a exclusão é definitiva
  await p.goto(`/superadmin/accounts?status=deleted&q=${encodeURIComponent(t.name)}`);
  await expect(p.getByText('Nenhum escritório encontrado', { exact: true })).toBeVisible();
  await expect(p.getByRole('row').filter({ hasText: t.name })).toHaveCount(0);
  expect((await sa.api.post(`/superadmin/tenants/${t.id}/restore`)).status()).toBe(409);
  // titular perde acesso ao escritório excluído
  const owner = await as(browser, t.users.owner.email, NEW_PW);
  expect((await owner.api.post('/auth/switch-tenant', { tenantId: t.id })).status()).toBe(404);
  await owner.ctx.close();
});

test('SA atividades listam as ações feitas (suspensão com antes/depois)', async () => {
  const p = sa.page;
  await p.goto(`/superadmin/activity?entity=Tenant&entityId=${T.id}`);
  await expect(p.getByRole('heading', { level: 1, name: 'Atividades' })).toBeVisible();
  const row = p.getByRole('row', { name: 'Ver detalhes: Escritório suspenso' }).first();
  await expect(row).toBeVisible();
  await row.click();
  const dlg = p.getByRole('dialog', { name: 'Detalhes do evento' });
  await expect(dlg.getByText(/SUSPENDED/).first()).toBeVisible();
  const list = itemsOf(await sa.api.json('/superadmin/audit-logs', { entityId: T.id }));
  const acts = list.map((a: any) => a.action);
  for (const a of ['tenant.create', 'tenant.suspend', 'tenant.impersonate.start']) expect(acts).toContain(a);
});

test('SA-8 administrador padrão não pode ser alterado/removido e mantém acesso total', async () => {
  const admins = await sa.api.json('/superadmin/admins');
  const me = admins.find((a: any) => a.isPrimary);
  expect(me, 'Administrador padrão registrado na instalação').toBeTruthy();
  const r1 = await sa.api.patch(`/superadmin/admins/${me.id}`, { role: 'SUPPORT' });
  expect(r1.status()).toBe(409);
  expect(JSON.stringify(await r1.json())).toContain('PRIMARY_SUPER_ADMIN_PROTECTED');
  const r2 = await sa.api.del(`/superadmin/admins/${me.id}`);
  expect(r2.status()).toBe(409);
  const r3 = await sa.api.patch(`/superadmin/admins/${me.id}`, { role: 'SUPER_ADMIN', platformAreas: ['CLIENTS'] });
  expect(r3.status()).toBe(409);
  const p = sa.page;
  await p.goto('/superadmin/team');
  await expect(p.getByRole('heading', { level: 1, name: 'Equipe Superadmin' })).toBeVisible();
  const row = p.getByRole('row').filter({ hasText: me.email });
  await expect(row.getByText('Padrão · protegido')).toBeVisible();
  await expect(row.getByText(/acesso total/i)).toBeVisible();
  // Sem "Permissões" não há como editar nem revogar o acesso (as duas ações ficam na gaveta de permissões).
  await expect(row.getByRole('button', { name: 'Permissões' })).toHaveCount(0);
  await expect(row.getByRole('button', { name: 'Revogar acesso' })).toHaveCount(0);
  expect((await sa.api.json('/superadmin/admins')).find((a: any) => a.id === me.id).platformRole).toBe('SUPER_ADMIN');
});

test('SA logout com falha preserva a sessão e informa o erro', async ({ browser }) => {
  const ctx = await browser.newContext({ storageState: await sa.ctx.storageState(), baseURL: BASE });
  const page = await ctx.newPage();
  try {
    await page.goto('/superadmin');
    await ctx.route('**/api/v1/auth/logout', route => route.fulfill({ status: 503, json: { error: { code: 'UPSTREAM_ERROR', message: 'Falha controlada ao encerrar sessão.' } } }));
    // Botão da pessoa no cabeçalho (o mesmo do aplicativo): o nome acessível é o nome visível, ao lado da foto.
    await page.getByRole('banner').locator('button[aria-haspopup="menu"]').filter({ has: page.locator('[data-symbol="fa4-user-circle"]') }).click();
    await page.getByRole('menuitem', { name: 'Sair', exact: true }).click();
    await expect(page.locator('[data-sonner-toast]').filter({ hasText: 'Falha controlada ao encerrar sessão.' })).toBeVisible();
    await expect(page).toHaveURL(/\/superadmin$/);
    expect((await ctx.request.get('/api/v1/auth/me')).status()).toBe(200);
  } finally { await ctx.close(); }
});
