import { expect, test } from '@playwright/test';
import { login } from './ui-helpers';

test.skip(process.env.ORVYA_DEV_E2E !== '1', 'Validação contra os dados fictícios de desenvolvimento.');

test('Área de trabalho inclui os quatro tipos e usa as ações de cada atividade', async ({ page }, info) => {
  await login(page);
  const labels = { TASK: 'Tarefa', EVENT: 'Evento', DEADLINE: 'Prazo', HEARING: 'Audiência' } as const;
  const records: Record<string, any>[] = [];
  for (const type of Object.keys(labels)) {
    const result = await (await page.request.get(`/api/v1/activities?types=${type}&mine=true&limit=1`)).json();
    expect(result.items.length, type).toBeGreaterThan(0);
    records.push({ ...result.items[0], status: 'OPEN' });
  }
  const listResponse = await page.request.get('/api/v1/task-lists');
  const taskList = (await listResponse.json())[0];
  let query = new URLSearchParams();
  await page.route(/\/api\/v1\/activities\?/, (route) => {
    query = new URL(route.request().url()).searchParams;
    const items = query.has('taskListId') ? records.filter((record) => record.type === 'TASK') : records;
    return route.fulfill({ json: { items, nextCursor: null, total: items.length } });
  });
  await page.goto('/app/workspace');
  const activities = page.getByRole('region', { name: 'Atividades', exact: true });
  await expect(activities.getByRole('link', { name: records[0].title, exact: true })).toBeVisible();
  await expect(activities.getByRole('button', { name: 'Atividades de hoje', exact: true })).toHaveCount(0);
  await expect(activities.getByRole('button', { name: 'Ordenação', exact: true })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Estatísticas', exact: true })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Lembretes', exact: true })).toHaveCount(0);
  // Com atividades, adicionar fica só no botão do cabeçalho.
  await expect(page.getByRole('button', { name: 'Adicionar atividade', exact: true })).toHaveCount(0);
  expect(query.has('types')).toBe(false);
  expect(query.has('mine')).toBe(false);
  for (const record of records) {
    const row = page.locator('li').filter({ has: page.getByRole('link', { name: record.title, exact: true }) });
    await expect(row).toBeVisible();
    await expect(row.getByRole('img', { name: labels[record.type as keyof typeof labels], exact: true })).toHaveCount(0);
    await row.hover();
    await row.getByRole('button', { name: `Editar ${record.title}`, exact: true }).click();
    const edit = page.getByRole('dialog', { name: `Editar ${labels[record.type as keyof typeof labels].toLowerCase()}`, exact: true });
    await expect(edit).toBeVisible();
    await edit.getByRole('button', { name: 'Cancelar', exact: true }).click();
    await expect(edit).toHaveCount(0);
    await row.hover();
    await row.getByRole('button', { name: 'Reagendar', exact: true }).click();
    const calendar = page.getByRole('dialog', { name: 'Reagendar', exact: true });
    await calendar.hover();
    const actions = row.locator('.list-actions');
    await expect(actions).toHaveCSS('opacity', '1');
    await expect(actions).toHaveCSS('pointer-events', 'auto');
    // Como os dropdowns do Astrea: borda fina e 8 px de raio, sem seta apontando para o botão.
    await expect(calendar.locator('[data-slot="floating-panel-arrow"]')).toHaveCount(0);
    await expect(calendar).toHaveCSS('border-width', '1px');
    await expect(calendar).toHaveCSS('border-radius', '2px');
    const clock = calendar.getByLabel('Data e hora de início');
    if (['EVENT', 'HEARING'].includes(record.type) && !record.allDay) await expect(clock).toBeVisible();
    else await expect(clock).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Remover data', exact: true })).toHaveCount(0);
    await page.keyboard.press('Escape');
  }
  await page.getByRole('banner').getByRole('button', { name: 'Adicionar', exact: true }).click();
  for (const label of Object.values(labels)) await expect(page.getByRole('menuitem', { name: label, exact: true })).toBeVisible();
  await page.getByRole('menuitem', { name: 'Evento', exact: true }).click();
  const create = page.getByRole('dialog', { name: 'Adicionar evento', exact: true });
  await expect(create).toBeVisible();
  await create.getByRole('button', { name: 'Cancelar', exact: true }).click();

  const event = records.find((record) => record.type === 'EVENT')!;
  let completed = false;
  await page.route(`**/api/v1/activities/${event.id}/complete`, (route) => {
    completed = true;
    event.status = 'DONE';
    return route.fulfill({ json: {} });
  });
  const eventRow = page.locator('li').filter({ has: page.getByRole('link', { name: event.title, exact: true }) });
  await eventRow.hover();
  await eventRow.getByRole('button', { name: 'Concluir evento', exact: true }).click();
  await page.getByRole('dialog', { name: 'Concluir evento', exact: true }).getByRole('button', { name: 'Concluir', exact: true }).click();
  await expect.poll(() => completed).toBe(true);
  await expect(page.getByRole('button', { name: 'Concluídas (1)', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Concluídas (1)', exact: true }).click();
  await expect(eventRow.getByRole('button', { name: 'Reabrir evento', exact: true })).toBeAttached();

  await page.goto(`/app/workspace?list=${taskList.id}`);
  await expect.poll(() => query.get('types')).toBe('TASK');
  expect(query.get('taskListId')).toBe(taskList.id);
  await expect(page.getByRole('link', { name: event.title, exact: true })).toHaveCount(0);
  await page.goto('/app/workspace');
  await expect.poll(() => query.has('types')).toBe(false);
  await page.screenshot({ path: info.outputPath('workspace-all-activities.png') });
});

test('Resumo da Área de trabalho sempre visível, sempre com todos os responsáveis e sem filtro por pessoa', async ({ page }, info) => {
  await login(page);
  const me = await (await page.request.get('/api/v1/auth/me')).json();
  await page.addInitScript((id) => localStorage.setItem(`orvya:widget:${id}:activities`, '1'), me.user.id);
  await page.route('**/api/v1/auth/me', async (route) => {
    const response = await route.fetch();
    const current = await response.json();
    current.preferences = { ...current.preferences, widgetsConfig: { ...current.preferences?.widgetsConfig, showActivitiesWidget: false } };
    await route.fulfill({ response, json: current });
  });
  await page.goto('/app/workspace');
  const overview = page.getByRole('region', { name: 'Resumo da área de trabalho' });
  await expect(page.getByRole('heading', { name: /^(Bom dia|Boa tarde|Boa noite), /, level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: /^(Bom dia|Boa tarde|Boa noite), / })).toHaveCount(1);
  await expect(page.getByRole('heading', { name: 'Visão geral', exact: true })).toHaveCount(0);
  await expect(overview.getByRole('button', { name: /(?:Ocultar|Mostrar) resumo/ })).toHaveCount(0);
  for (const [card, icon] of [['Compromissos', 'calendar-alt'], ['Processos', 'folder']]) {
    await expect(overview.getByRole('region', { name: card, exact: true }).locator('[data-symbol="' + icon + '"] svg')).toBeVisible();
  }
  await expect(page.locator('[aria-label="Mini calendário"] button[data-date] [data-slot="button-label"]').first()).toHaveCSS('font-size', '14px');
  const metric = (label: string, block = 'Compromissos') => overview.getByRole('region', { name: block, exact: true }).getByText(label, { exact: true }).locator('xpath=following-sibling::strong');
  const compare = async () => {
    const summary = await (await page.request.get('/api/v1/workspace/summary')).json();
    await expect(metric('Hoje')).toHaveText(String(summary.commitments.today));
    await expect(metric('Atrasados')).toHaveText(String(summary.commitments.overdue));
    await expect(metric('Próximos 7 dias')).toHaveText(String(summary.commitments.next7Days));
  };
  // Sempre a visão completa (todos os responsáveis): não há filtro por pessoa.
  await compare();
  await expect(overview.getByRole('button', { name: /responsáveis/i })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('overview-summary.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('heading', { name: /^(Bom dia|Boa tarde|Boa noite), /, level: 1 })).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('Agenda em lista reutiliza as linhas e ações da Área de trabalho', async ({ page }, info) => {
  await login(page);
  const response = await page.request.get('/api/v1/activities?mine=true&types=EVENT&status=OPEN&limit=1');
  const activity = (await response.json()).items[0];
  expect(activity).toBeTruthy();
  const date = activity.dueDate.slice(0, 10);
  await page.goto(`/app/calendar?view=list&date=${date}`);
  const row = page.getByRole('listitem').filter({ has: page.locator(`a[href*="activity=${activity.id}"]`) });
  await expect(row).toBeVisible();
  await expect(row.getByRole('img', { name: 'Evento', exact: true })).toHaveCount(0);
  await expect(row.getByRole('img').first()).toBeVisible();
  await row.hover();
  await expect(row.getByRole('button', { name: 'Concluir evento', exact: true })).toBeVisible();
  await row.getByRole('button', { name: 'Editar', exact: true }).click();
  const edit = page.getByRole('dialog', { name: 'Editar evento', exact: true });
  await expect(edit).toBeVisible();
  await edit.getByRole('button', { name: 'Cancelar', exact: true }).click();
  await expect(edit).not.toBeVisible();
  await row.hover();
  await row.getByRole('button', { name: 'Reagendar', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Amanhã', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await row.getByRole('link', { name: activity.title, exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`activity=${activity.id}`));
  await expect(page).toHaveURL(/view=list/);
  await page.getByRole('dialog').filter({ hasText: activity.title }).getByRole('button', { name: 'Fechar', exact: true }).click();
  await expect(page.getByRole('dialog').filter({ hasText: activity.title })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('calendar-shared-activity-list.png') });
});
