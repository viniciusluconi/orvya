import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { activityTitle, api, authedContext, br, coordinator, spDate, toast } from './10-helpers';

// F-07 Workflows: 3 passos, simulação de datas, aplicação a um prazo (dias úteis + feriados)
test.describe.configure({ mode: 'serial' });

let coord: BrowserContext;
let page: Page;
let wfId: string;
const wfTitle = `Workflow E2E ${Date.now().toString(36)}`;
// 14/11/2026 é um sábado (o doc 07 diz "sexta", mas o calendário real é sábado).
// +5 dias úteis: 16, 17, 18, 19, (20/11 Consciência Negra — feriado nacional), 23 → 23/11/2026
const BASE_DATE = '2026-11-14';
const EXPECTED = ['2026-11-23', '2026-11-12'];

test.beforeAll(async ({ browser }) => {
  coord = await authedContext(browser, coordinator);
  page = await coord.newPage();
});
test.afterAll(async () => {
  if (wfId) await api(coord, 'DELETE', `/workflows/${wfId}`).catch(() => undefined);
  await coord?.close();
});

async function step(opts: { title: string; sign: 'Somar' | 'Subtrair'; days: number; kind: 'dias úteis' | 'dias corridos'; base: 'data da atividade' | 'data da criação'; resp: string; another?: boolean; person?: string }) {
  const ed = page.getByPlaceholder('Nova tarefa').locator('xpath=ancestor::*[.//button[normalize-space()="Salvar"]][1]');
  await page.getByPlaceholder('Nova tarefa').fill(opts.title);
  await ed.getByLabel('Operação').selectOption({ label: opts.sign });
  await ed.getByLabel('Quantidade de dias').fill(String(opts.days));
  await ed.getByLabel('Tipo de dias').selectOption({ label: opts.kind });
  await ed.getByLabel('Data base').selectOption({ label: opts.base });
  await ed.getByRole('radio', { name: opts.resp }).check();
  if (opts.person) {
    await ed.getByRole('combobox', { name: 'Pessoa responsável' }).fill(opts.person);
    await page.getByRole('option', { name: new RegExp(opts.person) }).first().click();
  }
  if (opts.another) await ed.getByRole('checkbox', { name: 'Criar outra' }).check();
  await ed.getByRole('button', { name: 'Salvar', exact: true }).click();
}

test('criar workflow com 3 passos e simular as datas', async () => {
  await page.goto('/app/workflows');
  await page.getByRole('button', { name: /criar workflow|novo workflow/i }).first().click();
  await expect(page).toHaveURL(/\/app\/workflows\/new/);
  await page.getByLabel('Título').fill(wfTitle);
  await page.getByLabel('Descrição').fill('Contestação — passos padrão (E2E)');
  await page.getByRole('button', { name: 'Adicionar atividade' }).click();
  await step({ title: 'Protocolar contestação', sign: 'Somar', days: 5, kind: 'dias úteis', base: 'data da atividade', resp: 'Responsável pela atividade', another: true });
  await step({ title: 'Revisar minuta', sign: 'Subtrair', days: 2, kind: 'dias corridos', base: 'data da atividade', resp: 'Criador da tarefa', another: true });
  await step({ title: 'Abrir pasta', sign: 'Somar', days: 0, kind: 'dias úteis', base: 'data da criação', resp: 'Uma pessoa específica', person: 'Juliana Prado' });

  const items = page.locator('ol').filter({ hasText: 'Protocolar contestação' }).locator('> li');
  await expect(items).toHaveCount(3);
  await expect(items.nth(0)).toContainText('Protocolar contestação');
  await expect(items.nth(0)).toContainText('Somar 5 dias úteis à data da atividade');
  await expect(items.nth(1)).toContainText('Revisar minuta');
  await expect(items.nth(1)).toContainText('Subtrair 2 dias corridos da data da atividade');
  await expect(items.nth(2)).toContainText('Abrir pasta');
  await expect(items.nth(2)).toContainText('Na data da criação');

  await page.getByLabel('Data base da simulação').fill(br(BASE_DATE));
  await expect(items.nth(0)).toContainText(br(EXPECTED[0]));
  await expect(items.nth(1)).toContainText(br(EXPECTED[1]));
  await expect(items.nth(2)).toContainText(br(spDate(0)));

  await page.getByRole('button', { name: 'Salvar workflow' }).click();
  await toast(page, 'O workflow foi criado.');
  await expect(page).toHaveURL(/\/app\/workflows$/);
  await expect(page.getByText(wfTitle)).toBeVisible();
  const list = await api(coord, 'GET', '/workflows');
  wfId = list.find((w: { title: string }) => w.title === wfTitle).id;
});

test('POST /workflows/:id/preview retorna as mesmas datas', async () => {
  const r = await api(coord, 'POST', `/workflows/${wfId}/preview`, { baseDate: BASE_DATE });
  expect(r.steps.map((s: { date: string }) => s.date.slice(0, 10))).toEqual([...EXPECTED, spDate(0)]);
});

test('aplicar a um prazo de 14/11/2026 gera as tarefas com datas e responsáveis conforme o modo', async () => {
  const me = await api(coord, 'GET', '/auth/me');
  const members = await api(coord, 'GET', '/office/members?activeOnly=true');
  const auto = members.find((m: { email: string }) => m.email === 'autonomo@silva.demo');
  const bruno = members.find((m: { email: string }) => m.email === 'supervisionado@silva.demo');
  const title = `Prazo com workflow ${Date.now()}`;
  const deadline = await api(coord, 'POST', '/activities', { ...await activityTitle(coord, 'DEADLINE', title), dueDate: BASE_DATE, responsibleId: auto.userId });

  await page.goto(`/app/workspace?activity=${deadline.id}`);
  const overlay = page.getByRole('dialog', { name: `Prazo: ${title}` });
  await expect(overlay).toBeVisible();
  await overlay.getByRole('tab', { name: 'Atividades', exact: true }).click();
  await overlay.getByRole('button', { name: 'Adicionar tarefa' }).click();
  await page.getByRole('menuitem', { name: 'Adicionar workflows' }).click();
  const m = page.getByRole('dialog', { name: 'Adicionar workflow' });
  await m.getByRole('combobox').selectOption({ label: `${wfTitle} (3 atividades)` });
  await m.getByRole('button', { name: 'Aplicar' }).click();
  await toast(page, '3 atividade(s) criada(s) pelo workflow.');
  for (const t of ['Protocolar contestação', 'Revisar minuta', 'Abrir pasta']) await expect(overlay.getByText(t, { exact: true })).toBeVisible();

  const detail = await api(coord, 'GET', `/activities/${deadline.id}`);
  const kids = Object.fromEntries(detail.children.map((c: { title: string; dueDate: string; responsibleId: string }) => [c.title, c]));
  expect(kids['Protocolar contestação'].dueDate.slice(0, 10)).toBe(EXPECTED[0]);
  expect(kids['Revisar minuta'].dueDate.slice(0, 10)).toBe(EXPECTED[1]);
  expect(kids['Abrir pasta'].dueDate.slice(0, 10)).toBe(spDate(0));
  expect(kids['Protocolar contestação'].responsibleId).toBe(auto.userId); // responsável pela atividade
  expect(kids['Revisar minuta'].responsibleId).toBe(me.user.id); // criador
  expect(kids['Abrir pasta'].responsibleId).toBe(bruno.userId); // pessoa específica
});
