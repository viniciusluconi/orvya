import { activityTitle } from './10-helpers';
import { registerTitle } from './activity-titles';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { api, authedContext, br, coordinator, deactivate, freshUser, spDate, toast, type FreshUser } from './10-helpers';

// F-03 Área de trabalho: estado vazio → primeira tarefa → lista → ações rápidas → lixeira
test.describe.configure({ mode: 'serial' });

let admin: BrowserContext;
let user: FreshUser;
let ctx: BrowserContext;
let page: Page;
let listId: string;
let listName: string;

test.beforeAll(async ({ browser }) => {
  admin = await authedContext(browser, coordinator);
  ({ user, ctx } = await freshUser(browser, admin, { prefix: 'ws', isAdmin: true }));
  page = await ctx.newPage();
  // Lista própria: a visão do dia é paginada e a base de demonstração pode ocupar toda a primeira página.
  listName = `Lista E2E ${Date.now()}`;
  listId = (await api(ctx, 'POST', '/task-lists', { name: listName })).id;
});
test.afterAll(async () => {
  await ctx?.close();
  await deactivate(admin, user);
  await admin?.close();
});

const row = (title: string) => page.locator('li').filter({ has: page.getByRole('link', { name: title, exact: true }) });

async function find(title: string) {
  const r = await api(ctx, 'GET', `/activities?q=${encodeURIComponent(title)}&types=TASK&limit=5`);
  return r.items.find((a: { title: string }) => a.title === title);
}

