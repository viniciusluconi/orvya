import { openPageSearch } from './search-helpers';
import { catalogTitle } from './activity-titles';
import type { Page } from '@playwright/test';
import { test, expect, api, createContact, createMatter, expectToastText, pageAs, sessionFile, today, U, uid } from './20-helpers';

// F-09 Processos — CRUD, regras e detalhe.
test.describe('F-09 Processos', () => {
  test.describe.configure({ timeout: 150_000 });
  test.use({ storageState: async ({}, use) => use(await sessionFile(U.coord)) });

  /** Seleciona uma opção do Autocomplete (combobox) digitando o texto. */
  async function pick(page: Page, combo: ReturnType<Page['getByRole']>, text: string, option: string | RegExp = text) {
    await combo.click();
    await combo.fill(text);
    const name = typeof option === 'string' ? new RegExp(`^${option.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) : option;
    await page.getByRole('listbox').getByRole('option', { name }).first().click();
  }

  test('criar processo: partes por polo, cliente marcado na linha, linha incompleta bloqueia e qualificação criável', async ({ page }) => {
    const sfx = uid();
    const a = api(page);
    const client = await createContact(a, `Cliente Proc ${sfx}`);
    await page.goto('/app/matters/new?type=LAWSUIT');
    await expect(page.getByRole('heading', { name: 'Adicionar processo' })).toBeVisible();
    // A ficha é automática: só existe depois de salvar, sem campo no formulário.
    await expect(page.getByLabel('Ficha', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('radio', { name: 'Judicial', exact: true })).toBeChecked();
    // O cadastro começa pelo tipo e pelo número do processo.
    await expect(page.getByLabel('Número do processo', { exact: true })).toBeVisible();

    const active = page.getByRole('region', { name: 'Polo ativo' });
    const passive = page.getByRole('region', { name: 'Polo passivo' });
    await pick(page, active.getByRole('combobox', { name: 'Parte 1 do polo ativo' }), `Cliente Proc ${sfx}`);
    await active.getByRole('checkbox', { name: 'Parte 1 do polo ativo é cliente' }).check();
    await pick(page, active.getByRole('combobox', { name: 'Qualificação da parte 1 do polo ativo' }), 'Autor', /^Autor/);
    // O polo passivo, ainda sem qualificação, recebe automaticamente a oposta.
    await expect(passive.getByRole('combobox', { name: 'Qualificação da parte 1 do polo passivo' })).toHaveValue('Réu');

    // Linha incompleta (qualificação sem nome) bloqueia o salvamento.
    await page.getByRole('button', { name: 'Salvar' }).click();
    await expectToastText(page, 'Revise os campos indicados');
    await expect(page.getByText('Informe o nome do envolvido')).toBeVisible();
    await expect(page).toHaveURL(/\/matters\/new/);

    // Parte criada na hora ("Adicionar <texto>").
    await pick(page, passive.getByRole('combobox', { name: 'Parte 1 do polo passivo' }), `Réu Novo ${sfx}`, `Adicionar ${`Réu Novo ${sfx}`}`);
    // Segunda parte do polo passivo, com qualificação nova do escritório ("Adicionar <texto>").
    await page.getByRole('button', { name: 'Adicionar ao polo passivo' }).click();
    await pick(page, passive.getByRole('combobox', { name: 'Parte 2 do polo passivo' }), `Assistente ${sfx}`, `Adicionar Assistente ${sfx}`);
    const newRole = `Assistente técnico ${sfx}`;
    await pick(page, passive.getByRole('combobox', { name: 'Qualificação da parte 2 do polo passivo' }), newRole, `Adicionar ${newRole}`);
    await expect(passive.getByRole('combobox', { name: 'Qualificação da parte 2 do polo passivo' })).toHaveValue(newRole);

    await page.getByRole('button', { name: 'Salvar' }).click();
    await expectToastText(page, 'O processo foi adicionado.');
    await expect(page).toHaveURL(/\/app\/matters\/[^/?]+\?isNew=true/);
    const id = new URL(page.url()).pathname.split('/').at(-1)!;

    await expect(page.getByRole('heading', { level: 1, name: `Cliente Proc ${sfx} x Réu Novo ${sfx}` })).toBeVisible();
    await expect(page.getByText(`Cliente Proc ${sfx}`).first()).toBeVisible();
    for (const t of ['Visão geral', 'Andamentos', 'Atividades']) await expect(page.getByRole('navigation', { name: 'Seções do processo' }).getByRole('link', { name: t, exact: true })).toBeVisible();
    for (const c of ['Dados processuais', 'Partes e envolvidos', 'Últimos andamentos', 'Próximas atividades', 'Responsável e acesso', 'Processos relacionados', 'Atendimentos']) await expect(page.getByRole('heading', { name: c, exact: true })).toBeVisible();

    const m = await a.get(`/matters/${id}`);
    expect(m.recordNumber).toMatch(/^\d{4}$/);
    await expect(page.getByText(`Ficha ${m.recordNumber}`, { exact: true })).toBeVisible();
    const dataCard = page.locator('[data-slot="card"]').filter({ has: page.getByRole('heading', { name: 'Dados processuais', exact: true }) });
    await expect(dataCard.getByText(m.recordNumber, { exact: true })).toBeVisible();
    await expect(dataCard.getByRole('button', { name: /(?:Mais|Menos) detalhes/i })).toHaveCount(0);
    const roles = m.parties.map((p: { roleName: string; isClient: boolean; contactName: string }) => `${p.isClient ? 'C' : 'E'}:${p.roleName}:${p.contactName}`);
    expect(roles).toContain(`C:Autor:Cliente Proc ${sfx}`);
    expect(roles).toContain(`E:Réu:Réu Novo ${sfx}`);
    expect(roles).toContain(`E:${newRole}:Assistente ${sfx}`);
    expect(m.parties.find((p: { contactId: string }) => p.contactId === client.id)).toBeTruthy();
    const poles = Object.fromEntries(m.parties.map((p: { contactName: string; pole: string }) => [p.contactName, p.pole]));
    expect(poles).toMatchObject({ [`Cliente Proc ${sfx}`]: 'ACTIVE', [`Réu Novo ${sfx}`]: 'PASSIVE', [`Assistente ${sfx}`]: 'PASSIVE' });

    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: m.title })).toBeVisible();
  });

  test('menu ⋮: apensar, alterar instância, editar, encerrar/reativar e relatório (PDF) pela API', async ({ page }) => {
    const sfx = uid();
    const a = api(page);
    const c = await createContact(a, `Cliente Menu ${sfx}`);
    const main = await createMatter(a, `Principal ${sfx}`, c.id);
    const childClient = await createContact(a, `Cliente Apenso ${sfx}`);
    const child = await createMatter(a, `Apenso ${sfx}`, childClient.id);
    await page.goto(`/app/matters/${main.id}`);
    await expect(page.getByRole('heading', { level: 1, name: main.title })).toBeVisible();
    const more = page.getByRole('button', { name: 'Mais ações' });

    await more.click();
    await page.getByRole('menuitem', { name: 'Apensar outro processo a este' }).click();
    const dlg = page.getByRole('dialog', { name: 'Apensar outro processo a este' });
    await pick(page, dlg.getByRole('combobox', { name: 'Processo' }), child.title);
    await dlg.getByRole('button', { name: 'Apensar' }).click();
    await expectToastText(page, 'Apenso registrado.');
    await expect(page.locator('section').filter({ has: page.getByRole('heading', { name: 'Processos relacionados', exact: true }) }).getByRole('link', { name: child.title, exact: true })).toBeVisible();

    await more.click();
    await page.getByRole('menuitem', { name: 'Alterar instância atual' }).click();
    const inst = page.getByRole('dialog', { name: 'Alterar instância atual' });
    await inst.locator('#cur-inst').selectOption('SECOND');
    await inst.getByRole('button', { name: 'Salvar' }).click();
    await expectToastText(page, 'Instância atual alterada.');
    await expect.poll(async () => (await a.get(`/matters/${main.id}`)).instance).toBe('SECOND');

    await more.click();
    await page.getByRole('menuitem', { name: 'Encerrar' }).click();
    await page.getByRole('button', { name: 'Encerrar processo', exact: true }).click();
    await expectToastText(page, 'O processo foi encerrado.');
    await expect(page.locator('main').getByText('Encerrado', { exact: true }).first()).toBeVisible();
    await more.click();
    await page.getByRole('menuitem', { name: 'Ativar' }).click();
    await expectToastText(page, 'O processo foi ativado.');
    await expect(page.locator('main').getByText('Ativo', { exact: true }).first()).toBeVisible();

    // Relatório em PDF: saiu do menu do processo, mas a API segue devolvendo um PDF válido.
    await more.click();
    await expect(page.getByRole('menuitem', { name: 'Imprimir relatório' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    const rr = await a.raw('GET', `/matters/${main.id}/report`);
    expect(rr.status()).toBe(200);
    expect(rr.headers()['content-type']).toContain('application/pdf');
    expect((await rr.body()).subarray(0, 4).toString()).toBe('%PDF');

    await more.click();
    await page.getByRole('menuitem', { name: 'Editar' }).click();
    // A edição abre em painel sobre o processo; o título segue derivado das partes, sem campo próprio.
    await expect(page).toHaveURL(new RegExp(`/app/matters/${main.id}$`));
    const editData = page.getByRole('dialog', { name: 'Editar dados processuais' });
    await expect(editData).toBeVisible();
    await expect(editData.locator('#m-title')).toHaveCount(0);
    await editData.getByRole('button', { name: 'Cancelar', exact: true }).click();
    await page.getByRole('button', { name: 'Editar assunto e observações', exact: true }).click();
    const editText = page.getByRole('dialog', { name: 'Editar assunto e observações' });
    await editText.locator('#m-subject').fill(`Objeto editado ${sfx}`);
    await editText.getByRole('button', { name: 'Salvar alterações', exact: true }).click();
    await expect(editText).not.toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: main.title })).toBeVisible();
    expect((await a.get(`/matters/${main.id}`)).subject).toBe(`Objeto editado ${sfx}`);
  });

  test('menu +: abre modais vinculados (Tarefa, Documento) sem andamento manual nem financeiro', async ({ page }) => {
    const sfx = uid();
    const a = api(page);
    const c = await createContact(a, `Cliente Mais ${sfx}`);
    const m = await createMatter(a, `Processo Mais ${sfx}`, c.id);
    await page.goto(`/app/matters/${m.id}`);
    const plus = page.locator('main').getByRole('button', { name: 'Adicionar ao processo', exact: true });

    // Andamento manual e lançamentos financeiros saíram do menu: ficam na Visão geral, em Andamentos e em Financeiro.
    await plus.click();
    await expect(page.getByRole('menu')).toBeVisible();
    await expect(page.getByRole('menuitem', { name: /^(Andamento manual|Honorário|Honorário com % no êxito|Despesa)$/ })).toHaveCount(0);
    await page.keyboard.press('Escape');

    for (const [item, title] of [['Tarefa', 'Adicionar tarefa'], ['Documento', 'Adicionar documento']] as const) {
      await plus.click();
      await page.getByRole('menuitem', { name: item, exact: true }).click();
      const dlg = page.getByRole('dialog', { name: title });
      await expect(dlg).toBeVisible();
      // processo pré-preenchido
      await expect.poll(() => dlg.locator('input').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value))).toContain(m.title);
      // cliente principal do processo também vem pré-preenchido nos lançamentos/documentos
      if (item !== 'Tarefa') await expect(dlg.getByLabel('Pessoa')).toHaveValue(`Cliente Mais ${sfx}`);
      await dlg.getByRole('button', { name: 'Cancelar' }).click();
      const leave = page.getByRole('button', { name: 'SAIR MESMO ASSIM' });
      if (await leave.isVisible().catch(() => false)) await leave.click();
      await expect(dlg).toHaveCount(0);
    }

    await page.locator('main').getByRole('button', { name: 'Adicionar andamento manual' }).click();
    const hist = page.getByRole('dialog', { name: 'Adicionar andamento' });
    await hist.getByRole('textbox', { name: 'Texto do andamento' }).fill(`Andamento manual ${sfx}`);
    await hist.getByRole('button', { name: 'Salvar' }).click();
    await expectToastText(page, 'O andamento foi adicionado.');
    await page.getByRole('navigation', { name: 'Seções do processo' }).getByRole('link', { name: 'Andamentos', exact: true }).click();
    await expect(page.getByText(`Andamento manual ${sfx}`).first()).toBeVisible();
  });

  test('excluir sem financeiro: diálogo de cascata, toast e volta à Área de trabalho', async ({ page }) => {
    const sfx = uid();
    const a = api(page);
    const me = await a.me();
    const c = await createContact(a, `Cliente Excl ${sfx}`);
    const m = await createMatter(a, `Excluir ${sfx}`, c.id);
    const dl = await a.post('/activities', { ...await catalogTitle(a, 'DEADLINE', `Prazo cascata ${sfx}`), dueDate: today(), responsibleId: me.user.id, matterId: m.id });
    await page.goto(`/app/matters/${m.id}`);
    await page.getByRole('button', { name: 'Mais ações' }).click();
    await page.getByRole('menuitem', { name: 'Excluir' }).click();
    const dlg = page.getByRole('dialog', { name: `Excluir ${m.title}?` });
    await expect(dlg).toContainText('O processo vai para a lixeira, onde fica por 30 dias, com partes, andamentos, prazos, audiências');
    await expect(dlg).toContainText('Contatos, atendimentos, tarefas, eventos, documentos e processos apensados são mantidos, sem o vínculo.');
    await dlg.getByRole('button', { name: 'Excluir processo' }).click();
    await expectToastText(page, 'O processo foi excluído');
    await expect(page).toHaveURL(/\/app\/workspace/);
    expect((await a.raw('GET', `/matters/${m.id}`)).status()).toBe(404);
    expect((await a.raw('GET', `/activities/${dl.id}`)).status()).toBe(404);
    expect((await a.raw('GET', `/contacts/${c.id}`)).status()).toBe(200);
  });

  test('excluir com lançamento financeiro → 409 com mensagem', async ({ page }) => {
    const sfx = uid();
    const a = api(page);
    const c = await createContact(a, `Cliente Fin ${sfx}`);
    const m = await createMatter(a, `Com financeiro ${sfx}`, c.id);
    const accounts = await a.get('/financial/accounts');
    const cats = await a.get('/financial/categories');
    const cat = cats.items.find((x: { name: string }) => x.name === 'Honorários');
    await a.post('/financial/entries', { direction: 'IN', kind: 'STANDALONE', dueDate: today(), counterpartId: c.id, description: `Entrada ${sfx}`, value: '100.00', categoryId: cat.id, accountId: accounts[0].id, matterId: m.id });
    const r = await a.raw('DELETE', `/matters/${m.id}`);
    expect(r.status()).toBe(409);
    expect(JSON.stringify(await r.json())).toContain('Não é possível excluir processos com lançamentos financeiros vinculados.');
    await page.goto(`/app/matters/${m.id}`);
    await page.getByRole('button', { name: 'Mais ações' }).click();
    await page.getByRole('menuitem', { name: 'Excluir' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Excluir processo' }).click();
    await expectToastText(page, 'Não é possível excluir processos com lançamentos financeiros vinculados.');
    expect((await a.raw('GET', `/matters/${m.id}`)).status()).toBe(200);
  });

  test('lista: busca, contador, filtros avançados com chips e ação em lote assíncrona', async ({ page }) => {
    const sfx = uid();
    const a = api(page);
    const c = await createContact(a, `Cliente Lote ${sfx}`);
    const m1 = await createMatter(a, `Lote ${sfx} um`, c.id);
    const m2 = await createMatter(a, `Lote ${sfx} dois`, c.id);
    await a.post('/matters', { type: 'CASE', title: `Lote ${sfx} caso`, parties: [{ contactId: c.id, roleName: 'Cliente', isClient: true, isMainClient: true }], responsibleId: (await a.me()).user.id, visibility: 'PUBLIC' });
    await page.goto('/app/matters');
    await expect(page.getByRole('heading', { name: 'Processos' })).toBeVisible();
    await (await openPageSearch(page, 'Pesquisar processos')).fill(`Lote ${sfx}`);
    await expect(page.getByText(/^3 de \d+ processos$/)).toBeVisible();

    await page.getByRole('button', { name: 'Filtros avançados' }).click();
    await page.getByRole('checkbox', { name: 'Judicial', exact: true }).check();
    await page.getByRole('button', { name: /^aplicar$/i }).click();
    const chip = page.getByText('Judicial', { exact: true });
    await expect(chip).toBeVisible();
    await expect(page.getByText(/^2 de \d+ processos$/)).toBeVisible();

    await page.getByLabel('Selecionar todos').check();
    const bulk = page.getByRole('region', { name: 'Ações em lote' });
    await bulk.getByRole('button', { name: 'Ações' }).click();
    await page.getByRole('menuitem', { name: 'Encerrar' }).click();
    await page.getByRole('button', { name: 'Encerrar processos', exact: true }).click();
    // Um único aviso do envio à conclusão: "Encerrando 2 processos…" → resultado.
    await expectToastText(page, '2 processos encerrados com sucesso.');
    await expect.poll(async () => (await a.get(`/matters/${m1.id}`)).status).toBe('CLOSED');
    expect((await a.get(`/matters/${m2.id}`)).status).toBe('CLOSED');
    // Ativos (padrão) → não aparecem mais
    await expect(page.getByText(/^0 de \d+ processos$/)).toBeVisible();
  });

  test('visibilidade PRIVATE: usuário não envolvido recebe 404 e não vê na lista/busca', async ({ page, browser }) => {
    const sfx = uid();
    const a = api(page);
    const c = await createContact(a, `Cliente Priv ${sfx}`);
    const m = await createMatter(a, `Sigiloso ${sfx}`, c.id, { visibility: 'PRIVATE' });
    const other = await pageAs(browser, U.autonomo);
    const b = api(other);
    expect((await b.raw('GET', `/matters/${m.id}`)).status()).toBe(404);
    expect((await b.raw('GET', `/matters/${m.id}/overview`)).status()).toBe(404);
    const list = await b.post('/matters/search', { q: m.title, status: 'ALL' });
    expect(list.items).toHaveLength(0);
    const gs = await b.get(`/search?q=${encodeURIComponent(m.title)}`);
    expect(JSON.stringify(gs)).not.toContain(m.id);
    await other.goto(`/app/matters/${m.id}`);
    await expect(other.getByText('Processo não encontrado')).toBeVisible();
    await other.context().close();
    // O criador continua vendo
    expect((await a.raw('GET', `/matters/${m.id}`)).status()).toBe(200);
  });

  test('valores: R$ 10.000,00 com IPCA desde 01/2025 e juros 1% a.m. → "Atualizar valores"', async ({ page }) => {
    const sfx = uid();
    const a = api(page);
    const c = await createContact(a, `Cliente Valores ${sfx}`);
    const m = await createMatter(a, `Valores ${sfx}`, c.id);
    const d = await a.post(`/matters/${m.id}/demands`, { subject: `Danos ${sfx}`, originalValue: '10000.00', baseDate: '2025-01-01', indexCode: 'IPCA', interestType: 1, interestPct: '1' });
    expect(d).toBeTruthy();
    await page.goto(`/app/matters/${m.id}?tab=financial`);
    await page.getByRole('button', { name: 'Atualizar valores' }).click();
    await expectToastText(page, /Valores atualizados/);
    const rows = await a.get(`/matters/${m.id}/demands`);
    const items = rows.items ?? rows;
    const row = items.find((x: { subject: string }) => x.subject === `Danos ${sfx}`);
    const corrected = Number(row.correctedValue);
    // juros simples de 1% a.m. sobre o original por ~21 meses + correção IPCA positiva
    expect(corrected).toBeGreaterThan(10000 * 1.2);
    expect(corrected).toBeLessThan(10000 * 1.6);
  });
});
