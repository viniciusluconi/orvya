import { openPageSearch } from './search-helpers';
import { test, expect, api, cnpj, cpf, createContact, createMatter, expectToastText, sessionFile, U, uid } from './20-helpers';

// F-08 Contatos — CRUD completo.
test.describe('F-08 Contatos', () => {
  test.describe.configure({ timeout: 120_000 });
  test.use({ storageState: async ({}, use) => use(await sessionFile(U.coord)) });

  test('cria PF com telefones/e-mails/endereço repetíveis e mostra o detalhe com o cadastro e as abas de vínculos', async ({ page }) => {
    const sfx = uid();
    const name = `Joaquim Conceição ${sfx}`;
    await page.goto('/app/contacts/new');
    await expect(page.getByRole('heading', { name: 'Adicionar contato' })).toBeVisible();
    await page.locator('#c-name').fill(name);
    await page.locator('#c-nick').fill(`Quim${sfx}`);

    await page.getByRole('button', { name: 'Adicionar telefone' }).click();
    await page.getByRole('button', { name: 'Adicionar telefone' }).click();
    const phones = page.getByLabel('Número de telefone');
    await expect(phones).toHaveCount(2);
    await phones.nth(0).fill('11987654321');
    await phones.nth(1).fill('1133334444');

    await page.getByRole('button', { name: 'Adicionar email' }).click();
    await page.getByRole('button', { name: 'Adicionar email' }).click();
    const emails = page.getByLabel('E-mail', { exact: true });
    await emails.nth(0).fill(`a.${sfx}@exemplo.com.br`);
    await emails.nth(1).fill(`b.${sfx}@exemplo.com.br`);

    await page.getByRole('button', { name: 'Adicionar endereço' }).click();
    await page.getByLabel('CEP').fill('01001000');
    // ViaCEP pode autocompletar (online) ou falhar (offline) — preenchemos o que faltar.
    await page.waitForTimeout(1500);
    const fillIfEmpty = async (label: string, v: string) => {
      const el = page.getByLabel(label, { exact: true });
      if (!(await el.inputValue())) await el.fill(v);
    };
    await fillIfEmpty('Rua', 'Praça da Sé');
    await page.getByLabel('Número', { exact: true }).fill('100');
    await fillIfEmpty('Bairro', 'Sé');
    await fillIfEmpty('Cidade', 'São Paulo');
    if (!(await page.getByLabel('Estado', { exact: true }).inputValue())) await page.getByLabel('Estado', { exact: true }).selectOption('SP');

    // Dados complementares, outros documentos, conta bancária e comentários começam recolhidos (accordion).
    await expect(page.getByRole('heading', { name: 'Dados complementares' })).toBeVisible();
    for (const section of ['Dados complementares', 'Outros documentos', 'Conta bancária', 'Comentários']) {
      await expect(page.getByRole('button', { name: section, exact: true })).toHaveAttribute('aria-expanded', 'false');
    }
    await expect(page.locator('#c-prof')).toBeHidden();
    await page.getByRole('button', { name: 'Dados complementares', exact: true }).click();
    await page.locator('#c-prof').fill('Engenheiro');
    await page.getByRole('button', { name: 'Conta bancária', exact: true }).click();
    await page.locator('#c-bank').fill('341');
    await page.getByLabel('Contato falecido?').check();
    await page.getByLabel('Data do óbito').fill('01/02/2025');

    // Documentos são preenchidos na seção Identificação, no mesmo formulário.
    const doc = cpf();
    await page.getByRole('textbox', { name: 'CPF', exact: true }).fill(doc);
    await page.getByLabel('RG número').fill('12.345.678-9');

    await page.getByRole('button', { name: 'Salvar' }).click();
    await expectToastText(page, 'Contato salvo.');
    await expect(page).toHaveURL(/\/app\/contacts\/[^/]+\/data$/);
    await expect(page.getByRole('heading', { name })).toBeVisible();
    await expect(page.getByText(/Criado em \d{2}\/\d{2}\/\d{4}/)).toBeVisible();
    // O perfil é o selo (Badge) no resumo do contato, abaixo do nome (padrão do Chatwoot).
    await expect(page.locator('[data-slot="page-header"] [data-slot="badge"]').filter({ hasText: /^Contato$/ })).toBeVisible();
    // O cadastro fica sempre na coluna central; os vínculos ficam nas abas do painel lateral.
    const tabs = page.getByRole('navigation', { name: 'Abas do contato' }).getByRole('link');
    await expect(tabs).toHaveCount(7);
    for (const t of ['Documentos', 'Atendimentos', 'Processos', 'Despesas', 'Honorários', 'Notificações']) {
      await expect(page.getByRole('navigation', { name: 'Abas do contato' }).getByRole('link', { name: new RegExp(`^${t}`) })).toBeVisible();
    }
    await expect(page.getByText('(11) 98765-4321')).toBeVisible();
    await expect(page.getByText(`b.${sfx}@exemplo.com.br`)).toBeVisible();
    await expect(page.getByText(/Praça da Sé|01001-000/).first()).toBeVisible();

    // Persistência das abas complementares/documentação
    const id = page.url().split('/').at(-2)!;
    const c = await api(page).get(`/contacts/${id}`);
    expect(c.phones).toHaveLength(2);
    expect(c.emails).toHaveLength(2);
    expect(c.addresses).toHaveLength(1);
    expect(c.isDeceased).toBe(true);
    expect(c.deathDate?.slice(0, 10)).toBe('2025-02-01');
    expect(c.profession).toBe('Engenheiro');
    expect(c.bankAccount?.bank).toBe('341');
    expect(c.documents?.cpf).toBe(doc);
    expect(c.documents?.rg?.number).toBe('12.345.678-9');

    // Abas navegáveis
    await page.getByRole('navigation', { name: 'Abas do contato' }).getByRole('link', { name: /^Processos/ }).click();
    await expect(page).toHaveURL(/\/matters$/);
    await page.getByRole('link', { name: /^Honorários/ }).click();
    await expect(page).toHaveURL(/\/honoraries$/);
  });

  test('cria PJ (Empresa obrigatório, Nome fantasia, Simples Nacional) como cliente', async ({ page }) => {
    const sfx = uid();
    const name = `Construtora Ômega ${sfx} Ltda`;
    await page.goto('/app/contacts/new');
    await page.getByRole('button', { name: 'Pessoa jurídica' }).click();
    // Empresa obrigatório
    await page.getByRole('button', { name: 'Salvar' }).click();
    await expectToastText(page, 'Revise os campos indicados');
    await page.getByPlaceholder('Digite o nome da empresa').fill(name);
    await page.locator('#c-nick').fill(`Omega Fantasia ${sfx}`);
    await page.locator('#c-profile').selectOption('CLIENT');
    await page.getByLabel('Optante pelo Simples Nacional').check();
    // Documentos são preenchidos na seção Identificação, no mesmo formulário.
    const doc = cnpj();
    await page.getByLabel('CNPJ', { exact: true }).fill(doc);
    await page.getByRole('button', { name: 'Salvar' }).click();
    await expectToastText(page, 'Contato salvo.');
    await expect(page.locator('[data-slot="page-header"] [data-slot="badge"]').filter({ hasText: /^Cliente$/ })).toBeVisible();
    await expect(page.getByText('Pessoa jurídica')).toBeVisible();
    const id = page.url().split('/').at(-2)!;
    const c = await api(page).get(`/contacts/${id}`);
    expect(c.kind).toBe('COMPANY');
    expect(c.simplesNacional).toBe(true);
    expect(c.documents.cnpj).toBe(doc);

    // Busca por nome fantasia sem acento
    await page.goto('/app/contacts');
    await (await openPageSearch(page, 'Buscar contatos')).fill(`omega fantasia ${sfx}`);
    await expect(page.locator('[data-slot="contact-card"]').filter({ hasText: name })).toBeVisible();
  });

  test('busca sem acentos e por apelido', async ({ page }) => {
    const sfx = uid();
    const a = api(page);
    const name = `Zélia Ávila ${sfx}`;
    await createContact(a, name, { nickname: `Zezinha ${sfx}` });
    await page.goto('/app/contacts');
    const search = (await openPageSearch(page, 'Buscar contatos'));
    await search.fill(`zelia avila ${sfx}`);
    await expect(page.locator('[data-slot="contact-card"]').filter({ hasText: name })).toBeVisible();
    await search.fill(`zezinha ${sfx}`);
    await expect(page.locator('[data-slot="contact-card"]').filter({ hasText: name })).toBeVisible();
  });

  test('excluir pede confirmação e mostra toast; contato com processo ativo → 409', async ({ page }) => {
    const sfx = uid();
    const a = api(page);
    const del = await createContact(a, `Excluível ${sfx}`);
    await page.goto('/app/contacts');
    const filtered = page.waitForResponse(response => {
      const url = new URL(response.url());
      return url.pathname === '/api/v1/contacts' && url.searchParams.get('q') === `Excluível ${sfx}` && response.ok();
    });
    await (await openPageSearch(page, 'Buscar contatos')).fill(`Excluível ${sfx}`);
    await filtered;
    const row = page.locator('[data-slot="contact-card"]').filter({ hasText: `Excluível ${sfx}` });
    await expect(row).toBeVisible();
    await row.getByRole('button', { name: `Expandir Excluível ${sfx}` }).click();
    await row.getByRole('button', { name: 'Excluir', exact: true }).click();
    const dlg = page.getByRole('dialog', { name: 'Excluir contato' });
    await expect(dlg).toContainText(`Confirma a exclusão do contato Excluível ${sfx}?`);
    await dlg.getByRole('button', { name: 'Excluir' }).click();
    await expectToastText(page, 'O contato foi excluído.');
    await expect(row).toHaveCount(0);
    expect((await a.raw('GET', `/contacts/${del.id}`)).status()).toBe(404);

    // Contato vinculado a processo ativo
    const busy = await createContact(a, `Com processo ${sfx}`);
    await createMatter(a, `Processo do contato ${sfx}`, busy.id);
    const r = await a.raw('DELETE', `/contacts/${busy.id}`);
    expect(r.status()).toBe(409);
    expect((await r.json()).message ?? JSON.stringify(await r.json())).toMatch(/vinculado a 1 processo ativo/);
    await page.goto(`/app/contacts/${busy.id}/data`);
    await page.getByRole('button', { name: 'Excluir contato' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Excluir' }).click();
    await expectToastText(page, /vinculado a 1 processo ativo/);
    await expect(page.getByRole('heading', { name: `Com processo ${sfx}` })).toBeVisible();
  });

  test('mesclar dois contatos move vínculos para o contato mantido', async ({ page }) => {
    const sfx = uid();
    const a = api(page);
    const keep = await createContact(a, `Mesclar Mantido ${sfx}`, { emails: [{ type: 'BUSINESS', address: `keep.${sfx}@exemplo.com` }] });
    const dup = await createContact(a, `Mesclar Duplicado ${sfx}`, { phones: [{ type: 'MOBILE_BUSINESS', number: '(11) 91234-5678' }] });
    const matter = await createMatter(a, `Processo mescla ${sfx}`, dup.id);
    const cons = await a.post('/consultations', { clientIds: [dup.id], subject: `Atendimento mescla ${sfx}`, noteHtml: '<p>Registro</p>' });

    await page.goto('/app/contacts');
    await (await openPageSearch(page, 'Buscar contatos')).fill(`Mesclar`);
    await (await openPageSearch(page, 'Buscar contatos')).fill(`${sfx}`);
    await expect(page.locator('[data-slot="contact-card"]')).toHaveCount(2);
    await page.getByRole('checkbox', { name: 'Selecionar todos os contatos desta página' }).check();
    await page.getByRole('region', { name: 'Ações em lote' }).getByRole('button', { name: 'Ações' }).click();
    await page.getByRole('menuitem', { name: 'Mesclar contatos' }).click();
    await expect(page).toHaveURL(/\/app\/contacts\/merge\?ids=/);
    const kept = page.getByRole('radio', { name: `Manter este contato: Mesclar Mantido ${sfx}` });
    const duplicate = page.getByRole('radio', { name: `Manter este contato: Mesclar Duplicado ${sfx}` });
    await kept.check();
    await kept.press('ArrowRight');
    await expect(duplicate).toBeFocused();
    await expect(duplicate).toBeChecked();
    await duplicate.press('ArrowLeft');
    await expect(kept).toBeChecked();
    await page.getByRole('button', { name: 'Mesclar contatos' }).click();
    const dlg = page.getByRole('dialog', { name: 'Mesclar contatos' });
    await expect(dlg).toContainText(`Mesclar Mantido ${sfx}`);
    await dlg.getByRole('button', { name: 'Mesclar' }).click();
    await expectToastText(page, 'Os contatos foram mesclados.');

    expect((await a.raw('GET', `/contacts/${dup.id}`)).status()).toBe(404);
    const m = await a.get(`/matters/${matter.id}`);
    expect(m.parties.some((p: { contactId: string }) => p.contactId === keep.id)).toBe(true);
    const sum = await a.get(`/contacts/${keep.id}/summary`);
    expect(sum.counts.matters).toBeGreaterThanOrEqual(1);
    expect(sum.counts.consultations).toBeGreaterThanOrEqual(1);
    expect((await a.get(`/consultations/${cons.id}`)).clients?.map((c: { id: string }) => c.id) ?? [keep.id]).toContain(keep.id);
  });
});
