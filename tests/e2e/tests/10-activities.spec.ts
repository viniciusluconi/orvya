import { registerTitle } from './activity-titles';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { api, authedContext, br, collaborator, coordinator, spDate, toast } from './10-helpers';

// F-04 Atividades (4 tipos): modais, validação, audiência sem processo, descarte, permissões, recorrência
test.describe.configure({ mode: 'default' });

let coord: BrowserContext;
let page: Page;

test.beforeAll(async ({ browser }) => {
  coord = await authedContext(browser, coordinator);
  page = await coord.newPage();
});
test.afterAll(async () => {
  await coord?.close();
});

const COLORS = {
  Tarefa: { title: 'Adicionar tarefa' },
  Evento: { title: 'Adicionar evento' },
  Prazo: { title: 'Adicionar prazo' },
  Audiência: { title: 'Adicionar audiência' },
} as const;

async function openAdd(p: Page, item: keyof typeof COLORS) {
  await p.getByRole('banner').getByRole('button', { name: 'Adicionar', exact: true }).click();
  await p.getByRole('menuitem', { name: new RegExp(`^${item}(?:\\s|$)`) }).click();
  const d = p.getByRole('dialog', { name: COLORS[item].title });
  await expect(d).toBeVisible();
  return d;
}

test('cada tipo abre o modal sem borda colorida e com os campos do doc 01', async () => {
  await page.goto('/app/workspace');
  const fields: Record<keyof typeof COLORS, string[]> = {
    Tarefa: ['Título da tarefa', 'Lista de tarefas', 'Prioridade', 'Observações', "Quadro do CRM"],
    Evento: ['Título do evento', 'Data de início', 'Hora de início', 'Endereço ou local', 'Modalidade'],
    Prazo: ['Título do prazo', 'Data limite', 'Processo'],
    Audiência: ['Título da audiência', 'Data da audiência', 'Fórum', 'Sala do fórum', 'Processo'],
  };
  for (const item of Object.keys(COLORS) as (keyof typeof COLORS)[]) {
    const d = await openAdd(page, item);
    const borders = await d.evaluate((el) => {
      const style = getComputedStyle(el);
      return { left: style.borderLeftColor, right: style.borderRightColor };
    });
    expect(borders.left).toBe(borders.right); // Borda neutra do modal, sem destaque lateral por tipo.
    for (const f of fields[item]) await expect(d.getByLabel(new RegExp(`^${f}\\s*\\*?$`)).first()).toBeVisible();
    await d.getByRole('button', { name: 'Cancelar' }).click(); // sem alterações → fecha direto
    await expect(d).toHaveCount(0);
  }
});

test('obrigatórios ausentes → campos em vermelho + toast; API 422 com fieldErrors', async () => {
  await page.goto('/app/workspace');
  const d = await openAdd(page, 'Prazo');
  await d.getByLabel('Data limite').fill('');
  await d.getByRole('button', { name: 'Salvar' }).click();
  await toast(page, 'Revise os campos indicados');
  await expect(d.getByLabel('Título do prazo')).toHaveAttribute('aria-invalid', 'true');
  await expect(d.getByLabel('Data limite')).toHaveAttribute('aria-invalid', 'true');
  await d.getByRole('button', { name: 'Cancelar' }).click();
  const leave = page.getByRole('dialog', { name: /Sair do prazo sem salvar\?/ });
  if (await leave.isVisible().catch(() => false)) await leave.getByRole('button', { name: /sair mesmo assim/i }).click();

  const r = await api(coord, 'POST', '/activities', { type: 'DEADLINE', title: '' }, { raw: true });
  const res = r as unknown as { status(): number; json(): Promise<any> };
  expect(res.status()).toBe(422);
  const body = await res.json();
  expect(body.error.details.fieldErrors.length).toBeGreaterThan(0);
  expect(body.error.details.fieldErrors.map((f: { path: string }) => f.path)).toEqual(expect.arrayContaining(['title']));
});

