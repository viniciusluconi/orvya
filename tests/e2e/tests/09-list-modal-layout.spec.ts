import { expect, test } from '@playwright/test';
import { seedCsrfCookie, themeColor } from './helpers';

test.beforeEach(async ({ context, baseURL }) => { await seedCsrfCookie(context, baseURL); });

const activity = {
  id: 'layout-activity', type: 'TASK', title: 'Revisar cálculo de liquidação', description: 'Verificar documentos anexados e alinhar com o responsável.',
  status: 'OPEN', priority: 0, responsibleId: 'ui-user', createdById: 'ui-user', participantIds: ['colleague'],
  startAt: null, endAt: null, allDay: false, dueDate: '2026-10-30', location: 'Fórum Regional de Pinheiros', modality: 'VIRTUAL',
  courthouse: null, courtRoom: null, alertAmount: null, alertUnit: null, externalEmails: [],
  taskListId: null, matterId: 'matter', consultationId: null, parentActivityId: null,
  recurrenceRule: null, recurrenceUntil: null, recurrenceParentId: null, completedAt: null,
  version: 1, createdAt: '2026-10-28T12:00:00Z', updatedAt: '2026-10-28T12:00:00Z', overdue: false, commentCount: 0, checklistCount: 0,
  matter: { id: 'matter', title: 'Metalúrgica Aço Forte S.A. x Thiago Vieira Rocha', type: 'LAWSUIT', cnjNumber: null },
  consultation: null, permissions: { canEdit: true, canDelete: true, canComplete: true },
  breadcrumbs: [{ id: 'matter', title: 'Metalúrgica Aço Forte S.A. x Thiago Vieira Rocha', type: 'LAWSUIT' }], checklists: [], children: [], seriesId: null,
};
const me = {
  sessionKind: 'APP', user: { id: 'ui-user', name: 'Revisão da interface', email: 'ui@example.test', hasPhoto: false, platformRole: 'NONE', platformAreas: [], isPrimarySuperAdmin: false },
  tenant: { id: 'ui-tenant', name: 'Escritório', status: 'ACTIVE', readOnly: false, subscriptionStatus: 'ACTIVE', trialEndsAt: null, trialDaysLeft: null },
  membership: { userId: 'ui-user', profile: 'COORDINATOR', isAdmin: true, canAccessFinancial: true, canAccessHonoraries: true, teamIds: [] },
  memberships: [], impersonation: null, plan: null, features: {},
  preferences: { timezone: 'America/Sao_Paulo', notificationPrefs: {}, widgetsConfig: {}, icalToken: '' },
};

