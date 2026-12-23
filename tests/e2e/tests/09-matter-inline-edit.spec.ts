import { expect, test, type Page } from '@playwright/test';
import { seedCsrfCookie, themeColor } from './helpers';

test.beforeEach(async ({ context, baseURL }) => { await seedCsrfCookie(context, baseURL); });

const me = {
  sessionKind: 'APP',
  user: {
    id: 'ui-user',
    name: 'Pessoa de demonstração',
    email: 'ui@example.test',
    hasPhoto: false,
    platformRole: 'NONE',
    platformAreas: [],
    isPrimarySuperAdmin: false,
  },
  tenant: {
    id: 'ui-tenant',
    name: 'Escritório de demonstração',
    status: 'ACTIVE',
    readOnly: false,
    subscriptionStatus: 'ACTIVE',
    trialEndsAt: null,
    trialDaysLeft: null,
  },
  membership: {
    userId: 'ui-user',
    profile: 'COORDINATOR',
    isAdmin: true,
    canAccessFinancial: true,
    canAccessHonoraries: true,
    teamIds: [],
  },
  memberships: [],
  impersonation: null,
  plan: null,
  features: { workflows: true },
  preferences: {
    timezone: 'America/Sao_Paulo',
    notificationPrefs: {},
    widgetsConfig: {},
    icalToken: '',
  },
};

