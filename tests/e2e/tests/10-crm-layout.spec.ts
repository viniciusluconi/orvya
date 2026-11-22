import { openPageSearch } from './search-helpers';
import { catalogTitle } from './activity-titles';
import { expect, test } from '@playwright/test';
import { login } from './ui-helpers';
import { apiPost, csrf, themeColor } from './helpers';

test.skip(process.env.ORVYA_DEV_E2E !== '1', 'Validação explícita em dados fictícios.');

test('CRM: filtros, navegação entre quadros e layout responsivo', async ({ page }, info) => {
  await login(page);
  await page.goto('/app/crm');
  const tabs = page.getByRole('tablist', { name: 'Quadros CRM' });
  await expect(tabs).toBeVisible();
  const search = (await openPageSearch(page, 'Pesquisar cartões'));
  await search.fill('crm-sem-resultados-xyz');
  await expect(page.getByText('Nenhuma atividade com estes filtros').first()).toBeVisible();
  await page.getByRole('button', { name: 'Limpar filtros', exact: true }).click();
  await expect(search).toHaveValue('');
  if (await tabs.getByRole('tab').count() > 1) {
    const next = tabs.getByRole('tab').nth(1);
    await next.click();
    await expect(next).toHaveAttribute('aria-selected', 'true');
    await expect(page).toHaveURL(/board=/);
    await tabs.getByRole('tab').first().click();
  }
  await page.screenshot({ path: info.outputPath('crm-desktop.png'), fullPage: false });
  for (const width of [768, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(search).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const columns = page.getByRole('region', { name: /^Coluna / });
    if (width === 390 && await columns.count() > 1) {
      // As colunas do quadro anterior saem enquanto as do novo carregam.
      await expect(columns.nth(1)).toBeVisible();
      const first = (await columns.nth(0).boundingBox())!;
      const second = (await columns.nth(1).boundingBox())!;
      expect(second.y).toBeGreaterThan(first.y);
    }
  }
  await page.screenshot({ path: info.outputPath('crm-mobile.png'), fullPage: false });
});

test('CRM: mover cartão atualiza etapa e status; rodapé abre detalhe sem iniciar arraste', async ({ page }) => {
  await login(page);
  const boardRes = await apiPost(page, '/kanban/boards', { name: `CRM UX ${Date.now()}`.slice(0, 30) });
  expect(boardRes.ok()).toBe(true);
  const board = await boardRes.json();
  let activityId: string | undefined;
  try {
    const me = await (await page.request.get('/api/v1/auth/me')).json();
    const lists = await (await page.request.get('/api/v1/task-lists')).json();
    const title = `Cartão UX ${Date.now()}`;
    const activity = await apiPost(page, '/activities', { ...(await catalogTitle({ get: async path => (await page.request.get(`/api/v1${path}`)).json(), post: async (path, data) => (await apiPost(page, path, data)).json() }, 'TASK', title)), responsibleId: me.user.id, taskListId: lists[0].id, kanbanBoardId: board.id, kanbanColumnId: board.columns[0].id });
    expect(activity.ok()).toBe(true);
    activityId = (await activity.json()).id;
    await page.goto(`/app/crm?board=${board.id}`);
    const source = page.getByRole('region', { name: 'Coluna A Fazer', exact: true });
    const target = page.getByRole('region', { name: 'Coluna Concluído', exact: true });
    const handle = source.getByRole('group', { name: `Mover atividade ${title}` });
    await expect(handle).toBeVisible();
    const card = source.getByRole('article').filter({ hasText: title });
    const surface = card.locator('[data-slot="card"]');
    const iconWidth = await card.locator('[data-symbol="calendar_today"]').evaluate(icon => getComputedStyle(icon).width);
    await expect(card.getByRole('checkbox', { name: `Selecionar ${title}` })).toHaveCSS('width', iconWidth);
    const theme = page.getByRole('switch', { name: 'Modo escuro' });
    for (const dark of [false, true]) {
      if ((await theme.isChecked()) !== dark) await theme.click();
      await expect(surface).toHaveCSS('background-color', await themeColor(page, dark ? '--identity-primary-foreground' : '--identity-navy-surface'));
      await expect(surface).toHaveCSS('color', await themeColor(page, dark ? '--identity-navy' : '--identity-primary-foreground'));
      await expect(card.locator('footer')).toHaveCSS('border-top-color', await themeColor(page, dark ? '--identity-line' : '--identity-navy-line'));
      await expect(source.getByRole('heading', { level: 2 })).toHaveCSS('color', await themeColor(page, '--muted-foreground'));
    }
    const borders = await card.evaluate((node) => { const css = getComputedStyle(node); return [css.borderLeftWidth, css.borderRightWidth]; });
    expect(borders[0]).toBe(borders[1]);
    const a = (await handle.boundingBox())!;
    const b = (await target.boundingBox())!;
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(a.x + 12, a.y + 12, { steps: 5 });
    await page.mouse.move(b.x + b.width / 2, b.y + 150, { steps: 25 });
    await page.mouse.up();
    await page.getByRole('dialog', { name: 'Concluir tarefa' }).getByRole('button', { name: 'Concluir', exact: true }).click();
    await expect(target.getByRole('button', { name: title, exact: true })).toBeVisible();
    await expect(target.getByText('Concluída', { exact: true })).toBeVisible();
    const movedHandle = target.getByRole('group', { name: `Mover atividade ${title}` });
    await movedHandle.focus();
    await page.keyboard.press('Space');
    await expect(page.getByRole('status').filter({ hasText: /Draggable item/ })).toContainText(activityId!);
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByRole('status').filter({ hasText: /Draggable item/ })).toContainText(`droppable area ${board.columns[1].id}`);
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByRole('status').filter({ hasText: /Draggable item/ })).toContainText(`droppable area ${board.columns[0].id}`);
    await page.keyboard.press('Space');
    await expect(source.getByRole('button', { name: title, exact: true })).toBeVisible();
    await source.getByRole('button', { name: `Abrir detalhes de ${title}` }).click();
    await expect(page).toHaveURL(new RegExp(`activity=${activityId}`));
    await expect(page.getByRole('dialog').filter({ hasText: title })).toBeVisible();
  } finally {
    const headers = { 'X-CSRF-Token': await csrf(page) };
    if (activityId) await page.request.delete(`/api/v1/activities/${activityId}`, { headers });
    await page.request.delete(`/api/v1/kanban/boards/${board.id}`, { headers });
  }
});

test('CRM: quadro vazio permite criar', async ({ page }) => {
  await login(page);
  await page.route('**/api/v1/kanban/boards', (route) => route.fulfill({ json: [] }));
  await page.goto('/app/crm');
  await expect(page.getByRole('heading', { name: 'Organize seu primeiro quadro CRM' })).toBeVisible();
});