for (const width of [390, 1366]) {
  test(`atividades: controles, conclusão circular e modal organizado em ${width}px`, async ({ page }, info) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    let record = { ...activity };
    let failCompletion = false;
    await page.route('**/api/v1/**', (route) => {
      const path = new URL(route.request().url()).pathname.replace('/api/v1', '');
      if (path.endsWith('/quick') && route.request().method() === 'PATCH') record = { ...record, ...route.request().postDataJSON(), version: record.version + 1 };
      if (path.endsWith('/complete') && route.request().method() === 'POST') {
        if (failCompletion) return route.fulfill({ status: 500, json: { error: { message: 'Não foi possível concluir esta atividade.', code: 'INTERNAL_ERROR' } } });
        record = { ...record, status: 'DONE', version: record.version + 1 };
      }
      if (path.endsWith('/reopen') && route.request().method() === 'POST') record = { ...record, status: 'OPEN', version: record.version + 1 };
      const json = path === '/auth/me' ? me
        : path === '/lawsuit-monitors' ? { items: [] }
        : path === '/lawsuit-monitors/welcome-oab' ? { search: null }
        : path === '/activities/layout-activity' || path.endsWith('/quick') || path.endsWith('/complete') || path.endsWith('/reopen') ? record
        : path === '/activities' ? { items: [record], total: 1, nextCursor: null }
        : path === '/workspace/summary' ? { commitments: {}, matters: {} }
        : path === '/dashboards/my-activities' ? { concluded: 0, overdue: 0, open: 1 }
        : path === '/lookups/members' ? [{ userId: 'ui-user', name: 'Revisão da interface', status: 'ACTIVE' }, { userId: 'colleague', name: 'Bruno Reis', status: 'ACTIVE' }]
        : path === '/alerts/counts' ? { unread: 0 }
        : [];
      return route.fulfill({ json });
    });
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/app/workspace');
    await expect(page.getByRole('button', { name: 'Adicionar atividade', exact: true })).toHaveCount(0);
    const completion = page.getByRole('button', { name: 'Concluir tarefa', exact: true });
    await expect(completion).toBeVisible();
    await expect(completion).toHaveCSS('width', '28px');
    await expect(completion).toHaveCSS('height', '28px');
    const indicator = completion.locator('[data-activity-completion]');
    await expect(indicator).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(indicator).toHaveCSS('border-top-color', await themeColor(page, '--muted-foreground'));
    await expect(indicator).toHaveCSS('border-radius', /^(9999|3\.3\d+e\+07)px$/);
    await expect(indicator).toHaveCSS('width', '16px');
    await expect(indicator).toHaveCSS('height', '16px');
    const row = completion.locator('xpath=ancestor::li[1]');
    await row.hover();
    const actions = row.locator('.list-actions button');
    await expect(actions).toHaveCount(3);
    for (const button of await actions.all()) {
      await expect(button).toHaveCSS('width', '28px');
      await expect(button).toHaveCSS('height', '28px');
      const glyph = (await button.locator('svg path').boundingBox())!;
      expect(Math.max(glyph.width, glyph.height)).toBeGreaterThanOrEqual(15);
      expect(Math.max(glyph.width, glyph.height)).toBeLessThanOrEqual(17);
    }
    await row.getByRole('link', { name: activity.title, exact: true }).click();
    const modal = page.getByRole('dialog', { name: `Tarefa: ${activity.title}`, exact: true });
    await expect(modal).toBeVisible();
    const heading = modal.getByRole('heading', { name: activity.title, exact: true });
    const close = modal.getByRole('button', { name: 'Fechar', exact: true });
    await expect(heading).toBeVisible();
    const status = modal.getByText('A concluir', { exact: true });
    const creator = modal.getByText('Criado por', { exact: true }).locator('+ span');
    const fontSize = await creator.evaluate(element => getComputedStyle(element).fontSize);
    await expect(status).toHaveCSS('font-size', fontSize);
    await expect(status).toHaveCSS('text-transform', 'none');
    await expect(status).toHaveCSS('font-weight', '300');
    await expect(status).toHaveCSS('outline-style', 'none');
    const dateButton = modal.getByRole('button', { name: /^Reagendar: .+/ });
    const borderRadius = await dateButton.evaluate(element => getComputedStyle(element).borderRadius);
    await expect(dateButton.locator('[data-symbol="calendar-alt"]')).toBeVisible();
    await expect(dateButton.locator('[data-symbol="angle-down"]:last-child')).toBeVisible();
    for (const button of [
      dateButton,
      modal.getByRole('button', { name: 'Responsável: Revisão da interface', exact: true }),
      modal.getByRole('button', { name: /^sem prioridade$/i }),
    ]) {
      await expect(button).toHaveCSS('border-radius', borderRadius);
      await expect(button).toHaveCSS('font-size', fontSize);
      await expect(button).toHaveCSS('text-transform', 'none');
      await expect(button).toHaveCSS('font-weight', '300');
      await expect(button).toHaveCSS('outline-style', 'solid');
    }
    await expect(modal.locator('[data-slot="avatar"]')).toHaveCount(0);
    const header = modal.locator('[data-slot="dialog-header"]');
    const headerBox = (await header.boundingBox())!;
    const closeBox = (await close.boundingBox())!;
    expect(closeBox.y).toBeGreaterThanOrEqual(headerBox.y);
    expect(closeBox.y + closeBox.height).toBeLessThanOrEqual(headerBox.y + headerBox.height);
    const footer = modal.getByRole('toolbar', { name: 'Ações da atividade' });
    await expect(footer.getByRole('button', { name: 'Concluir', exact: true })).toBeVisible();
    expect(await modal.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath(`activity-${width}.png`) });
    const priority = modal.getByRole('button').filter({ has: page.locator('[data-priority]') });
    const flag = priority.locator('[data-priority]');
    // A prioridade é o ponto de exclamação, na cor do nível.
    const flagIcon = flag.locator('[data-symbol="exclamation"]');
    await expect(flagIcon).toHaveCSS('color', await themeColor(page, '--muted-foreground'));
    await priority.click();
    await expect(page.getByRole('menuitem', { name: 'Baixa', exact: true }).locator('[data-symbol="exclamation"]')).toHaveCSS('color', await themeColor(page, '--primary-text'));
    await page.getByRole('menuitem', { name: 'Alta', exact: true }).click();
    await expect(flag).toHaveAttribute('data-priority', '3');
    await expect(flagIcon).toHaveCSS('color', await themeColor(page, '--destructive'));
    await priority.click();
    await page.getByRole('menuitem', { name: 'Média', exact: true }).click();
    await expect(flag).toHaveAttribute('data-priority', '2');
    await expect(flagIcon).toHaveCSS('color', await themeColor(page, '--priority-gold'));
    await close.click();
    await expect(modal).not.toBeVisible();
    await expect(completion).toHaveCSS('cursor', 'pointer');
    const askCompletion = page.getByRole('dialog', { name: 'Concluir tarefa', exact: true });
    await completion.click();
    await askCompletion.getByRole('button', { name: 'Concluir', exact: true }).click();
    await expect(askCompletion).not.toBeVisible();
    await expect(row).toHaveAttribute('data-completion', 'checking');
    await expect(indicator).toHaveAttribute('data-activity-completion', 'DONE');
    await expect(row.locator('.activity-title-text')).toHaveCSS('animation-name', 'activity-title-complete');
    await expect(row).toBeHidden();
    await page.getByRole('button', { name: 'Concluídas (1)', exact: true }).click();
    const reopen = page.getByRole('button', { name: 'Marcar como não concluída', exact: true });
    await expect(reopen).toHaveAttribute('aria-pressed', 'true');
    await reopen.hover();
    await expect(reopen.locator('[data-activity-completion]')).toHaveCSS('background-color', await themeColor(page, '--success'));
    const doneRow = reopen.locator('xpath=ancestor::li[1]');
    await reopen.click();
    await page.getByRole('dialog', { name: 'Deseja reabrir esta tarefa?', exact: true }).getByRole('button', { name: 'Reabrir', exact: true }).click();
    await expect(doneRow.locator('.activity-title-text')).toHaveCSS('animation-name', 'activity-title-reopen');
    await expect(doneRow).toBeHidden();
    await expect(completion).toBeVisible();
    await expect(indicator).toHaveAttribute('data-activity-completion', 'OPEN');
    failCompletion = true;
    await completion.click();
    await askCompletion.getByRole('button', { name: 'Concluir', exact: true }).click();
    // A falha fica no diálogo, que preserva o resultado informado; a linha continua aberta.
    await expect(askCompletion.getByText(/^Não foi possível concluir esta atividade\./)).toBeVisible();
    await askCompletion.getByRole('button', { name: 'Cancelar', exact: true }).click();
    await expect(askCompletion).not.toBeVisible();
    await expect(completion).toBeEnabled();
    await expect(row).not.toHaveAttribute('data-completion');
    expect(errors).toEqual([]);
  });
}