/** Respostas controladas: o navegador não consulta nem altera registros reais. */
async function openMatter(page: Page) {
  const id = 'workspace-matter';
  let source = {
    matter: {
      id,
      title: 'Cliente de exemplo x Parte contrária',
      type: 'LAWSUIT',
      status: 'ACTIVE',
      recordNumber: '0010',
      version: 1,
      cnjNumber: '10001236420268260100',
      cnjFormatted: '1000123-64.2026.8.26.0100',
      instance: 'FIRST',
      courtId: 'court',
      court: { id: 'court', code: 'TJSP', name: 'Tribunal de Justiça de São Paulo' },
      courtDivision: '1ª',
      courtBranch: 'Vara Cível',
      courtForum: 'Foro Central',
      actionType: 'Cobrança',
      tribunalUrl: null,
      subject: 'Acompanhamento da ação de cobrança.',
      notes: 'Observação inicial',
      claimValue: null,
      convictionValue: '0.00',
      distributedAt: '2026-10-01',
      responsibleId: 'ui-user',
      responsibleName: 'Pessoa de demonstração',
      createdById: 'ui-user',
      createdByName: 'Pessoa de demonstração',
      createdAt: '2026-10-01T12:00:00Z',
      visibility: 'PUBLIC',
      teamId: null,
      team: null,
      isImportant: false,
      isMonitored: true,
      monitorStatus: null,
      instances: [],
      parentMatter: null,
      fromConsultation: null,
      clientNames: ['Cliente de exemplo'],
      parties: [
        {
          id: 'party',
          contactId: 'client',
          contactName: 'Cliente de exemplo',
          roleId: 'role',
          roleName: 'Autor',
          isClient: true,
          isMainClient: true,
        },
      ],
      permissions: { canEdit: true, canDelete: true },
    },
    movements: {
      total: 1,
      items: [
        {
          id: 'movement',
          matterId: id,
          responsibleName: null,
          permissions: { canEdit: false, canDelete: false },
          occurredAt: '2026-10-30T12:00:00Z',
          source: 'AUTOMATIC',
          contentHtml: '<p>Publicado despacho.</p>',
        },
      ],
    },
    nextActivities: { open: 0, done: 0, overdue: 0, canceled: 0, items: [] },
    documents: { total: 0, items: [] },
    consultations: { total: 0, items: [] },
    attachments: { parent: null, children: [] },
    instances: { items: [] },
    demands: {
      count: 0,
      items: [],
      totals: { original: '0.00', corrected: '0.00', provision: '0.00', correctedProvision: '0.00' },
      lastCorrectedAt: null,
    },
    honoraries: { billed: '0.00', toBill: '0.00', total: '0.00', count: 0 },
    expenses: { reimbursed: '0.00', toReimburse: '0.00', total: '0.00', count: 0 },
  };
  const writes: Record<string, unknown>[] = [];
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname.replace('/api/v1', '');
    if (path === `/matters/${id}` && route.request().method() === 'PUT') {
      const body = route.request().postDataJSON();
      writes.push(body);
      source = {
        ...source,
        matter: {
          ...source.matter,
          ...body,
          parties: source.matter.parties,
          version: source.matter.version + 1,
        },
      };
      return route.fulfill({ json: source.matter });
    }
    const json =
      path === '/auth/me'
        ? me
        : path === `/matters/${id}/overview`
          ? source
          : path === `/matters/${id}`
            ? source.matter
            : path === `/matters/${id}/demands`
              ? {
                  ...source.demands,
                  matter: { id, title: source.matter.title, type: 'LAWSUIT', canEdit: true },
                }
              : path === '/reference/demand-types'
                ? { economicIndexes: [], riskTypes: [] }
                : path.endsWith('/hearing-suggestions')
                  ? { items: [] }
                  : path.endsWith('/movements')
                  ? { ...source.movements, nextCursor: null }
                  : path === '/alerts/counts'
                    ? { unread: 0 }
                    : path === '/lookups/members'
                      ? [{ userId: 'ui-user', name: 'Pessoa de demonstração', status: 'ACTIVE' }]
                      : [
                            '/documents',
                            '/activities',
                            '/consultations',
                            '/honoraries',
                            '/expenses',
                          ].includes(path) || path.endsWith('/movements')
                        ? { items: [], total: 0, nextCursor: null }
                        : [];
    return route.fulfill({ json });
  });
  await page.goto(`/app/matters/${id}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(source.matter.title);
  return { id, source, writes };
}

for (const width of [390, 768, 1366]) {
  test(`processo: navegação e edição em painel preservam o contexto em ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const { source, writes } = await openMatter(page);
    const navigation = page.getByRole('navigation', { name: 'Seções do processo' });
    await page.screenshot({ path: `/tmp/orvya-processo-resumo-${width}.png`, fullPage: true });
    if (width < 768) await page.getByLabel('Área do processo', { exact: true }).selectOption('data');
    else {
      for (const name of ['Visão geral', 'Andamentos', 'Atividades', 'Documentos', 'Financeiro'])
        await expect(navigation.getByRole('link', { name, exact: true })).toBeVisible();
      const overview = navigation.getByRole('link', { name: 'Visão geral', exact: true });
      await overview.click();
      await expect(overview).toHaveAttribute('aria-current', 'page');
      // Aba atual do Astrea: sem fundo, em texto regular na cor do texto, com a borda inferior de 4 px no azul 400 acima
      // da linha de 1 px da barra.
      await expect(overview).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      await expect(overview).toHaveCSS('color', await themeColor(page, '--foreground'));
      await expect(overview).toHaveCSS('font-weight', '300');
      await expect(overview).toHaveCSS('border-bottom-width', '4px');
      await expect(overview).toHaveCSS('border-bottom-color', await themeColor(page, '--identity-primary-400'));
      await expect(overview).toHaveCSS('height', '44px');
      await expect(navigation).toHaveCSS('border-bottom-width', '1px');
      await expect(navigation).toHaveCSS('border-bottom-color', await themeColor(page, '--border'));
    }
    await expect(page).toHaveURL(/tab=data/);
    const edit = page.getByRole('button', { name: 'Editar assunto e observações', exact: true });
    await expect(edit).toHaveText('');
    await expect(edit.locator('[data-symbol="pen-to-square"]')).toBeVisible();
    await expect(edit).toHaveCSS('color', await themeColor(page, '--primary'));
    await edit.hover();
    await expect(edit).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(edit).toHaveCSS('color', await themeColor(page, '--identity-primary-500'));
    await edit.click();
    const panel = page.getByRole('dialog', { name: 'Editar assunto e observações' });
    await expect(panel).toBeVisible();
    await page.screenshot({ path: `/tmp/orvya-processo-edicao-${width}.png` });
    await expect(panel.getByLabel('Juízo')).toHaveCount(0);
    await expect(panel.getByRole('button', { name: 'Salvar alterações', exact: true })).toBeVisible();
    await panel.getByLabel('Observações', { exact: true }).fill('Observação descartada');
    await panel.getByRole('button', { name: 'Cancelar', exact: true }).click();
    await page.getByRole('button', { name: 'Continuar editando', exact: true }).click();
    await expect(panel.getByLabel('Observações', { exact: true })).toHaveValue('Observação descartada');
    await panel.getByRole('button', { name: 'Cancelar', exact: true }).click();
    await page.getByRole('button', { name: 'Descartar alterações', exact: true }).click();
    await expect(panel).not.toBeVisible();
    await expect(edit).toBeFocused();
    expect(writes).toHaveLength(0);

    await edit.click();
    await panel.getByLabel('Observações', { exact: true }).fill('Observação atualizada no painel');
    await panel.getByRole('button', { name: 'Salvar alterações', exact: true }).click();
    await expect(panel).not.toBeVisible();
    await expect(page.getByText('Observação atualizada no painel', { exact: true })).toBeVisible();
    expect(writes).toHaveLength(1);
    for (const key of [
      'responsibleId',
      'courtDivision',
      'courtBranch',
      'courtForum',
      'visibility',
      'teamId',
      'instance',
    ])
      expect(writes[0][key], key).toEqual((source.matter as Record<string, unknown>)[key]);
    await expect(page).toHaveURL(/tab=data/);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Dados processuais', exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)).toBe(false);
    await page.screenshot({ path: `/tmp/orvya-processo-refatorado-${width}.png`, fullPage: true });
  });
}