test('estado vazio → primeira tarefa sem recarregar → sem convite automático', async () => {
  // O escritório de demonstração já tem atividades: a lista começa vazia e passa a mostrar só o que este teste criar.
  const createdTasks: unknown[] = [];
  await page.route('**/api/v1/activities', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const response = await route.fetch();
    if (response.ok()) createdTasks.push(await response.json());
    await route.fulfill({ response });
  });
  await page.route(/\/api\/v1\/activities\?/, (route) => route.fulfill({ json: { items: createdTasks, total: createdTasks.length, nextCursor: null } }));
  await page.goto('/app/workspace');
  await expect(page.getByRole('heading', { name: 'Comece adicionando suas atividades' })).toBeVisible();
  const steps = page.locator('ol li');
  await expect(steps).toHaveCount(4);
  await expect(steps.nth(0)).toContainText('Adicionar atividade');
  await expect(steps.nth(3)).toContainText('Pronto! Sua atividade será criada e aparecerá na lista');

  await page.evaluate(() => ((window as unknown as { __noReload: number }).__noReload = 42));
  await page.getByRole('button', { name: 'Adicionar atividade', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Tarefa', exact: true }).click();
  const modal = page.getByRole('dialog', { name: 'Adicionar tarefa' });
  await expect(modal).toBeVisible();
  const t1 = `Primeira tarefa E2E ${Date.now()}`;
  await registerTitle(page, modal.getByLabel('Título da tarefa'), t1);
  await modal.getByLabel('Data', { exact: true }).fill(br(spDate(0)));
  await modal.getByRole('button', { name: 'Salvar' }).click();
  await toast(page, 'Tarefa adicionada.');

  // Lista aparece sem recarregar a página
  await expect(page.getByRole('link', { name: t1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Comece adicionando suas atividades' })).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { __noReload?: number }).__noReload)).toBe(42);

  // Segunda tarefa pelo cabeçalho; o convite de colegas não abre sozinho depois de criar atividades.
  await page.getByRole('banner').getByRole('button', { name: 'Adicionar', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Tarefa', exact: true }).click();
  const t2 = `Segunda tarefa E2E ${Date.now()}`;
  await registerTitle(page, page.getByRole('dialog', { name: 'Adicionar tarefa' }).getByLabel('Título da tarefa'), t2);
  await page.getByRole('dialog', { name: 'Adicionar tarefa' }).getByRole('button', { name: 'Salvar' }).click();
  await expect(page.getByRole('link', { name: t2 })).toBeVisible();
  await page.waitForTimeout(800);
  await expect(page.getByRole('dialog', { name: 'Convidar meus colegas' })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('link', { name: t1 })).toBeVisible();
  await page.waitForTimeout(800);
  await expect(page.getByRole('dialog', { name: 'Convidar meus colegas' })).toHaveCount(0);
  await page.unrouteAll();
});

test('ações rápidas na linha persistem e refletem sem recarregar', async () => {
  await page.goto(`/app/workspace?list=${listId}`);
  const title = `Ações rápidas E2E ${Date.now()}`;
  const created = await api(ctx, 'POST', '/activities', { ...(await activityTitle(ctx, 'TASK', title)), responsibleId: user.userId, priority: 0, dueDate: spDate(0), taskListId: listId });
  await page.reload();
  const r = row(title);
  await expect(r).toBeVisible();
  await page.evaluate(() => ((window as unknown as { __noReload: number }).__noReload = 7));

  // Prioridade
  await r.hover();
  await r.getByRole('button', { name: /\. Alterar prioridade$/ }).click();
  await page.getByRole('menuitem', { name: 'Prioridade alta', exact: true }).click();
  await expect(r.getByRole('button', { name: 'Prioridade alta. Alterar prioridade', exact: true })).toBeVisible();
  await expect.poll(async () => (await find(title)).priority).toBe(3);

  // Reagendar → Amanhã
  await r.hover();
  await r.getByRole('button', { name: 'Reagendar' }).click();
  await page.getByRole('button', { name: 'Amanhã', exact: true }).click();
  await expect.poll(async () => (await find(title)).dueDate?.slice(0, 10)).toBe(spDate(1));
  await expect(r).toContainText(br(spDate(1)));

  // Reagendar → Próxima segunda
  await r.hover();
  await r.getByRole('button', { name: 'Reagendar' }).click();
  await page.getByRole('button', { name: 'Próxima segunda' }).click();
  await expect.poll(async () => new Date(`${(await find(title)).dueDate?.slice(0, 10)}T12:00:00Z`).getUTCDay()).toBe(1);

  // O responsável aparece somente ao lado da prioridade, fora das ações.
  await expect(r.getByRole('button', { name: /Trocar responsável/ })).toHaveCount(0);
  expect(created.id).toBeTruthy();

  // Editar
  await row(title).hover();
  await row(title).getByRole('button', { name: 'Editar' }).click();
  const edit = page.getByRole('dialog', { name: 'Editar tarefa' });
  const renamed = `${title} (editada)`;
  await registerTitle(page, edit.getByLabel('Título da tarefa'), renamed);
  await edit.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(page.getByRole('link', { name: renamed })).toBeVisible();

  // Concluir → vai para "Concluídas"; reabrir
  const r2 = row(renamed);
  await r2.getByRole('button', { name: 'Concluir tarefa' }).click();
  await page.getByRole('dialog', { name: 'Concluir tarefa', exact: true }).getByRole('button', { name: 'Concluir', exact: true }).click();
  await expect.poll(async () => (await find(renamed)).status).toBe('DONE');
  await page.getByRole('button', { name: /Concluídas \(\d+\)/ }).click();
  await row(renamed).getByRole('button', { name: 'Marcar como não concluída' }).click();
  await page.getByRole('dialog', { name: 'Deseja reabrir esta tarefa?', exact: true }).getByRole('button', { name: 'Reabrir', exact: true }).click();
  await expect.poll(async () => (await find(renamed)).status).toBe('OPEN');
  expect(await page.evaluate(() => (window as unknown as { __noReload?: number }).__noReload)).toBe(7);
});

test('excluir pede "EXCLUIR MESMO ASSIM", mostra toast e a tarefa vai para a lixeira (restaurável)', async () => {
  await page.goto(`/app/workspace?list=${listId}`);
  const title = `Excluir E2E ${Date.now()}`;
  await api(ctx, 'POST', '/activities', { ...(await activityTitle(ctx, 'TASK', title)), responsibleId: user.userId, priority: 0, taskListId: listId });
  await page.reload();
  await row(title).hover();
  await row(title).getByRole('button', { name: 'Excluir' }).click();
  const confirm = page.getByRole('dialog', { name: 'Deseja excluir esta tarefa?' });
  await expect(confirm).toContainText('lixeira por 30 dias');
  await confirm.getByRole('button', { name: /excluir mesmo assim/i }).click();
  await toast(page, 'A tarefa foi excluída.');
  await expect(page.getByRole('link', { name: title, exact: true })).toHaveCount(0);

  // Lixeira
  await page.getByRole('button', { name: `Lista de tarefas: ${listName}`, exact: true }).click();
  await page.getByRole('menuitem', { name: 'Lixeira' }).click();
  await expect(page).toHaveURL(/trash=1/);
  const trashed = page.locator('li').filter({ hasText: title });
  await expect(trashed).toContainText('remoção definitiva em');
  await trashed.getByRole('button', { name: 'Restaurar' }).click();
  await toast(page, 'A atividade foi restaurada.');
  await expect(trashed).toHaveCount(0);
  await page.goto(`/app/workspace?list=${listId}`);
  await expect(page.getByRole('link', { name: title, exact: true })).toBeVisible();
});
