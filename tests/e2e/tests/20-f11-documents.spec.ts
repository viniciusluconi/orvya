import { openPageSearch } from './search-helpers';
import { test, expect, api, cpf, createContact, download, expectToastText, sessionFile, U, uid, pickIn } from './20-helpers';

// F-11 Documentos e modelos.
test.describe('F-11 Documentos', () => {
  test.describe.configure({ timeout: 150_000 });
  test.use({ storageState: async ({}, use) => use(await sessionFile(U.coord)) });

  test('upload múltiplo com descrição e download com conteúdo idêntico', async ({ page }) => {
    const sfx = uid();
    const a = api(page);
    const c = await createContact(a, `Cliente Docs ${sfx}`);
    await page.goto(`/app/contacts/${c.id}/documents`);
    await page.locator('main').getByRole('button', { name: 'Adicionar ao contato', exact: true }).first().click();
    await page.getByRole('menuitem', { name: 'Documento', exact: true }).click();
    const dlg = page.getByRole('dialog', { name: 'Adicionar documento' });
    await expect(dlg.getByLabel('Pessoa')).toHaveValue(`Cliente Docs ${sfx}`);
    const f1 = `Conteúdo do contrato ${sfx} — ação`;
    const f2 = `Segundo arquivo ${sfx}\nlinha 2`;
    await dlg.locator('input[type=file]').setInputFiles([
      { name: `contrato-${sfx}.txt`, mimeType: 'text/plain', buffer: Buffer.from(f1) },
      { name: `anexo-${sfx}.txt`, mimeType: 'text/plain', buffer: Buffer.from(f2) },
    ]);
    await expect(dlg.getByText(`contrato-${sfx}.txt`)).toBeVisible();
    await expect(dlg.getByText(`anexo-${sfx}.txt`)).toBeVisible();
    await dlg.locator('#doc-desc').fill(`Docs do cliente ${sfx}`);
    await expect(dlg.getByText(/caracteres restantes/)).toBeVisible();
    await dlg.getByRole('button', { name: 'Salvar' }).click();
    await expectToastText(page, '2 documentos foram adicionados.');
    await expect(page.getByRole('link', { name: /^Documentos \(2\)/ })).toBeVisible();

    await page.goto('/app/documents');
    await (await openPageSearch(page, 'Buscar documentos')).fill(`Docs do cliente ${sfx}`);
    const rows = page.getByRole('row').filter({ hasText: `Docs do cliente ${sfx}` });
    await expect(rows).toHaveCount(2);
    // O contador surge com o filtro aplicado e desloca as linhas: só depois disso o hover é estável.
    await expect(page.getByText('2 documentos', { exact: true })).toBeVisible();
    const list = await a.get(`/documents?q=${encodeURIComponent(`Docs do cliente ${sfx}`)}`);
    const items = (list.items ?? list) as { id: string; fileName: string }[];
    const row = rows.filter({ hasText: `contrato-${sfx}.txt` });
    await row.hover();
    const button = row.getByRole('button', { name: 'Baixar' });
    await button.focus(); // Mantém as ações acessíveis durante a atualização da listagem.
    const d = await download(page, () => button.click());
    const body = d.body.toString('utf8');
    expect([f1, f2]).toContain(body);
    expect(d.name).toMatch(new RegExp(`(contrato|anexo)-${sfx}\\.txt`));
    // API: download do outro arquivo também confere
    const other = items.find((x) => x.fileName === `anexo-${sfx}.txt`)!;
    const r = await a.raw('GET', `/documents/${other.id}/download`);
    expect(r.status()).toBe(200);
    expect((await r.body()).toString('utf8')).toBe(f2);
  });

  test('link externo salvo e aberto em nova aba', async ({ page }) => {
    const sfx = uid();
    const a = api(page);
    const client = await createContact(a, `Cliente Link ${sfx}`);
    // O "Novo documento" da página Documentos não cria link (só "Enviar documento" e "Gerar documento"); o link vem da API.
    await page.goto('/app/documents');
    await page.locator('main').getByRole('button', { name: 'Novo documento' }).first().click();
    await expect(page.getByRole('menuitem', { name: 'Enviar documento', exact: true })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Link' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await a.post('/documents/link', { url: `https://example.com/orvya-${sfx}`, description: `Link externo ${sfx}`, contactId: client.id });
    await page.reload();
    await (await openPageSearch(page, 'Buscar documentos')).fill(`Link externo ${sfx}`);
    const row = page.getByRole('row').filter({ hasText: `Link externo ${sfx}` });
    await expect(row).toBeVisible();
    await expect(page.getByText('1 documento', { exact: true })).toBeVisible();
    await row.hover();
    const button = row.getByRole('button', { name: 'Abrir link' });
    await button.focus();
    const [popup] = await Promise.all([page.context().waitForEvent('page'), button.click()]);
    await expect.poll(() => popup.url()).toContain(`orvya-${sfx}`);
    await popup.close();
  });

  test('gera a partir de modelo existente nos formatos Word e PDF', async ({ page }) => {
    const sfx = uid();
    const a = api(page);
    const name = `Outorgante Silva ${sfx}`;
    await createContact(a, name, { documents: { cpf: cpf() } });
    // Escritórios novos não têm modelos: cadastra um com as variáveis do cliente.
    const template = `Procuração PF ${sfx}`;
    await a.post('/document-templates', { title: template, contentHtml: '<p>Outorgante: {{cliente.nome}}, CPF {{cliente.cpf}}.</p>' });
    await page.goto('/app/documents');
    for (const format of ['DOCX', 'PDF'] as const) {
      // "Gerar documento" fica só no menu "Novo documento".
      await page.getByRole('button', { name: 'Novo documento', exact: true }).first().click();
      await page.getByRole('menuitem', { name: 'Gerar documento', exact: true }).click();
      const dlg = page.getByRole('dialog', { name: 'Gerar documento', exact: true });
      await dlg.locator('#generated-template').selectOption({ label: template });
      await dlg.locator('#generated-title').fill(`Procuração ${sfx} ${format}`);
      await pickIn(page, dlg.getByLabel('Pessoa'), name);
      await dlg.getByRole('radio', { name: format === 'DOCX' ? 'Word (.docx)' : 'PDF', exact: true }).check();
      const file = await download(page, () => dlg.getByRole('button', { name: 'Gerar documento', exact: true }).click());
      expect(file.body.subarray(0, format === 'PDF' ? 4 : 2).toString()).toBe(format === 'PDF' ? '%PDF' : 'PK');
      await expect(dlg).not.toBeVisible();
    }
    const list = await a.get(`/documents?q=${encodeURIComponent(`Procuração ${sfx}`)}`);
    expect(list.items).toHaveLength(2);
    expect(list.items.every((d: { kind: string }) => d.kind === 'STANDARD')).toBe(true);
  });
});
