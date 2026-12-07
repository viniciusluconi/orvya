import { expect, test, type Page } from '@playwright/test';
import { as, deleteTenant, pageTab, pickSection, PW, U, uid } from './30-helpers';

// Super Admin reformulado: menu, abas e filtros na URL, gavetas com foco e Escape,
// detalhe do escritório, permissões por área, acesso para atendimento, redirecionamentos das telas antigas e recursos
// removidos. Não chama serviços pagos.
test.describe.configure({ mode: 'serial' });

// O Atendimento entra com `features.support` do servidor (versão com o módulo de suporte pelo WhatsApp).
// Desde 01/12/2026 a Equipe Superadmin é uma aba de Configurações; desde 03/12/2026 Atividades fica no menu lateral.
const MENU = ['Painel', 'Contas e usuários', 'Aquisição', 'Atendimento', 'Amicus', 'E-mail', 'Planos', 'Cobranças', 'Integrações', 'Repositório', 'Atividades', 'Configurações'];

let sa: Awaited<ReturnType<typeof as>>;
let T: { id: string; name: string };
let member: { id: string; email: string };
const errors: string[] = [];

/** Abas das páginas: as `Tabs` do design system, numa lista de abas com o nome da página. */
const tab = (page: Page, section: string, name: RegExp | string) => pageTab(page, section, name);

/** Menu lateral (a partir de 1024 px): marca, busca, destinos e conta. Não há barra superior nessa largura. */
const sideMenu = (page: Page) => page.getByRole('complementary', { name: 'Menu do Super Admin' });

function watch(page: Page) {
  page.on('pageerror', (e) => errors.push(`${page.url()}: ${e.message}`));
}

test.beforeAll(async ({ browser }) => {
  test.setTimeout(600_000);
  sa = await as(browser, U.sa);
  watch(sa.page);
  // Dados próprios, sem convite por e-mail: o titular é um usuário de demonstração que já existe.
  member = (await sa.api.json('/superadmin/users', { q: U.silvaCollab })).data[0];
  const name = `E2E40 Escritório ${uid()}`;
  const res = await sa.api.post('/superadmin/tenants', {
    name, document: '', email: '', phone: '', planCode: 'PROFISSIONAL', cycle: 'MONTHLY', initialState: { mode: 'TRIAL', trialDays: 10 },
    owner: { mode: 'EXISTING', userId: member.id, email: member.email, name: null }, internalNotes: 'criado pela suíte E2E 40',
  });
  expect(res.status(), await res.text()).toBe(201);
  T = { id: (await res.json()).id, name };
});

test.afterAll(async () => {
  if (T) await deleteTenant(sa.api, T).catch(() => undefined);
  await sa?.ctx.close();
});

