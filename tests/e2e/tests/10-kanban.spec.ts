import { activityTitle } from './10-helpers';
import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { api, authedContext, coordinator, spDate, toast } from './10-helpers';

// F-06 Kanban: quadro padrão protegido, criar quadro, arrastar para "Concluído" conclui, contadores
test.describe.configure({ mode: 'serial' });

let coord: BrowserContext;
let page: Page;
let boardId: string;
const boardName = `Quadro E2E ${Date.now().toString(36)}`.slice(0, 30);

test.beforeAll(async ({ browser }) => {
  coord = await authedContext(browser, coordinator);
  page = await coord.newPage();
});
test.afterAll(async () => {
  if (boardId) await api(coord, 'DELETE', `/kanban/boards/${boardId}`).catch(() => undefined);
  await coord?.close();
});

const column = (name: string) => page.getByRole('region', { name: `Coluna ${name}`, exact: true });
const counter = (name: string) => column(name).locator('header > span').first();

async function drag(card: Locator, target: Locator) {
  await card.scrollIntoViewIfNeeded();
  const a = (await card.boundingBox())!;
  const b = (await target.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 12, a.y + a.height / 2 + 12, { steps: 4 });
  await page.mouse.move(b.x + b.width / 2, b.y + Math.min(160, b.height / 2), { steps: 20 });
  await page.waitForTimeout(150);
  await page.mouse.up();
}

test('quadro padrão com 3 colunas existe e não pode ser editado/excluído', async () => {
  const boards = await api(coord, 'GET', '/kanban/boards');
  const def = boards.find((b: { isDefault: boolean }) => b.isDefault);
  expect(def).toBeTruthy();
  expect(def.columns).toHaveLength(3);

  await page.goto(`/app/kanban?board=${def.id}`);
  await expect(page.getByRole('tab', { name: 'CRM padrão', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('region', { name: /^Coluna / })).toHaveCount(3);
  await page.getByRole('button', { name: 'Opções do quadro' }).click();
  await expect(page.getByRole('menuitem', { name: 'Editar quadro' })).toBeDisabled();
  await expect(page.getByRole('menuitem', { name: 'Excluir quadro' })).toBeDisabled();
  await page.keyboard.press('Escape');

  const put = (await api(coord, 'PUT', `/kanban/boards/${def.id}`, { name: 'x', columns: [{ name: 'A', position: 1 }] }, { raw: true })) as unknown as { status(): number };
  expect(put.status()).toBe(403);
  const del = (await api(coord, 'DELETE', `/kanban/boards/${def.id}`, undefined, { raw: true })) as unknown as { status(): number };
  expect(del.status()).toBe(403);
});

test('criar quadro (nome ≤ 30, colunas ≤ 25) e ele aparece no seletor', async () => {
  await page.goto('/app/kanban');
  await page.getByRole('button', { name: 'Novo quadro CRM', exact: true }).click();
  const m = page.getByRole('dialog', { name: "Novo quadro CRM" });
  await expect(m.getByLabel('Nome da coluna 1')).toHaveValue('A Fazer');
  await expect(m.getByLabel('Nome da coluna 3')).toHaveValue('Concluído');
  // Validação: nome vazio
  await m.getByRole('button', { name: 'Salvar' }).click();
  await toast(page, 'Revise os campos indicados');
  // Limites de tamanho
  await m.getByLabel('Nome do quadro').fill('x'.repeat(40));
  await expect(m.getByLabel('Nome do quadro')).toHaveValue('x'.repeat(30));
  await m.getByLabel('Nome da coluna 2').fill('y'.repeat(40));
  await expect(m.getByLabel('Nome da coluna 2')).toHaveValue('y'.repeat(25));
  await m.getByLabel('Nome da coluna 2').fill('Fazendo');
  await m.getByLabel('Nome do quadro').fill(boardName);
  await m.getByRole('button', { name: 'Salvar' }).click();
  await toast(page, 'O quadro foi criado.');
  await expect(m).toHaveCount(0);

  const boards = await api(coord, 'GET', '/kanban/boards');
  const b = boards.find((x: { name: string }) => x.name === boardName);
  expect(b).toBeTruthy();
  expect(b.columns.map((c: { name: string }) => c.name)).toEqual(['A Fazer', 'Fazendo', 'Concluído']);
  expect(b.columns[2].mapsToStatus).toBe('DONE');
  boardId = b.id;
  await page.goto(`/app/kanban?board=${boardId}`);
  await expect(page.getByRole('tab', { name: boardName, exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tab', { name: 'CRM padrão', exact: true })).toBeVisible();
  // Quadro criado pode ser editado
  await page.getByRole('button', { name: 'Opções do quadro' }).click();
  await expect(page.getByRole('menuitem', { name: 'Editar quadro' })).toBeEnabled();
  await page.keyboard.press('Escape');
});

test('arrastar cartão de "A Fazer" para "Concluído" conclui a atividade e atualiza contadores; voltar reabre', async () => {
  test.skip(!boardId, 'depende do quadro criado');
  const b = (await api(coord, 'GET', '/kanban/boards')).find((x: { id: string }) => x.id === boardId);
  const me = await api(coord, 'GET', '/auth/me');
  const title = `Cartão E2E ${Date.now()}`;
  const list = (await api(coord, 'GET', '/task-lists'))[0].id;
  const act = await api(coord, 'POST', '/activities', { ...(await activityTitle(coord, 'TASK', title)), dueDate: spDate(0), responsibleId: me.user.id, taskListId: list, priority: 0, kanbanBoardId: boardId, kanbanColumnId: b.columns[0].id });

  await page.goto(`/app/kanban?board=${boardId}`);
  const card = column('A Fazer').getByRole('button', { name: title, exact: true });
  await expect(card).toBeVisible();
  await expect(counter('A Fazer')).toHaveText('1');
  await expect(counter('Concluído')).toHaveText('0');

  await drag(card, column('Concluído'));
  // Soltar na coluna que conclui pede o resultado antes de mover o cartão.
  await page.getByRole('dialog', { name: 'Concluir tarefa', exact: true }).getByRole('button', { name: 'Concluir', exact: true }).click();
  await expect(column('Concluído').getByRole('button', { name: title, exact: true })).toBeVisible();
  await expect.poll(async () => (await api(coord, 'GET', `/activities/${act.id}`)).status).toBe('DONE');
  await expect(counter('A Fazer')).toHaveText('0');
  await expect(counter('Concluído')).toHaveText('1');

  // Voltar para "A Fazer" reabre
  await drag(column('Concluído').getByRole('button', { name: title, exact: true }), column('A Fazer'));
  await expect(column('A Fazer').getByRole('button', { name: title, exact: true })).toBeVisible();
  await expect.poll(async () => (await api(coord, 'GET', `/activities/${act.id}`)).status).toBe('OPEN');
  await expect(counter('A Fazer')).toHaveText('1');
  await expect(counter('Concluído')).toHaveText('0');
});
