import { openPageSearch } from './search-helpers';
import { test, expect, api, createContact, createMatter, expectToastText, sessionFile, today, U, uid } from './20-helpers';

// F-14 Publicações (MVP com importação).
test.describe('F-14 Publicações', () => {
  test.describe.configure({ timeout: 180_000 });
  test.use({ storageState: async ({}, use) => use(await sessionFile(U.coord)) });

  test('nome de pesquisa, importar CSV, adicionar atividade com prazo (CONCLUÍDA), dispensar (DISPENSADA) e alertas', async ({ page }) => {
    const sfx = uid();
    const a = api(page);
    const me = await a.me();
    const c = await createContact(a, `Cliente Pub ${sfx}`);
    const matter = await createMatter(a, `Processo Pub ${sfx}`, c.id);
    let searchId: string | undefined;
    try {
      // Cadastrar nome de pesquisa
      await page.goto('/app/publications/settings');
      await page.getByRole('button', { name: 'Cadastrar nome' }).click();
      const dlg = page.getByRole('dialog', { name: 'Adicionar pesquisa em diários oficiais' });
      await dlg.locator('#ps-name').fill(`Advogada Pesquisa ${sfx}`);
      await dlg.getByRole('radio', { name: 'Não', exact: true }).click();
      await dlg.locator('#ps-oab').fill('123456');
      await dlg.locator('#ps-uf').selectOption('SP');
      await dlg.getByText(me.user.name, { exact: true }).click();
      await dlg.getByRole('button', { name: 'Salvar' }).click();
      await expectToastText(page, /Pesquisa cadastrada/);
      await expect(page.getByRole('row').filter({ hasText: `Advogada Pesquisa ${sfx}` })).toBeVisible();
      const searches = await a.get('/publication-searches');
      searchId = (searches.items ?? searches).find((x: { name: string }) => x.name === `Advogada Pesquisa ${sfx}`)?.id;
      expect(searchId).toBeTruthy();

      // Importar CSV (arquivo)
      const alertsBefore = (await a.get('/alerts?category=PUBLICATION&limit=50')).total as number;
      const d = today().split('-').reverse().join('/');
      const p1 = `Intimação ${sfx}: manifeste-se a parte autora no prazo de 15 dias sobre o laudo.`;
      const p2 = `Despacho ${sfx}: ciência às partes do retorno dos autos.`;
      const csv = `data;diario;conteudo;cnj\n${d};DJE-SP;"${p1}";\n${d};DJE-RJ;"${p2}";\n`;
      await page.goto('/app/publications');
      await page.getByRole('button', { name: /Importar/ }).first().click();
      const imp = page.getByRole('dialog', { name: 'Importar publicações' });
      await imp.locator('input[type=file]').setInputFiles({ name: `pubs-${sfx}.csv`, mimeType: 'text/csv', buffer: Buffer.from(csv) });
      await imp.getByRole('button', { name: /^Importar/ }).click();
      await expectToastText(page, '2 publicação(ões) importada(s).');
      await expect.poll(async () => (await a.get('/alerts?category=PUBLICATION&limit=50')).total).toBeGreaterThan(alertsBefore);
      const alerts = await a.get('/alerts?category=PUBLICATION&limit=5');
      expect(alerts.items[0].title).toMatch(/novas? publicaç(ão|ões) recebidas?/);

      const search = (await openPageSearch(page, 'Pesquisar publicações'));
      await search.fill(`Intimação ${sfx}`);
      await search.press('Enter');
      const card1 = page.getByRole('list', { name: 'Publicações', exact: true }).getByRole('listitem').filter({ hasText: p1 });
      await expect(card1).toBeVisible();
      // As recebidas não levam o selo de situação.
      await expect(card1.getByText('Recebida', { exact: true })).toHaveCount(0);

      // Adicionar atividade (prazo) no processo e concluir
      await card1.hover();
      await card1.getByRole('button', { name: 'Adicionar atividade' }).click();
      const asg = page.getByRole('dialog', { name: 'Adicionar atividade' });
      const mInput = asg.locator('#assign-matter');
      await mInput.click();
      await mInput.fill(matter.title);
      await page.getByRole('listbox').getByRole('option', { name: matter.title }).first().click();
      // analisa o texto e garante 1 prazo marcado
      await expect(asg.getByRole('checkbox', { name: /^Criar atividade/ }).first().or(asg.getByText(/Nenhum prazo ou audiência/))).toBeVisible({ timeout: 30_000 });
      const boxes = asg.getByRole('checkbox', { name: /^Criar atividade/ });
      if ((await boxes.count()) === 0) {
        await asg.getByRole('button', { name: 'Adicionar atividade' }).click();
        const title = asg.getByRole('textbox').nth(1);
        await title.fill(`Prazo manifestação ${sfx}`);
        await asg.getByPlaceholder('Digite a data').first().fill(d);
      }
      await expect(boxes.first()).toBeChecked();
      const types = await asg.locator('select').first().inputValue();
      if (types !== 'DEADLINE') await asg.locator('select').first().selectOption('DEADLINE');
      const dateInput = asg.getByPlaceholder('Digite a data').first();
      if (!(await dateInput.inputValue())) await dateInput.fill(d);
      await asg.getByRole('button', { name: 'Salvar e concluir' }).click();
      await expectToastText(page, /\d+ atividade\(s\) criada\(s\) e publicação concluída\./);
      const pubs = await a.get(`/publications?status=ASSIGNED&q=${encodeURIComponent(`Intimação ${sfx}`)}`);
      expect(pubs.items).toHaveLength(1);
      expect(pubs.items[0].status).toBe('ASSIGNED');
      expect(pubs.items[0].matter?.id ?? pubs.items[0].matterId).toBe(matter.id);
      const acts = await a.get(`/activities?matterId=${matter.id}&types=DEADLINE`);
      expect((acts.items ?? acts).length).toBeGreaterThanOrEqual(1);
      await page.getByRole('tab', { name: /^Concluídas/ }).click();
      await search.fill(`Intimação ${sfx}`);
      await search.press('Enter');
      await expect(page.getByRole('list', { name: 'Publicações', exact: true }).getByRole('listitem').filter({ hasText: p1 }).getByText(matter.title)).toBeVisible();

      // Dispensar
      await page.getByRole('tab', { name: /^Recebidas/ }).click();
      await search.fill(`Despacho ${sfx}`);
      await search.press('Enter');
      const card2 = page.getByRole('list', { name: 'Publicações', exact: true }).getByRole('listitem').filter({ hasText: p2 });
      await card2.hover();
      await card2.getByRole('button', { name: 'Dispensar' }).click();
      await page.getByRole('dialog', { name: 'Dispensar publicação?' }).getByRole('button', { name: 'Dispensar' }).click();
      await expectToastText(page, 'A publicação foi dispensada.');
      const rej = await a.get(`/publications?status=REJECTED&q=${encodeURIComponent(`Despacho ${sfx}`)}`);
      expect(rej.items).toHaveLength(1);
      expect(rej.items[0].status).toBe('REJECTED');
      await page.getByRole('tab', { name: /^Dispensadas/ }).click();
      await expect(page.getByRole('list', { name: 'Publicações', exact: true }).getByRole('listitem').filter({ hasText: p2 }).getByText('Dispensada', { exact: true })).toBeVisible();
    } finally {
      if (searchId) await a.raw('DELETE', `/publication-searches/${searchId}`);
    }
  });
});