test('menu lateral com as áreas, busca, conta e painel sem itens removidos', async () => {
  const page = sa.page;
  await page.goto('/superadmin');
  await expect(page.getByRole('heading', { level: 1, name: 'Painel' })).toBeVisible();
  const nav = sideMenu(page);
  for (const item of MENU) await expect(nav.getByRole('link', { name: item, exact: true })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Equipe Superadmin', exact: true })).toHaveCount(0);
  // Conta no rodapé do menu: o nome acessível é o nome visível da pessoa (WCAG 2.5.3).
  const account = nav.locator('button[aria-haspopup="menu"]');
  await expect(account).toBeVisible();
  const { user } = await sa.api.json('/auth/me');
  await expect(account).toHaveAccessibleName(user.name);
  await expect(account).toContainText(user.name);
  await account.click();
  await expect(page.getByRole('menuitem', { name: 'Sair' })).toBeVisible();
  await page.keyboard.press('Escape');
  // A busca do menu abre a barra de comandos, que leva às páginas.
  await nav.getByRole('button', { name: /^Buscar…/ }).click();
  const command = page.getByRole('dialog', { name: 'Barra de comandos' });
  await command.getByRole('combobox', { name: 'Buscar ou ir para' }).fill('cupons');
  await expect(command.getByRole('option', { name: /^Planos/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(command).toHaveCount(0);
  for (const removed of ['Servidores', 'Docker', 'Terminal', 'Banco de dados', 'Recursos em teste', 'WhatsApp', 'Assinatura digital', 'Revisões por IA']) {
    await expect(page.getByRole('link', { name: removed, exact: true })).toHaveCount(0);
  }
  await expect(page.getByText(/em breve/i)).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Serviços' })).toBeVisible();
});

test('atendimento: lista, ajustes em gaveta e a integração WhatsApp com as três abas, sem chamar a Meta', async () => {
  const page = sa.page;
  await page.goto('/superadmin/support');
  await expect(page.getByRole('heading', { level: 1, name: 'Atendimento' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Conversas' })).toBeVisible();
  await page.getByRole('button', { name: 'Opções do atendimento' }).click();
  await page.getByRole('menuitem', { name: 'Ajustes do atendimento' }).click();
  const drawer = page.getByRole('dialog', { name: 'Ajustes do atendimento' });
  await expect(drawer.getByRole('textbox', { name: 'Horário da equipe' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);
  await page.getByRole('button', { name: 'Opções do atendimento' }).click();
  await page.getByRole('menuitem', { name: 'Configurar WhatsApp' }).click();
  await expect(page).toHaveURL(/support\/whatsapp$/);
  await page.goto('/superadmin/integrations/whatsapp?tab=connection');
  await expect(page).toHaveURL(/support\/whatsapp\?tab=connection$/);
  await expect(page.getByRole('heading', { level: 1, name: 'WhatsApp' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Credenciais da Meta' })).toBeVisible();
  await pageTab(page, 'Seções do WhatsApp', 'Modelos').click();
  await expect(page).toHaveURL(/tab=templates/);
});

test('contas: busca, filtro, ordenação e aba na URL e gaveta de criação com foco e Escape', async () => {
  const page = sa.page;
  await page.goto('/superadmin/accounts');
  await expect(page.getByRole('heading', { level: 1, name: 'Contas e usuários' })).toBeVisible();
  await page.getByPlaceholder(/Nome, CPF\/CNPJ/).fill(T.name);
  await expect(page).toHaveURL(/[?&]q=/);
  await expect(page.getByRole('link', { name: T.name })).toBeVisible();
  // Situação nas fichas acima da lista (fora do "Filtrar"), na URL: o escritório de teste está em teste grátis e não
  // aparece entre os suspensos.
  await pickSection(page, 'Situação', /^Em teste grátis/);
  await expect(page).toHaveURL(/[?&]status=TRIAL/);
  await expect(page.getByRole('link', { name: T.name })).toBeVisible();
  await pickSection(page, 'Situação', /^Suspensos/);
  await expect(page).toHaveURL(/[?&]status=SUSPENDED/);
  await expect(page.getByRole('link', { name: T.name })).toHaveCount(0);
  // "Limpar filtros" tira a busca e mantém a situação escolhida nas fichas; "Todas as situações" a tira.
  await page.getByRole('button', { name: 'Limpar filtros' }).first().click();
  await expect(page).not.toHaveURL(/[?&]q=/);
  await expect(page).toHaveURL(/[?&]status=SUSPENDED/);
  await pickSection(page, 'Situação', 'Todas as situações');
  await expect(page).not.toHaveURL(/[?&](status|q)=/);
  // Ordenação na URL, com a ordem anunciada no cabeçalho da coluna.
  const column = page.getByRole('columnheader', { name: /^Escritório/ });
  await column.getByRole('button').click();
  await expect(page).toHaveURL(/[?&]sort=name(:|%3A)asc/);
  await expect(column).toHaveAttribute('aria-sort', 'ascending');
  await column.getByRole('button').click();
  await expect(page).toHaveURL(/[?&]sort=name(:|%3A)desc/);
  await expect(column).toHaveAttribute('aria-sort', 'descending');
  await tab(page, 'Contas e usuários', /Usuários/).click();
  await expect(page).toHaveURL(/tab=users/);
  await expect(page).not.toHaveURL(/[?&]q=/);
  await page.goBack();
  await page.goto('/superadmin/accounts');
  await page.getByRole('button', { name: 'Adicionar escritório' }).click();
  await expect(page).toHaveURL(/new=office/);
  const drawer = page.getByRole('dialog', { name: 'Novo escritório' });
  await expect(drawer).toBeVisible();
  await expect.poll(() => drawer.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);
  await expect(page).not.toHaveURL(/new=office/);
});

test('detalhe do escritório com abas na URL e funcionalidades efetivas', async () => {
  const page = sa.page;
  await page.goto(`/superadmin/accounts/offices/${T.id}`);
  await expect(page.getByRole('heading', { level: 1, name: T.name })).toBeVisible();
  await tab(page, 'Seções do escritório', 'Membros').click();
  await expect(page).toHaveURL(/tab=members/);
  await tab(page, 'Seções do escritório', 'Plano e limites').click();
  await expect(page).toHaveURL(/tab=plan/);
  await page.goto(`/superadmin/tenants/${T.id}/users`);
  await expect(page).toHaveURL(new RegExp(`/superadmin/accounts/offices/${T.id}\\?tab=members`));
});

test('planos, cobranças, funcionalidades, repositório e integrações com dados reais', async () => {
  const page = sa.page;
  await page.goto('/superadmin/plans');
  await expect(page.getByRole('heading', { level: 1, name: 'Planos' })).toBeVisible();
  await tab(page, 'Planos', /Cupons/).click();
  await expect(page).toHaveURL(/tab=coupons/);

  await page.goto('/superadmin/billing');
  await expect(page.getByRole('heading', { level: 1, name: 'Cobranças' })).toBeVisible();
  await tab(page, 'Cobranças', /Conferência/).click();
  await expect(page).toHaveURL(/tab=reconciliation/);
  // As regras de cobrança têm aba própria; o endereço antigo (Inadimplência › Regras de cobrança) leva até ela.
  await page.goto('/superadmin/billing?tab=dunning&section=policy');
  await expect(page).toHaveURL(/\/superadmin\/billing\?tab=rules$/);
  await expect(page.getByRole('heading', { name: 'Cobrança automática' })).toBeVisible();

  await page.goto('/superadmin/features');
  await expect(page.getByRole('heading', { level: 1, name: 'Planos' })).toBeVisible();
  await expect(page.getByText('Busca automática de processos').first()).toBeVisible();
  await expect(page.getByRole('switch', { name: /Busca automática de processos no plano/ }).first()).toBeVisible();
  // As revisões por IA saíram (01/12/2026): o endereço antigo leva ao Repositório, que ficou só com o Git.
  await page.goto('/superadmin/reviews?tab=history');
  await expect(page).toHaveURL(/\/superadmin\/repository$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Repositório' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Alterações no código' })).toBeVisible();
  expect((await sa.api.get('/superadmin/reviews/catalog')).status()).toBe(404);

  await page.goto('/superadmin/integrations');
  await expect(page.getByRole('heading', { level: 1, name: 'Integrações' })).toBeVisible();
  for (const name of ['Asaas da plataforma', 'Cobranças dos escritórios', 'E-mail', 'Armazenamento', 'Login com Google', 'Buscas judiciais', 'Índices de cálculo']) {
    // Só os cartões da página: o menu lateral também tem o link "E-mail" (caixa da plataforma).
    await expect(page.getByRole('main').getByRole('link', { name: new RegExp(`^${name}`) })).toBeVisible();
  }
  // A Anthropic e a OpenAI saíram com a remoção da IA.
  for (const name of ['Anthropic', 'OpenAI']) await expect(page.getByRole('link', { name: new RegExp(`^${name}`) })).toHaveCount(0);
  for (const api of ['/superadmin/integrations/anthropic', '/superadmin/integrations/openai']) expect((await sa.api.get(api)).status(), api).toBe(404);
});

test('equipe, atividades e configurações', async () => {
  const page = sa.page;
  // A equipe é a aba Equipe Superadmin de Configurações; o endereço antigo leva até ela.
  await page.goto('/superadmin/team');
  await expect(page).toHaveURL(/\/superadmin\/settings\?tab=team/);
  // Na largura do computador, as abas das Configurações tomam o menu lateral e o título é o da aba aberta.
  await expect(page.getByRole('heading', { level: 1, name: 'Equipe Superadmin' })).toBeVisible();
  const settings = sideMenu(page).getByRole('navigation', { name: 'Configurações' });
  await expect(settings.getByRole('link', { name: 'Equipe Superadmin' })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByText(U.sa)).toBeVisible();
  await page.goto('/superadmin/activity?period=365d');
  await expect(page.getByRole('heading', { level: 1, name: 'Atividades' })).toBeVisible();
  await expect(page.locator('table tbody tr').first()).toBeVisible();
  // Paginação na URL: com mais de uma página, avançar muda ?page= e a tabela; voltar restaura.
  const total = (await sa.api.json('/superadmin/audit-logs', { from: new Date(Date.now() - 365 * 86400000).toISOString().slice(0, 10), to: new Date().toISOString().slice(0, 10), page: 1, pageSize: 30 })).total;
  const pager = page.getByRole('navigation', { name: 'Paginação' });
  if (total > 30) {
    const first = await page.locator('table tbody tr').first().textContent();
    await pager.getByRole('button', { name: 'Próxima página' }).click();
    await expect(page).toHaveURL(/[?&]page=2/);
    await expect.poll(() => page.locator('table tbody tr').first().textContent()).not.toBe(first);
    await pager.getByRole('button', { name: 'Página anterior' }).click();
    await expect(page).not.toHaveURL(/[?&]page=2/);
  } else {
    // Como nas listas do aplicativo, a paginação só aparece com mais de 30 itens.
    await expect(pager).toHaveCount(0);
  }
  await page.goto('/superadmin/settings?tab=communication');
  await expect(page.getByRole('heading', { level: 1, name: 'Comunicação' })).toBeVisible();
  await settings.getByRole('link', { name: 'Voltar' }).click();
  await expect(page).toHaveURL(/\/superadmin$/);
  await expect(sideMenu(page).getByRole('link', { name: 'Contas e usuários', exact: true })).toBeVisible();
});

test('telas antigas redirecionam e recursos removidos não existem', async () => {
  const page = sa.page;
  const redirects: [string, RegExp][] = [
    ['/superadmin/tenants', /\/superadmin\/accounts(\?|$)/],
    ['/superadmin/users', /\/superadmin\/accounts\?tab=users/],
    ['/superadmin/admins', /\/superadmin\/settings\?tab=team/],
    ['/superadmin/coupons', /\/superadmin\/plans\?tab=coupons/],
    ['/superadmin/invoices', /\/superadmin\/billing\?tab=invoices|\/superadmin\/billing$/],
    ['/superadmin/feature-flags', /\/superadmin\/plans\?tab=functions/],
    ['/superadmin/reviews', /\/superadmin\/repository$/],
    ['/superadmin/settings?tab=billing', /\/superadmin\/billing\?tab=rules$/],
    ['/superadmin/notices', /\/superadmin\/settings\?tab=communication/],
    ['/superadmin/audit', /\/superadmin\/activity/],
    ['/superadmin/api-buscas', /\/superadmin\/integrations\/courts/],
  ];
  for (const [from, to] of redirects) {
    await page.goto(from);
    await expect(page, from).toHaveURL(to);
  }
  for (const removed of ['/superadmin/ops/servers', '/superadmin/ops/cli', '/superadmin/database', '/superadmin/api-buscas/referencia']) {
    await page.goto(removed);
    await expect(page.getByText('Página não encontrada'), removed).toBeVisible();
  }
  for (const api of ['/superadmin/ops/servers', '/superadmin/database', '/superadmin/api-buscas/reference', '/superadmin/reviews', '/superadmin/ai-analysis']) {
    expect((await sa.api.get(api)).status(), api).toBe(404);
  }
  // O painel do sistema (troca de versão, recursos e ações) voltou ao Super Admin.
  expect((await sa.api.get('/superadmin/system')).status()).toBe(200);
});

test('administrador só de Cobrança vê só o que pode, também na API', async ({ browser }) => {
  const grant = await sa.api.post('/superadmin/admins', { email: member.email, role: 'SUPER_ADMIN', platformAreas: ['BILLING'] });
  expect(grant.status(), await grant.text()).toBe(201);
  try {
    const billing = await as(browser, member.email, PW, { fresh: true });
    watch(billing.page);
    await billing.page.goto('/superadmin');
    for (const visible of ['Painel', 'Planos', 'Cobranças']) await expect(billing.page.getByRole('link', { name: visible, exact: true }).first()).toBeVisible();
    for (const hidden of ['Contas e usuários', 'Atendimento', 'Funcionalidades', 'Repositório', 'Equipe Superadmin', 'Atividades']) await expect(billing.page.getByRole('link', { name: hidden, exact: true })).toHaveCount(0);
    for (const forbidden of ['/superadmin/accounts/stats', '/superadmin/integrations/github', '/superadmin/audit-logs', '/superadmin/support/conversations', '/superadmin/integrations/whatsapp']) {
      expect((await billing.api.get(forbidden)).status(), forbidden).toBe(403);
    }
    expect((await billing.api.get('/superadmin/billing/summary')).status()).toBe(200);
    await billing.ctx.close();
  } finally {
    await sa.api.del(`/superadmin/admins/${member.id}`);
  }
});

test('acesso para atendimento somente leitura a partir do detalhe e volta ao painel', async () => {
  const page = sa.page;
  await page.goto(`/superadmin/accounts/offices/${T.id}`);
  await page.getByRole('button', { name: 'Acessar para atendimento' }).click();
  const modal = page.getByRole('dialog', { name: new RegExp(`Entrar como`) });
  await expect(modal).toBeVisible();
  await modal.getByRole('button', { name: 'Entrar como escritório' }).click();
  await expect(page).toHaveURL(/\/app/);
  await expect(page.getByRole('button', { name: 'Voltar ao painel' })).toBeVisible();
  await page.getByRole('button', { name: 'Voltar ao painel' }).click();
  await expect(page).toHaveURL(/\/superadmin/);
  expect(errors, errors.join('\n')).toEqual([]);
});