test('audiência sem processo → erro em "Processo" (UI e API)', async () => {
  await page.goto('/app/workspace');
  const d = await openAdd(page, 'Audiência');
  await registerTitle(page, d.getByLabel('Título da audiência'), `Audiência sem processo ${Date.now()}`);
  await d.getByLabel('Data da audiência').fill(br(spDate(3)));
  await d.getByLabel('Hora de início').fill('14:00');
  await d.getByRole('button', { name: 'Salvar' }).click();
  await toast(page, 'Revise os campos indicados');
  await expect(d.getByRole('combobox', { name: 'Processo', exact: true })).toHaveAttribute('aria-invalid', 'true');
  await expect(d.getByLabel('Título da audiência')).not.toHaveAttribute('aria-invalid', 'true');
  await expect(d).toBeVisible();

  const me = await api(coord, 'GET', '/auth/me');
  const r = (await api(coord, 'POST', '/activities', { type: 'HEARING', title: 'Sem processo', startAt: `${spDate(3)}T17:00:00.000Z`, responsibleId: me.user.id }, { raw: true })) as unknown as { status(): number; json(): Promise<any> };
  expect(r.status()).toBe(422);
  expect((await r.json()).error.details.fieldErrors.map((f: { path: string }) => f.path)).toContain('matterId');
});

test('fechar com alterações confirma descarte; continuar mantém o rascunho e descartar fecha sem recarregar', async () => {
  await page.goto('/app/workspace');
  await page.evaluate(() => ((window as unknown as { __noReload: number }).__noReload = 9));
  for (const item of ['Audiência', 'Evento'] as const) {
    const d = await openAdd(page, item);
    const selected = `Rascunho que será descartado ${Date.now()}`;
    const title = d.getByLabel(item === 'Evento' ? 'Título do evento' : 'Título da audiência');
    const titleId = await registerTitle(page, title, selected);
    await d.getByRole('button', { name: 'Cancelar' }).click();
    const ask = page.getByRole('dialog', { name: 'Descartar alterações?' });
    await expect(ask).toBeVisible();
    await expect(ask).toContainText('Há alterações não salvas.');
    await ask.getByRole('button', { name: 'Continuar editando' }).click();
    await expect(ask).toHaveCount(0);
    await expect(title).toHaveValue(titleId);
    await expect(title.locator('option:checked')).toHaveText(selected);
    // Esc / × também perguntam
    await d.getByRole('button', { name: 'Fechar', exact: true }).click();
    await expect(ask).toBeVisible();
    await ask.getByRole('button', { name: 'Descartar alterações', exact: true }).click();
    await expect(ask).toHaveCount(0);
    await expect(d).toHaveCount(0);
  }
  expect(await page.evaluate(() => (window as unknown as { __noReload?: number }).__noReload)).toBe(9);
});

test('colaborador não vê Prazo/Audiência no menu "+" e a API retorna 403', async ({ browser }) => {
  const ctx = await authedContext(browser, collaborator);
  const p = await ctx.newPage();
  await p.goto('/app/workspace');
  await p.getByRole('banner').getByRole('button', { name: 'Adicionar', exact: true }).click();
  await expect(p.getByRole('menuitem', { name: /^Tarefa(?:\s|$)/ })).toBeEnabled();
  await expect(p.getByRole('menuitem', { name: /^Evento(?:\s|$)/ })).toBeEnabled();
  await expect(p.getByRole('menuitem', { name: /^Prazo(?:\s|$)/ })).toHaveCount(0);
  await expect(p.getByRole('menuitem', { name: /^Audiência(?:\s|$)/ })).toHaveCount(0);
  await p.keyboard.press('Escape');

  const me = await api(ctx, 'GET', '/auth/me');
  expect(me.membership.profile).toBe('COLLABORATOR');
  const matters = await api(coord, 'GET', '/suggest?type=matter&q=');
  for (const body of [
    { type: 'DEADLINE', title: `Prazo colaborador ${Date.now()}`, dueDate: spDate(5), responsibleId: me.user.id },
    { type: 'HEARING', title: `Audiência colaborador ${Date.now()}`, startAt: `${spDate(5)}T17:00:00.000Z`, responsibleId: me.user.id, matterId: (matters.items ?? matters)[0]?.id },
  ]) {
    const r = (await api(ctx, 'POST', '/activities', body, { raw: true })) as unknown as { status(): number };
    expect(r.status()).toBe(403);
  }
  await ctx.close();
});