for (const width of [390, 1366]) {
  test(`Agenda em lista usa a organização e as divisórias da Área de trabalho em ${width}px`, async ({ page }) => {
    await page.route('**/api/v1/**', (route) => {
      const path = new URL(route.request().url()).pathname.replace('/api/v1', '');
      if (path === '/lawsuit-monitors') return route.fulfill({ json: { items: [] } });
      return route.fulfill({ json: path === '/auth/me' ? me : path === '/activities' ? { items: [activity], nextCursor: null, total: 1 } : path === '/lookups/members' ? [{ userId: 'ui-user', name: 'Revisão da interface', status: 'ACTIVE' }] : path === '/alerts/counts' ? { unread: 0 } : [] });
    });
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/app/calendar?view=list&date=2026-10-30');
    const completion = page.getByRole('button', { name: 'Concluir tarefa', exact: true });
    await expect(completion).toBeVisible();
    const row = completion.locator('xpath=ancestor::li[1]');
    const title = row.getByRole('link', { name: activity.title, exact: true });
    await expect(title).toHaveCSS('font-weight', '300');
    await expect(title).toHaveCSS('color', await themeColor(page, '--primary-text'));
    await expect(title).toHaveCSS('text-decoration-line', 'none');
    await title.hover();
    await expect(title).toHaveCSS('text-decoration-line', 'underline');
    // Quadro das listas: borda externa com raio, e a única linha sem a divisória de baixo.
    await expect(row).toHaveCSS('border-bottom-width', '0px');
    await expect(row.locator('..')).toHaveCSS('border-top-width', '1px');
    await expect(row.locator('..')).toHaveCSS('border-left-width', '1px');
    await expect(row.locator('..')).toHaveCSS('border-radius', '8px');
    const responsible = row.getByRole('img', { name: 'Revisão da interface', exact: true });
    const actions = row.locator('.list-actions');
    await expect(responsible).toBeVisible();
    await expect(responsible.locator('[data-slot="avatar-fallback"]')).toHaveCSS('font-weight', '500');
    await expect(responsible.locator('[data-slot="avatar-fallback"]')).toHaveCSS('text-transform', 'none');
    await page.mouse.move(0, 0);
    await expect(actions).toHaveCSS('opacity', width >= 768 ? '0' : '1');
    await row.hover();
    await expect(actions).toHaveCSS('opacity', '1');
    const actionsBox = (await actions.boundingBox())!;
    const avatarBox = (await responsible.boundingBox())!;
    expect(actionsBox.x + actionsBox.width).toBeLessThanOrEqual(avatarBox.x);
    await responsible.hover();
    await expect(page.getByRole('tooltip', { name: 'Revisão da interface' })).toBeVisible();
    await expect(row.getByRole('img', { name: 'Tarefa', exact: true })).toHaveCount(0);
    await expect(page.locator('[data-slot="card"][aria-label="Calendário"]')).toHaveCSS('border-radius', '0px');
  });
}

