import { expect, test, type Page } from '@playwright/test';
import { seedCsrfCookie } from './helpers';

test.beforeEach(async ({ context, baseURL }) => { await seedCsrfCookie(context, baseURL); });

// Respostas sintéticas para validar o ciclo de busca e importação na interface.
const CNJ = '0037842-56.2025.8.16.0021';
const me = {
  sessionKind: 'APP', user: { id: 'search-user', name: 'Usuário de teste', email: 'search@example.test', hasPhoto: false, platformRole: 'NONE', platformAreas: [], isPrimarySuperAdmin: false },
  tenant: { id: 'search-tenant', name: 'Escritório', status: 'ACTIVE', readOnly: false, subscriptionStatus: 'ACTIVE', trialEndsAt: null, trialDaysLeft: null },
  membership: { userId: 'search-user', profile: 'COORDINATOR', isAdmin: true, canAccessFinancial: true, canAccessHonoraries: true, teamIds: [] },
  memberships: [], impersonation: null, plan: null, features: { lawsuitSearch: true },
  preferences: { timezone: 'America/Sao_Paulo', notificationPrefs: {}, widgetsConfig: {}, helpTipsSeen: [], onboardingState: {}, icalToken: '' },
};
const record = (status = 'QUEUED') => ({
  id: 'saved-search', mode: 'CNJ', status, cnjNumber: CNJ.replace(/\D/g, ''), cnjFormatted: CNJ,
  oabNumber: null, oabUf: null, court: null, matterId: null, matterTitle: null,
  result: [] as Record<string, unknown>[], resultCount: 0, resultNextCursor: null as string | null,
  createdAt: '2026-10-29T12:00:00Z', errorMessage: null as string | null,
});
const result = (index: number) => ({
  resultIndex: index, cnjNumber: CNJ.replace(/\D/g, ''), cnjFormatted: CNJ,
  title: `Processo encontrado ${index + 1}`, actionType: 'Procedimento Comum Cível', courtBranch: 'TJPR', courtForum: '', distributedAt: '2025-03-10',
  provenance: { source: 'ODJUD', system: 'DataJud', complete: false, collectedAt: '2026-10-29T12:00:00Z' },
});

async function mockSearch(page: Page, state: { current: ReturnType<typeof record>; created: number; imported: number[]; hold?: Promise<void>; monitoring?: boolean[] }) {
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace('/api/v1', '');
    if (path === '/lawsuit-monitors' && request.method() === 'POST') {
      state.created++;
      await state.hold;
      return route.fulfill({ status: 202, json: { items: [state.current], creditsUsed: 0 } });
    }
    if (path === '/lawsuit-monitors/saved-search/retry') {
      state.current = record('QUEUED');
      return route.fulfill({ status: 202, json: state.current });
    }
    if (path === '/lawsuit-monitors/saved-search/import') {
      state.imported.push(request.postDataJSON().resultIndex);
      state.monitoring?.push(request.postDataJSON().monitor);
      return route.fulfill({ json: { id: 'imported-process', created: true, movements: 62, monitoring: false } });
    }
    const json = path === '/auth/me' ? me
      : path === '/lawsuit-monitors/quota' ? { limit: 500, used: 0, active: 0, suspended: 0, available: 500, remaining: 500, provider: 'tribunais-cnj' }
      : path === '/lawsuit-monitors/catalog' ? { version: 'fixture', checkedAt: '2026-10-31T12:00:00Z', items: [] }
      : path === '/lawsuit-monitors' ? { items: [state.current], total: 1, nextCursor: null }
      : path === '/lawsuit-monitors/saved-search' ? url.searchParams.get('cursor') ? { ...state.current, result: [result(30)], resultNextCursor: null } : state.current
      : path === '/contacts' ? { items: [], total: 0, nextCursor: null }
      : path === '/alerts/counts' ? { unread: 0 }
      : [];
    return route.fulfill({ json });
  });
}

test('busca continua após sair, fechar e reabrir; resultado parcial salvo pode ser importado', async ({ page }, info) => {
  const state = { current: record(), created: 0, imported: [] as number[] };
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await mockSearch(page, state);
  await page.goto('/app/lawsuit-search/new?mode=CNJ');
  await page.getByRole('textbox', { name: 'Número do processo CNJ', exact: true }).fill(CNJ);
  await page.getByRole('button', { name: 'Buscar processos', exact: true }).click();
  await expect(page).toHaveURL(/lawsuit-search\/results/);
  await page.getByRole('button', { name: CNJ, exact: true }).click();
  const modal = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: CNJ, exact: true }) });
  await expect(modal.getByText('Busca em andamento', { exact: true })).toBeVisible();
  await modal.getByRole('button', { name: 'Fechar', exact: true }).last().click();
  await expect(modal).toBeHidden();
  await expect(page).not.toHaveURL(/search=saved-search/);
  await page.getByRole('navigation', { name: 'Menu principal', exact: true }).getByRole('link', { name: 'Contatos', exact: true }).click();
  await expect(page).toHaveURL(/\/app\/contacts/);
  state.current = { ...record('FOUND'), result: [result(0)], resultCount: 1 };
  await page.goto('/app/lawsuit-search/results?tab=individual');
  await page.getByRole('button', { name: CNJ, exact: true }).click();
  await expect(modal.getByText('Processo encontrado 1', { exact: true })).toBeVisible();
  await expect(modal.getByText(/Fonte: ODJUD.*DataJud.*dados parciais/)).toBeVisible();
  // Ações de linha do Table aparecem no hover/foco (padrão das listagens); o usuário passa pela linha antes de clicar.
  const importRow = modal.getByRole('row').filter({ has: page.getByRole('button', { name: 'Importar processo', exact: true }) });
  await importRow.hover();
  await importRow.getByRole('button', { name: 'Importar processo', exact: true }).click();
  await expect.poll(() => state.imported).toEqual([0]);
  expect(state.created).toBe(1);
  expect(errors).toEqual([]);
  await page.screenshot({ path: info.outputPath('persistent-search-result.png') });
});