test('evento recorrente "toda semana até 31/12" gera ocorrências semanais; "Esta e as próximas" altera as seguintes', async () => {
  await page.goto('/app/workspace');
  const title = `Reunião semanal E2E ${Date.now()}`;
  const start = spDate(1);
  const d = await openAdd(page, 'Evento');
  await registerTitle(page, d.getByLabel('Título do evento'), title);
  await d.getByLabel('Data de início').fill(br(start));
  await d.getByLabel('Hora de início').fill('10:00');
  await d.getByLabel('Hora de término').fill('11:00');
  await d.getByLabel('Data de término').fill(br(start));
  await d.getByRole('button', { name: 'Adicionar recorrência' }).click();
  const rec = page.getByRole('dialog', { name: 'Recorrência do evento' });
  await rec.getByLabel('Repete').click();
  await page.getByRole('option', { name: 'Repetir toda semana', exact: true }).click();
  const until = `${start.slice(0, 4)}-12-31`;
  await rec.getByLabel('Data final da recorrência').fill(br(until));
  await rec.getByRole('button', { name: 'Salvar' }).click();
  await expect(d).toContainText(`Toda semana até ${br(until)}`);
  await d.getByRole('button', { name: 'Salvar' }).click();
  await toast(page, 'Evento adicionado.');

  const list = async () =>
    ((await api(coord, 'GET', `/activities?q=${encodeURIComponent(title)}&limit=100&sort=startAt:asc`)).items as { id: string; title: string; startAt: string; recurrenceParentId: string | null }[])
      .slice()
      .sort((a, b) => a.startAt.localeCompare(b.startAt));
  let occ: Awaited<ReturnType<typeof list>> = [];
  await expect.poll(async () => (occ = await list()).length, { timeout: 20_000 }).toBeGreaterThan(3);
  // Ocorrências semanais (7 dias) de amanhã até 31/12
  const days = (iso: string) => new Date(iso).getTime() / 86400000;
  for (let i = 1; i < occ.length; i++) expect(Math.round(days(occ[i].startAt) - days(occ[i - 1].startAt))).toBe(7);
  const expected = Math.floor((days(`${until}T12:00:00Z`) - days(`${start}T12:00:00Z`)) / 7) + 1;
  expect(occ.length).toBe(expected);
  expect(occ[occ.length - 1].startAt.slice(0, 10) <= until).toBe(true);

  // Editar a 3ª ocorrência com "Esta e as próximas"
  const third = occ[2];
  await page.goto(`/app/workspace?activity=${third.id}`);
  const overlay = page.getByRole('dialog', { name: `Evento: ${title}` });
  await expect(overlay).toBeVisible();
  await overlay.getByRole('toolbar', { name: 'Ações da atividade' }).getByRole('button', { name: 'Editar', exact: true }).click();
  const edit = page.getByRole('dialog', { name: 'Editar evento' });
  const renamed = `${title} (alterada)`;
  await registerTitle(page, edit.getByLabel('Título do evento'), renamed);
  await edit.getByRole('button', { name: 'Salvar', exact: true }).click();
  const scope = page.getByRole('dialog', { name: 'Editar evento recorrente' });
  await scope.getByRole('button', { name: 'Esta e as próximas' }).click();
  await expect(scope).toHaveCount(0);

  await expect
    .poll(async () => {
      const all = await list();
      return all.map((a) => a.title === renamed);
    })
    .toEqual(occ.map((_, i) => i >= 2));
});