test('atividades carregam além da primeira página e preservam filtros na URL', async ({ page }) => {
  const { id } = await openMatter(page);
  const requests: URL[] = [];
  await page.route('**/api/v1/activities?*', (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get('matterId') !== id) return route.continue();
    requests.push(url);
    const cursor = url.searchParams.get('cursor');
    const offset = cursor ? Number(JSON.parse(Buffer.from(cursor, 'base64url').toString()).o) : 0;
    const limit = Number(url.searchParams.get('limit') ?? 30);
    const items = Array.from({ length: Math.min(limit, 105 - offset) }, (_, index) => ({
      id: `activity-${offset + index}`,
      title: `Atividade ${offset + index + 1}`,
      type: 'TASK',
      status: 'OPEN',
      priority: 0,
      version: 1,
      createdById: 'other',
      responsibleId: 'other',
      participantIds: [],
      dueDate: '2026-12-01',
      startAt: null,
      matter: null,
      permissions: { canEdit: false, canDelete: false, canComplete: false },
    }));
    return route.fulfill({
      json: {
        items,
        total: 105,
        nextCursor: offset + items.length < 105 ? String(offset + items.length) : null,
      },
    });
  });
  await page
    .getByRole('navigation', { name: 'Seções do processo' })
    .getByRole('link', { name: 'Atividades', exact: true })
    .click();
  await expect(page.getByText('Atividade 30', { exact: true })).toBeVisible();
  await expect(page.getByText('Atividade 31', { exact: true })).toHaveCount(0);
  for (let pageNumber = 0; pageNumber < 3; pageNumber++)
    await page.getByRole('button', { name: 'Próxima página', exact: true }).click();
  await expect(page.getByText('Atividade 105', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Próxima página', exact: true })).toBeDisabled();
  await page.getByLabel('Tipo de atividade', { exact: true }).selectOption('TASK');
  await expect(page).toHaveURL(/activityType=TASK/);
  await expect.poll(() => requests.at(-1)?.searchParams.get('types')).toBe('TASK');
  await page
    .getByRole('navigation', { name: 'Seções do processo' })
    .getByRole('link', { name: 'Visão geral', exact: true })
    .click();
  await page.goBack();
  await expect(page.getByLabel('Tipo de atividade', { exact: true })).toHaveValue('TASK');
});

test('erro ao carregar atividades oferece recuperação e não se apresenta como lista vazia', async ({
  page,
}) => {
  const { id } = await openMatter(page);
  await page.route('**/api/v1/activities?*', (route) =>
    new URL(route.request().url()).searchParams.get('matterId') === id
      ? route.fulfill({
          status: 500,
          json: { error: { code: 'HTTP_ERROR', message: 'Falha ao carregar atividades' } },
        })
      : route.continue(),
  );
  await page
    .getByRole('navigation', { name: 'Seções do processo' })
    .getByRole('link', { name: 'Atividades', exact: true })
    .click();
  await expect(page.getByRole('button', { name: /Tentar novamente/i })).toBeVisible({ timeout: 20000 });
  await expect(page.getByText('Nenhuma atividade encontrada', { exact: true })).toHaveCount(0);
});

test('áreas completas preservam o processo, diferenciam valor ausente e mantêm o acesso ao histórico', async ({
  page,
}) => {
  const { id } = await openMatter(page);
  const navigation = page.getByRole('navigation', { name: 'Seções do processo' });
  await navigation.getByRole('link', { name: 'Financeiro', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Valores cadastrais', exact: true })).toBeVisible();
  const values = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'Valores cadastrais', exact: true }) });
  await expect(values.getByText('Não informado', { exact: true })).toBeVisible();
  await expect(values.getByText(/0,00/)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Lançamentos do escritório', exact: true })).toBeVisible();
  for (const label of [
    'Valor original total',
    'Valor corrigido total',
    'Provisão original',
    'Honorários a faturar',
    'Despesas a reembolsar',
  ])
    await expect(page.getByText(label, { exact: true })).toHaveCount(0);
  await expect(page.getByText(/Matérias e pedidos do processo/)).toHaveCount(0);
  await expect(page.getByText(/Mostrando .* registro/)).toHaveCount(0);
  await page.screenshot({ path: '/tmp/orvya-processo-financeiro-1366.png', fullPage: true });
  await navigation.getByRole('link', { name: 'Documentos', exact: true }).click();
  await expect(page.getByText('Nenhum documento encontrado', { exact: true })).toBeVisible();
  await navigation.getByRole('link', { name: 'Andamentos', exact: true }).click();
  await expect(page.getByText('Publicado despacho.', { exact: true })).toBeVisible();
  // Uma única visualização: a tabela dos tribunais (Data | Movimento | Movimentado por).
  await expect(page.getByRole('table', { name: 'Andamentos do processo' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Linha do tempo', exact: true })).toHaveCount(0);
  await page.goto(`/app/matters/${id}/edit?tab=data`);
  await expect(page.getByRole('dialog', { name: 'Editar dados processuais' })).toBeVisible();
  await expect(page).toHaveURL(/tab=data/);
  await expect(page).not.toHaveURL(/edit=1/);
});

test('somente leitura oculta os comandos de edição em todas as áreas', async ({ page }) => {
  const { id } = await openMatter(page);
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({ json: { ...me, tenant: { ...me.tenant, readOnly: true } } }),
  );
  await page.goto(`/app/matters/${id}/edit?tab=data`);
  await expect(page.getByRole('heading', { name: 'Dados processuais', exact: true })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: /Editar|Gerenciar partes|Adicionar ao processo/ }),
  ).toHaveCount(0);
  await page
    .getByRole('navigation', { name: 'Seções do processo' })
    .getByRole('link', { name: 'Financeiro', exact: true })
    .click();
  await expect(page.getByRole('heading', { name: 'Valores cadastrais', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /Editar|Adicionar valor|Atualizar valores/ })).toHaveCount(0);
});

