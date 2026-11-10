import { catalogTitle } from './activity-titles';
import { test, expect, api, createContact, createMatter, pageAs, sessionFile, today, U, uid } from './20-helpers';

// F-17 Estatísticas e F-21 Busca global.
test.describe('F-17 Estatísticas', () => {
  test.describe.configure({ timeout: 120_000 });
  test.use({ storageState: async ({}, use) => use(await sessionFile(U.coord)) });

  test('os 9 cards renderizam com dados do seed e conferem com a API', async ({ page }) => {
    const a = api(page);
    await page.goto('/app/dashboards/overview');
    await expect(page.getByRole('heading', { name: 'Business Intelligence' })).toBeVisible();
    const cards = (titles: string[]) => Promise.all(titles.map((t) => expect(page.getByRole('heading', { level: 2, name: t, exact: true })).toBeVisible()));
    await cards(['Atividades atrasadas do escritório', 'Movimentação de processos do escritório', 'Processos do escritório']);

    // Número da tela confere com a API (/dashboards/overview) e com a contagem de processos ativos.
    await expect
      .poll(async () => {
        const ov = await a.get('/dashboards/overview');
        const txt = await page.getByText(/^Hoje: \d+ processo\(s\) judicial\(is\) e \d+ extrajudicial\(is\) ativos\.$/).innerText();
        const [, l, c] = /Hoje: (\d+) processo\(s\) judicial\(is\) e (\d+) extrajudicial\(is\)/.exec(txt)!;
        const lawsuits = (await a.post('/matters/search', { status: 'ACTIVE', type: 'LAWSUIT', limit: 1 })).total;
        const cases = (await a.post('/matters/search', { status: 'ACTIVE', type: 'CASE', limit: 1 })).total;
        const ok = Number(l) === ov.matters.lawsuits && Number(c) === ov.matters.cases && ov.matters.lawsuits === lawsuits && ov.matters.cases === cases;
        if (!ok) await page.reload();
        return ok;
      }, { timeout: 30_000 })
      .toBe(true);
    const ov = await a.get('/dashboards/overview');
    expect(ov.overdue.totals.total).toBeGreaterThan(0);
    expect(ov.movement.active).toBe(ov.movement.withMovement + ov.movement.withoutMovement);
    const card = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Movimentação de processos do escritório' }) });
    await expect(card.getByText('Com movimentação')).toBeVisible();

    await page.getByRole('link', { name: 'Gestão estratégica' }).click();
    await cards(['Movimentação por responsável', 'Atividades a concluir por responsável', 'Distribuição de processos ativos por responsável', 'Atividades concluídas por responsável', 'Processos cadastrados e encerrados']);
    const st = await a.get('/dashboards/strategic');
    expect(st).toBeTruthy();

    await page.getByRole('link', { name: 'Estatísticas pessoais' }).click();
    await cards(['Atividades concluídas de sua responsabilidade']);
    expect(await a.get('/dashboards/personal')).toBeTruthy();
  });
});