for (const width of [390, 1366]) {
  test(`alertas: linhas sem sobreposição e ações no hover/foco em ${width}px`, async ({ page }, info) => {
    let records = [
      { id: 'alert-first', category: 'FINANCIAL', important: false, title: 'Fatura nº 2 vencida', body: 'Mercado Bom Preço Ltda. — R$ 10.714,38. Confira os dados do faturamento e entre em contato com o cliente.', link: null, readAt: null as string | null, createdAt: '2026-10-28T12:00:00Z' },
      { id: 'alert-second', category: 'TASK', important: false, title: 'Tarefas atrasadas', body: 'Você possui 11 atividades atrasadas.', link: null, readAt: null as string | null, createdAt: '2026-10-28T12:00:00Z' },
    ];
    await page.route('**/api/v1/**', (route) => {
      const path = new URL(route.request().url()).pathname.replace('/api/v1', '');
      if (path === '/alerts/alert-first/important') records = records.map((record) => record.id === 'alert-first' ? { ...record, important: route.request().postDataJSON().important } : record);
      if (path === '/alerts/alert-first/read') records = records.map((record) => record.id === 'alert-first' ? { ...record, readAt: '2026-10-29T12:00:00Z' } : record);
      return route.fulfill({ json: path === '/auth/me' ? me : path === '/alerts' ? { items: records, total: records.length, nextCursor: null } : path === '/alerts/counts' ? { unread: records.filter((record) => !record.readAt).length, important: records.filter((record) => record.important).length, byCategory: { FINANCIAL: 1, TASK: 1 } } : [] });
    });
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/app/alerts');
    const first = page.locator('main li').filter({ hasText: 'Fatura nº 2 vencida' });
    const second = page.locator('main li').filter({ hasText: 'Tarefas atrasadas' });
    await expect(first).toBeVisible();
    const title = first.getByRole('button').filter({ hasText: 'Fatura nº 2 vencida' });
    const measurements = await first.evaluate((row) => {
      const box = row.getBoundingClientRect();
      const time = row.querySelector('time')!.getBoundingClientRect();
      return { bottom: box.bottom, timeBottom: time.bottom, overflow: row.scrollWidth > row.clientWidth };
    });
    expect(measurements.timeBottom).toBeLessThanOrEqual(measurements.bottom);
    expect(measurements.overflow).toBe(false);
    expect((await second.boundingBox())!.y).toBeGreaterThanOrEqual(measurements.bottom);
    const actions = first.locator('.list-actions');
    if (width >= 768) {
      await page.mouse.move(0, 0);
      await expect(actions).toHaveCSS('opacity', '0');
      await first.hover();
      await expect(actions).toHaveCSS('opacity', '1');
      await page.mouse.move(0, 0);
      await title.focus();
      await expect(actions).toHaveCSS('opacity', '1');
    } else await expect(actions).toHaveCSS('opacity', '1');
    const important = first.getByRole('button', { name: 'Marcar como importante', exact: true });
    await expect(important).toHaveCSS('width', '28px');
    await expect(important).toHaveCSS('height', '28px');
    await important.click();
    await expect(first.getByRole('button', { name: 'Remover dos importantes', exact: true }).locator('[data-symbol]')).toHaveCSS('color', await themeColor(page, '--color-red-600'));
    await first.getByRole('button', { name: 'Marcar como lida', exact: true }).click();
    await expect(first).not.toHaveAttribute('data-unread');
    await page.screenshot({ path: info.outputPath(`alerts-${width}.png`) });
  });
}