test('falha pode ser reaberta e repetida; paginação preserva o índice absoluto da importação', async ({ page }) => {
  const state: { current: ReturnType<typeof record>; created: number; imported: number[] } = { current: { ...record('FAILED'), errorMessage: 'O tribunal não concluiu a validação de acesso à consulta.' }, created: 0, imported: [] };
  await mockSearch(page, state);
  await page.goto('/app/lawsuit-search/results?tab=individual&search=saved-search');
  const modal = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: CNJ, exact: true }) });
  await expect(modal.getByText(state.current.errorMessage!, { exact: true })).toBeVisible();
  await modal.getByRole('button', { name: 'Tentar novamente', exact: true }).click();
  await expect(modal.getByText('Busca em andamento', { exact: true })).toBeVisible();
  state.current = { ...record('FOUND'), result: [result(0)], resultCount: 31, resultNextCursor: 'page-2' };
  await expect(modal.getByText('Processo encontrado 1', { exact: true })).toBeVisible();
  await modal.getByRole('button', { name: 'Próxima página', exact: true }).click();
  const last = modal.getByRole('row').filter({ hasText: 'Processo encontrado 31' });
  await last.hover();
  await last.getByRole('button', { name: 'Importar processo', exact: true }).click();
  await expect.poll(() => state.imported).toEqual([30]);
});

test('resposta tardia de criação não força o usuário de volta à página de resultados', async ({ page }) => {
  let release!: () => void;
  const hold = new Promise<void>((resolve) => { release = resolve; });
  const state = { current: record(), created: 0, imported: [] as number[], hold };
  await mockSearch(page, state);
  await page.clock.install();
  await page.goto('/app/lawsuit-search/new?mode=CNJ');
  await page.getByRole('textbox', { name: 'Número do processo CNJ', exact: true }).fill(CNJ);
  await page.getByRole('button', { name: 'Buscar processos', exact: true }).click();
  await expect.poll(() => state.created).toBe(1);
  // Nos primeiros 15 s a saída fica bloqueada; depois o usuário pode sair e a solicitação segue no servidor.
  await page.clock.fastForward('00:16');
  await page.getByRole('navigation', { name: 'Menu principal', exact: true }).getByRole('link', { name: 'Contatos', exact: true }).click();
  await page.getByRole('dialog', { name: 'Sair durante a solicitação?', exact: true }).getByRole('button', { name: 'Descartar alterações', exact: true }).click();
  await expect(page).toHaveURL(/\/app\/contacts/);
  const response = page.waitForResponse((item) => item.url().endsWith('/api/v1/lawsuit-monitors') && item.request().method() === 'POST');
  release();
  await response;
  await expect(page.getByText(/1 busca\(s\) iniciada\(s\)/)).toBeVisible();
  await expect(page).toHaveURL(/\/app\/contacts/);
});

test('resultado no celular mantém a janela dentro da tela e a tabela pode rolar horizontalmente', async ({ page }, info) => {
  const state = { current: { ...record('FOUND'), result: [result(0)], resultCount: 1 }, created: 0, imported: [] as number[] };
  await mockSearch(page, state);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/app/lawsuit-search/results?tab=individual&search=saved-search');
  const modal = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: CNJ, exact: true }) });
  await expect(modal.getByText('Processo encontrado 1', { exact: true })).toBeVisible();
  const dialog = await page.getByRole('dialog', { name: CNJ, exact: true }).boundingBox();
  expect(dialog!.width).toBeLessThanOrEqual(390);
  // Abaixo de lg o Table compartilhado apresenta cada resultado como cartão (sem a largura mínima do antigo br-table):
  // os dados ficam inteiros dentro da janela, sem rolagem horizontal do corpo.
  const cnjCell = modal.getByRole('table').getByText(CNJ, { exact: true });
  await expect(cnjCell).toBeVisible();
  const cell = (await cnjCell.boundingBox())!;
  expect(cell.x).toBeGreaterThanOrEqual(dialog!.x);
  expect(cell.x + cell.width).toBeLessThanOrEqual(dialog!.x + dialog!.width + 1);
  const body = modal.locator('[data-slot="modal-body"]');
  expect(await body.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  await page.screenshot({ path: info.outputPath('persistent-search-mobile.png') });
});


test('importação por modalidade permite escolher monitoramento e informa falta de vaga', async ({ page }) => {
  const state = { current: { ...record('FOUND'), mode: 'MODALITY', result: [result(0)], resultCount: 1 }, created: 0, imported: [] as number[], monitoring: [] as boolean[] };
  await mockSearch(page, state);
  await page.goto('/app/lawsuit-search/results?tab=individual&search=saved-search');
  const modal = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: CNJ, exact: true }) });
  const monitor = modal.getByRole('checkbox', { name: 'Monitorar os processos importados (usa uma vaga por CNJ distinto)' });
  await expect(monitor).not.toBeChecked();
  await monitor.check();
  const row = modal.getByRole('row').filter({ has: page.getByRole('button', { name: 'Importar processo', exact: true }) });
  await row.hover();
  await row.getByRole('button', { name: 'Importar processo', exact: true }).click();
  await expect.poll(() => state.monitoring).toEqual([true]);
  await expect(page.getByText('Processo cadastrado sem monitoramento. Confira as vagas do plano e a situação do processo.', { exact: true })).toBeVisible();
});