test('financeiro compacto mantém tabelas e ações em celular sem cartões de totais', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await openMatter(page);
  await page.getByLabel('Área do processo', { exact: true }).selectOption('financial');
  // Sem a barra de abas (a área vem da lista), o título da seção aberta abre o menu das seções do financeiro.
  const openSection = async (name: string) => {
    await page.getByRole('button', { name: /^Seções do financeiro do processo/ }).click();
    await page.getByRole('menuitem', { name, exact: true }).click();
  };
  await openSection('Valores do processo');
  await expect(page.getByRole('button', { name: 'Adicionar valor', exact: true })).toBeVisible();
  await openSection('Lançamentos do escritório');
  await expect(
    page.getByRole('button', { name: 'Seções do financeiro do processo: Lançamentos do escritório', exact: true }),
  ).toBeVisible();
  for (const label of [
    'Valor original total',
    'Valor corrigido total',
    'Provisão original',
    'Honorários a faturar',
    'Despesas a reembolsar',
  ])
    await expect(page.getByText(label, { exact: true })).toHaveCount(0);
  await expect(page.getByText(/Matérias e pedidos do processo/)).toHaveCount(0);
  await expect(page.getByText(/Mostrando .* registro/)).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)).toBe(false);
  await page.screenshot({ path: '/tmp/orvya-processo-financeiro-390.png', fullPage: true });
});

test('ícones da navegação e botão de copiar usam as proporções ajustadas', async ({ page }) => {
  const { id } = await openMatter(page);
  const navigation = page.getByRole('navigation', { name: 'Seções do processo' });
  for (const name of ['Andamentos', 'Documentos', 'Atividades']) await navigation.getByRole('link', { name, exact: true }).click();
  await page.reload();
  await expect(page).toHaveURL(new RegExp(`/app/matters/${id}.*tab=activities`));
  const copy = page.getByRole('button', { name: 'Copiar número CNJ', exact: true });
  await expect(copy).toHaveCSS('width', '16px');
  await expect(copy).toHaveCSS('height', '16px');
  await expect(copy.locator('[data-symbol="copy"]')).toHaveCSS('width', '16px');
  await expect(copy.locator('[data-symbol="copy"]')).toHaveCSS('height', '16px');
  // O caminho vem da rota (Área de trabalho > Processos > Processo), não do histórico da sessão.
  const separators = page.locator('[data-slot="breadcrumb"] li[role="presentation"] [data-symbol]');
  await expect(separators).toHaveCount(2);
  for (const icon of await separators.all()) {
    await expect(icon).toHaveCSS('width', '16px');
    await expect(icon).toHaveCSS('height', '16px');
  }
  await page.screenshot({ path: '/tmp/orvya-processo-atividades-icones.png', fullPage: true });
});