for (const width of [390, 1366]) {
  test(`publicações: lista sem moldura, conteúdo compacto e ações no hover em ${width}px`, async ({ page }, info) => {
    let records = [
      { id: 'publication-first', publishedAt: '2026-10-29', journal: 'TJSP', cnjNumber: '22603052420268260000', cnjFormatted: '2260305-24.2026.8.26.0000', status: 'RECEIVED', content: `${'\n'.repeat(20)}<div>DESPACHO</div><p>${'Intimação para manifestação das partes. '.repeat(20)}</p>`, matter: { id: 'processo-vinculado', recordNumber: '0001', label: 'Processo de teste', sublabel: null }, matterSuggestion: null, activitiesCount: 0, treatedAt: null, treatedByName: null },
      { id: 'publication-second', publishedAt: '2026-10-29', journal: 'TJSP', cnjNumber: null, cnjFormatted: null, status: 'RECEIVED', content: '\n\n<div></div>\n', matter: null, matterSuggestion: null, activitiesCount: 0, treatedAt: null, treatedByName: null },
    ];
    await page.route('**/api/v1/**', (route) => {
      const url = new URL(route.request().url());
      const path = url.pathname.replace('/api/v1', '');
      if (path === '/lawsuit-monitors') return route.fulfill({ json: { items: [] } });
      if (path === '/publications/publication-first/discard') records = records.map((record) => record.id === 'publication-first' ? { ...record, status: 'REJECTED' } : record);
      if (path === '/publications/publication-first/restore') records = records.map((record) => record.id === 'publication-first' ? { ...record, status: 'RECEIVED' } : record);
      return route.fulfill({ json: path === '/auth/me' ? me : path === '/publications' ? { items: records.filter((record) => record.status === (url.searchParams.get('status') || 'RECEIVED')), total: 2, nextCursor: null } : path === '/publications/counts' ? { RECEIVED: records.filter((record) => record.status === 'RECEIVED').length, ASSIGNED: 0, REJECTED: records.filter((record) => record.status === 'REJECTED').length, searches: 1 } : path === '/alerts/counts' ? { unread: 0 } : [] });
    });
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/app/publications');
    const list = page.getByRole('list', { name: 'Publicações', exact: true });
    await expect(list).toBeVisible();
    const rows = list.getByRole('listitem');
    const first = rows.first();
    const last = rows.last();
    await expect(rows).toHaveCount(2);
    await expect(first.getByRole('link', { name: '2260305-24.2026.8.26.0000', exact: true })).toHaveAttribute('href', '/app/matters/processo-vinculado');
    await expect(first.locator('[data-symbol="gavel"]')).toHaveCount(0);
    await expect(first.getByText('29/10/2026', { exact: true })).toHaveCSS('font-weight', '300');
    await expect(first).toHaveCSS('border-left-width', '0px');
    await expect(first).toHaveCSS('border-right-width', '0px');
    await expect(first).toHaveCSS('border-bottom-width', '1px');
    await expect(first).toHaveCSS('border-radius', '0px');
    await expect(last).toHaveCSS('border-bottom-width', '0px');
    await expect(list).toHaveCSS('border-left-width', '1px');
    await expect(list).toHaveCSS('border-radius', '8px');
    await expect(first).not.toContainText('<div>');
    await expect(last).toContainText('Conteúdo da publicação não informado.');
    expect((await last.boundingBox())!.height).toBeLessThan(180);
    expect(await list.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    const actions = first.locator('.list-actions');
    if (width >= 768) {
      await page.mouse.move(0, 0);
      await expect(actions).toHaveCSS('opacity', '0');
      await first.hover();
    }
    await expect(actions).toHaveCSS('opacity', '1');
    await expect(first.getByRole('button', { name: 'Dispensar', exact: true })).toHaveCSS('width', '28px');
    await first.getByRole('button', { name: 'Ler publicação completa', exact: true }).click();
    await expect(first.getByRole('button', { name: 'Mostrar menos', exact: true })).toBeVisible();
    await first.getByRole('button', { name: 'Dispensar', exact: true }).click();
    await page.getByRole('dialog', { name: 'Dispensar publicação?', exact: true }).getByRole('button', { name: 'Dispensar', exact: true }).click();
    await expect(rows).toHaveCount(1);
    await page.getByRole('tab', { name: /^Dispensadas/ }).click();
    await expect(list.getByText('Dispensada', { exact: true })).toBeVisible();
    await list.getByRole('listitem').hover();
    await list.getByRole('button', { name: 'Restaurar', exact: true }).click();
    await expect(list).not.toBeVisible();
    await page.getByRole('tab', { name: /^Recebidas/ }).click();
    await expect(rows).toHaveCount(2);
    await page.screenshot({ path: info.outputPath(`publications-${width}.png`) });
  });
}

for (const width of [390, 1366]) {
  test(`atividade: modal sem divisórias, anexos e fechamento após concluir em ${width}px`, async ({ page }, info) => {
    const title = width === 390 ? Array(7).fill(activity.title).join(' — ') : activity.title;
    const files: { id: string; fileName: string; mimeType: string; sizeBytes: number; createdAt: string }[] = [];
    let failUpload = false;
    let failCompletion = false;
    let completed = false;
    let multipart = '';
    await page.route('**/api/v1/**', (route) => {
      const path = new URL(route.request().url()).pathname.replace('/api/v1', '');
      if (path === '/activities/layout-activity/attachments' && route.request().method() === 'POST') {
        multipart = route.request().postDataBuffer()?.toString() ?? '';
        if (failUpload) return route.fulfill({ status: 500, json: { error: { code: 'UPLOAD_FAILED', message: 'Não foi possível anexar o arquivo.' } } });
        files.push({ id: 'test-attachment', fileName: 'anexo.txt', mimeType: 'text/plain', sizeBytes: 15, createdAt: '2026-10-29T12:00:00Z' });
        return route.fulfill({ json: files });
      }
      if (path === '/activities/layout-activity/attachments/test-attachment') return route.fulfill({ body: 'Arquivo de teste', headers: { 'content-type': 'text/plain', 'content-disposition': "attachment; filename*=UTF-8''anexo.txt" } });
      if (path === '/activities/layout-activity/complete') {
        if (failCompletion) return route.fulfill({ status: 500, json: { error: { code: 'COMPLETION_FAILED', message: 'Não foi possível concluir a atividade.' } } });
        completed = true;
      }
      const record = { ...activity, title, status: completed ? 'DONE' : 'OPEN', taskListId: 'test-list', attachments: files };
      if (path === '/lawsuit-monitors') return route.fulfill({ json: { items: [] } });
      if (path === '/lawsuit-monitors/welcome-oab') return route.fulfill({ json: { search: null } });
      return route.fulfill({ json: path === '/auth/me' ? me : path === '/activities/layout-activity' || path.endsWith('/complete') ? record : path === '/activities' ? { items: [record], total: 1, nextCursor: null } : path === '/task-lists' ? [{ id: 'test-list', name: 'Minha lista', isDefault: true, openCount: 1 }] : path === '/workspace/summary' ? { commitments: {}, matters: {} } : path === '/dashboards/my-activities' ? { concluded: 0, overdue: 0, open: 1 } : path === '/lookups/members' ? [{ userId: 'ui-user', name: me.user.name, status: 'ACTIVE' }] : path === '/alerts/counts' ? { unread: 0 } : [] });
    });
    await page.setViewportSize({ width, height: width === 390 ? 568 : 900 });
    await page.goto('/app/workspace?activity=layout-activity');
    const modal = page.getByRole('dialog', { name: `Tarefa: ${title}`, exact: true });
    const expectNoDividers = async (dialog: typeof modal) => {
      for (const slot of ['dialog-header', 'dialog-footer']) {
        await expect(dialog.locator(`[data-slot="${slot}"]`)).toHaveCSS('border-top-width', '0px');
        await expect(dialog.locator(`[data-slot="${slot}"]`)).toHaveCSS('border-bottom-width', '0px');
      }
    };
    await expectNoDividers(modal);
    const titleText = modal.getByRole('heading', { name: title, exact: true }).locator('.activity-title');
    await expect(titleText).toHaveCSS('color', await themeColor(page, '--foreground'));
    await expect(titleText).toHaveCSS('font-weight', '300');
    await expect(modal).toBeInViewport({ ratio: 1 });
    const panel = (await modal.boundingBox())!;
    const viewport = page.viewportSize()!;
    expect(Math.abs(panel.x * 2 + panel.width - viewport.width)).toBeLessThanOrEqual(2);
    expect(Math.abs(panel.y * 2 + panel.height - viewport.height)).toBeLessThanOrEqual(2);
    const body = modal.locator('[data-slot="modal-body"]');
    await expect(body).toBeInViewport();
    expect((await body.boundingBox())!.height).toBeGreaterThan(50);
    await expect(modal.getByRole('button', { name: 'Concluir', exact: true })).toBeInViewport({ ratio: 1 });
    await expect(modal.getByRole('button', { name: 'Mais ações', exact: true })).toHaveCount(0);
    const remindButton = modal.getByRole('button', { name: 'Lembrar', exact: true });
    const closeButton = modal.getByRole('button', { name: 'Fechar', exact: true });
    const whatsappIcon = remindButton.locator('svg[data-slot="whatsapp-icon"]');
    // O logo do WhatsApp e o X têm a mesma caixa de 20 px no cabeçalho do modal.
    for (const icon of [whatsappIcon, closeButton.locator('[data-symbol="times"]')]) {
      await expect(icon).toHaveCSS('width', '20px');
      await expect(icon).toHaveCSS('height', '20px');
    }
    await expect(closeButton.locator('[data-symbol="times"] > svg')).toHaveCSS('width', '16px');
    expect((await whatsappIcon.locator('path').boundingBox())!.width).toBeCloseTo(15, 0);
    await expect(remindButton).toHaveCSS('border-radius', await closeButton.evaluate(button => getComputedStyle(button).borderRadius));
    const reminder = (await remindButton.boundingBox())!;
    const close = (await closeButton.boundingBox())!;
    for (const button of [reminder, close]) {
      expect(button.width).toBe(32);
      expect(button.height).toBe(32);
    }
    expect(reminder.x + reminder.width).toBeLessThanOrEqual(close.x);
    expect(Math.abs(reminder.y + reminder.height / 2 - close.y - close.height / 2)).toBeLessThanOrEqual(1);
    await expect(whatsappIcon).toHaveCSS('color', await closeButton.evaluate((button) => getComputedStyle(button).color));
    const chooser = page.waitForEvent('filechooser');
    await modal.getByRole('button', { name: /Enviar documentos/ }).click();
    await (await chooser).setFiles({ name: 'anexo.txt', mimeType: 'text/plain', buffer: Buffer.from('Arquivo de teste') });
    const file = modal.getByRole('button', { name: /^anexo\.txt/ });
    await expect(file).toBeVisible();
    expect(multipart).toContain('filename="anexo.txt"');
    expect(multipart).toContain('Arquivo de teste');
    const download = page.waitForEvent('download');
    await file.click();
    expect((await download).suggestedFilename()).toBe('anexo.txt');
    failUpload = true;
    await modal.locator('input[type=file]').setInputFiles({ name: 'falha.txt', mimeType: 'text/plain', buffer: Buffer.from('falha') });
    const uploadError = page.locator('[data-sonner-toast]').filter({ hasText: 'Não foi possível anexar o arquivo.' });
    await expect(uploadError).toBeVisible();
    await uploadError.getByRole('button', { name: 'Fechar aviso' }).click();
    await page.mouse.move(0, 0);
    await expect(file).toBeVisible();
    await expect(modal.getByRole('button', { name: /Enviar documentos/ })).toBeVisible();
    await modal.getByRole('toolbar', { name: 'Ações da atividade' }).getByRole('button', { name: 'Editar', exact: true }).click();
    const edit = page.getByRole('dialog', { name: 'Editar tarefa', exact: true });
    await expectNoDividers(edit);
    await edit.getByRole('button', { name: 'Cancelar', exact: true }).click();
    await expect(edit).not.toBeVisible();
    await expect(modal).toBeVisible();
    await page.screenshot({ path: info.outputPath(`activity-attachments-${width}.png`) });
    failCompletion = true;
    const finish = modal.getByRole('toolbar', { name: 'Ações da atividade' }).getByRole('button', { name: 'Concluir', exact: true });
    const askCompletion = page.getByRole('dialog', { name: 'Concluir tarefa', exact: true });
    await finish.click();
    await expect(askCompletion.getByText(title, { exact: true })).toHaveCSS('color', await themeColor(page, '--foreground'));
    await askCompletion.getByRole('button', { name: 'Concluir', exact: true }).click();
    await expect(askCompletion.getByText(/^Não foi possível concluir a atividade\./)).toBeVisible();
    await expect(askCompletion).toBeVisible();
    failCompletion = false;
    await askCompletion.getByRole('button', { name: 'Concluir', exact: true }).click();
    await expect(askCompletion).not.toBeVisible();
    await expect(modal).not.toBeVisible();
    await expect(page).not.toHaveURL(/activity=/);
    const banner = page.getByRole('banner');
    if (width < 768) {
      await banner.getByRole('button', { name: me.user.name, exact: true }).click();
      await page.getByRole('menuitem', { name: 'Adicionar', exact: true }).press('ArrowRight');
    } else {
      await banner.getByRole('button', { name: 'Adicionar', exact: true }).click();
    }
    await page.getByRole('menuitem', { name: 'Tarefa', exact: true }).click();
    const create = page.getByRole('dialog', { name: 'Adicionar tarefa', exact: true });
    await expectNoDividers(create);
  });
}