test.describe('F-21 Busca global', () => {
  test.describe.configure({ timeout: 150_000 });
  test.use({ storageState: async ({}, use) => use(await sessionFile(U.coord)) });

  test('resultados agrupados por abas, respeitando visibilidade e escritório', async ({ page, browser }) => {
    const sfx = uid();
    const tok = `Buscazq${sfx}`;
    const a = api(page);
    const me = await a.me();
    const c = await createContact(a, `Contato ${tok}`);
    const m = await createMatter(a, `Processo ${tok}`, c.id);
    const caseMatter = await a.post('/matters', { type: 'CASE', parties: [{ contactId: c.id, roleName: 'Cliente', isClient: true, isMainClient: true }], responsibleId: me.user.id, visibility: 'PUBLIC' });
    const priv = await createMatter(a, `Sigiloso ${tok}`, c.id, { visibility: 'PRIVATE' });
    const lists = await a.get('/task-lists');
    const listId = (lists.items ?? lists)[0].id;
    await a.post('/activities', { ...(await catalogTitle(a, 'TASK', `Tarefa ${tok}`)), responsibleId: me.user.id, taskListId: listId });
    await a.post('/activities', { ...await catalogTitle(a, 'DEADLINE', `Prazo ${tok}`), responsibleId: me.user.id, dueDate: today(), matterId: m.id });
    await a.post('/consultations', { clientIds: [c.id], subject: `Atendimento ${tok}`, noteHtml: '<p>x</p>' });

    await page.goto('/app/workspace');
    const box = page.getByRole('banner').getByRole('combobox', { name: 'Pesquisar' });
    await box.fill(tok);
    await box.press('Enter');
    await expect(page).toHaveURL(/\/app\/search\?q=/);
    await expect(page.getByRole('heading', { name: 'Resultados da pesquisa' })).toBeVisible();
    const tabs = page.getByRole('tablist', { name: 'Tipos de resultado' }).getByRole('tab');
    await expect(tabs).toHaveText(['Todos', 'Tarefas', 'Prazos', 'Audiências', 'Eventos', 'Judiciais', 'Extrajudiciais', 'Recursos', 'Desdobramentos', 'Atendimentos', 'Contatos']);
    const main = page.locator('main');
    await expect(main.locator(`a[href="/app/contacts/${c.id}/data"]`)).toBeVisible();
    for (const t of [`Tarefa ${tok}`, `Prazo ${tok}`, `Atendimento ${tok}`]) await expect(main.getByRole('link', { name: t, exact: true })).toBeVisible();
    for (const record of [m, caseMatter, priv]) await expect(main.locator(`a[href="/app/matters/${record.id}"]`)).toHaveText(record.title);
    const expectTab = async (tab: string, visible: string[], hidden: string[]) => {
      await page.getByRole('tab', { name: tab, exact: true }).click();
      for (const v of visible) await expect(main.getByRole('link', { name: v, exact: true })).toBeVisible();
      for (const h of hidden) await expect(main.getByRole('link', { name: h, exact: true })).toHaveCount(0);
    };
    await expectTab('Tarefas', [`Tarefa ${tok}`], [`Prazo ${tok}`, `Contato ${tok}`]);
    await expectTab('Prazos', [`Prazo ${tok}`], [`Tarefa ${tok}`]);
    await expectTab('Judiciais', [], []);
    await expect(main.locator(`a[href="/app/matters/${m.id}"]`)).toBeVisible();
    await expect(main.locator(`a[href="/app/matters/${caseMatter.id}"]`)).toHaveCount(0);
    await expectTab('Extrajudiciais', [], []);
    await expect(main.locator(`a[href="/app/matters/${caseMatter.id}"]`)).toBeVisible();
    await expect(main.locator(`a[href="/app/matters/${m.id}"]`)).toHaveCount(0);
    await expectTab('Atendimentos', [`Atendimento ${tok}`], [`Contato ${tok}`]);
    await expectTab('Contatos', [`Contato ${tok}`], [`Processo ${tok}`]);
    await expectTab('Audiências', [], [`Prazo ${tok}`, `Tarefa ${tok}`]);
    await expect(page.getByText('Nenhum resultado encontrado')).toBeVisible();
    // clicar no resultado abre o registro
    await page.getByRole('tab', { name: 'Judiciais', exact: true }).click();
    await main.locator(`a[href="/app/matters/${m.id}"]`).click();
    await expect(page).toHaveURL(new RegExp(`/app/matters/${m.id}`));

    // Visibilidade: usuário não envolvido não vê o processo privado; outro escritório não vê nada.
    const sup = await pageAs(browser, U.supervisionado);
    const rs = await api(sup).get(`/search?q=${tok}`);
    const titles = (rs as { title: string }[]).map((r) => r.title);
    expect(titles).toContain(m.title);
    expect(JSON.stringify(rs)).not.toContain(priv.id);
    await sup.goto(`/app/search?q=${tok}`);
    await expect(sup.locator(`main a[href="/app/matters/${m.id}"]`)).toBeVisible();
    await expect(sup.locator(`main a[href="/app/matters/${priv.id}"]`)).toHaveCount(0);
    await sup.context().close();

    const oli = await pageAs(browser, U.oliveira);
    expect(await api(oli).get(`/search?q=${tok}`)).toEqual([]);
    await oli.context().close();
  });
});
