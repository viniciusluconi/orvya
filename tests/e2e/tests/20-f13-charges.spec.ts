import { test, expect, api, cpf, createContact, sessionFile, today, U, uid } from './20-helpers';

// F-13 Financeiro › Cobranças com os dois provedores em modo simulado (doc 06 §A.11 e doc 11): a mesma aba
// lista as cobranças da conta escolhida e só oferece o que o provedor da conta permite.

const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);

test.describe('F-13 Cobranças — Asaas e Efí simulados', () => {
  test.describe.configure({ timeout: 180_000 });
  test.use({ storageState: async ({}, use) => use(await sessionFile(U.coord)) });

  for (const provider of ['ASAAS', 'EFI'] as const) {
    const label = provider === 'EFI' ? 'Efí Bank' : 'Asaas';
    test(`${label}: credencia a conta, emite, lista e respeita os recursos do provedor`, async ({ page }) => {
      const sfx = uid();
      const a = api(page);
      const acc = await a.post('/financial/accounts', { name: `Cobranças ${label} ${sfx}`, kind: 'CHECKING', openingBalance: '0' });
      const view = await a.post(`/financial/accounts/${acc.id}/charge-provider/connect`, { provider, environment: 'SIMULATED' });
      expect(view).toMatchObject({ provider, enabled: true });
      const client = await createContact(a, `Cliente ${label} ${sfx}`, { documents: { cpf: cpf() } });
      const charge = await a.post('/financial/charges', {
        accountId: acc.id, contactId: client.id, billingType: 'BOLETO', value: '180.00', dueDate: addDays(today(), 7),
        interestPct: 1, fine: { type: 'PERCENTAGE', value: 2 }, discount: { type: 'PERCENTAGE', value: 0, dueDateLimitDays: 0 }, description: `Honorários ${sfx}`,
      });
      expect(charge).toMatchObject({ customerName: client.name, status: 'PENDING' });

      await page.goto('/app/charges');
      const selector = page.getByLabel('Conta de cobrança');
      await selector.selectOption({ label: `${acc.name} · ${label}` });
      await expect(page.getByText('Simulado (demonstração) — cobranças sem valor real')).toBeVisible();
      const row = page.getByRole('row').filter({ hasText: client.name });
      await expect(row).toBeVisible();
      await expect(row.getByRole('button', { name: /nota fiscal/i })).toHaveCount(provider === 'EFI' ? 0 : 1);

      await page.getByRole('button', { name: 'Adicionar cobrança' }).first().click();
      const add = page.getByRole('dialog', { name: 'Adicionar cobrança' });
      // O campo Cliente abre a lista ao receber o foco.
      await add.getByRole('heading', { name: 'Dados da cobrança' }).click();
      await expect(add.getByLabel('Parcelas')).toHaveCount(provider === 'EFI' ? 0 : 1);
      await expect(add.getByText(/via Correios/)).toHaveCount(provider === 'EFI' ? 0 : 1);
      // Carnê: só na Efí, e é a forma de parcelar (mínimo 2 parcelas, sem desconto).
      const types = add.getByLabel('Forma de pagamento');
      await expect(types.locator('option', { hasText: 'Carnê' })).toHaveCount(provider === 'EFI' ? 1 : 0);
      if (provider === 'EFI') {
        await types.selectOption('CARNET');
        await expect(add.getByLabel('Parcelas')).toBeVisible();
        await expect(add.getByText('O carnê não aceita desconto para pagamento antecipado.')).toBeVisible();
      }
      await add.getByRole('button', { name: 'Cancelar' }).click();
      if (provider === 'EFI') await page.getByRole('button', { name: 'Descartar alterações' }).click();
      await expect(add).toBeHidden();

      // As ações da linha aparecem com o mouse sobre ela.
      await row.hover();
      if (provider === 'EFI') {
        // Efí: menu de ações e painel de detalhe no padrão da Efí.
        await row.getByRole('button', { name: `Ações de ${client.name}` }).click();
        for (const item of ['Marcar como pago', 'Alterar vencimento', 'Cancelar cobrança', 'Detalhar', 'Imprimir', 'Enviar por e-mail', 'Compartilhar por WhatsApp'])
          await expect(page.getByRole('menuitem', { name: item })).toBeVisible();
        await page.getByRole('menuitem', { name: 'Detalhar' }).click();
        const boleto = page.getByRole('dialog', { name: 'Boleto' });
        await expect(boleto.getByRole('button', { name: 'Mais ações', exact: true })).toHaveCount(0);
        await expect(boleto.getByRole('group', { name: 'Ações da cobrança' }).getByRole('button', { name: 'Alterar vencimento' })).toBeVisible();
        await expect(boleto.getByRole('heading', { name: 'Dados do cliente' })).toBeVisible();
        await expect(boleto.getByText(client.name).first()).toBeVisible();
        await expect(boleto.getByRole('heading', { name: 'Histórico' })).toBeVisible();
        await boleto.getByRole('button', { name: 'Adicionar anotação' }).click();
        await boleto.getByLabel('Anotação').fill(`Anotação ${sfx}`);
        await boleto.getByRole('button', { name: 'Salvar anotação' }).click();
        await expect(boleto.getByText(`Anotação ${sfx}`)).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(boleto).toBeHidden();
      } else {
        await row.getByRole('button', { name: 'Editar cobrança' }).click();
        const edit = page.getByRole('dialog', { name: 'Editar cobrança' });
        await expect(edit.locator('#ch-value')).toBeEnabled();
        await edit.getByRole('button', { name: 'Cancelar' }).click();
      }

      // Parcelamento: boleto parcelado no Asaas; na Efí, só pelo carnê.
      const parcel = (billingType: string) => a.raw('POST', '/financial/charges', {
        accountId: acc.id, contactId: client.id, billingType, value: '300.00', dueDate: addDays(today(), 7), installmentCount: 3,
        interestPct: 1, fine: { type: 'PERCENTAGE', value: 2 }, discount: { type: 'PERCENTAGE', value: 0, dueDateLimitDays: 0 }, description: null,
      });
      expect((await parcel('BOLETO')).status()).toBe(provider === 'EFI' ? 422 : 201);
      expect((await parcel('CARNET')).status()).toBe(provider === 'EFI' ? 201 : 422);
      if (provider === 'EFI') {
        // O carnê é uma linha (parcelas pagas/total) e abre o painel com as parcelas; a parcela volta ao carnê.
        await page.getByRole('button', { name: 'Sincronizar com a Efí' }).click();
        const carnetRow = page.getByRole('row').filter({ hasText: client.name }).filter({ hasText: '0/3' });
        await expect(carnetRow).toBeVisible();
        await expect(carnetRow.getByText('Em dia')).toBeVisible();
        await carnetRow.click();
        const carnet = page.getByRole('dialog', { name: 'Carnê' });
        await expect(carnet.getByRole('group', { name: 'Ações do carnê' }).getByRole('button', { name: 'Visualizar carnê' })).toBeVisible();
        await expect(carnet.getByRole('heading', { name: 'Parcelas' })).toBeVisible();
        await expect(carnet.getByRole('table', { name: 'Parcelas' }).getByRole('row')).toHaveCount(4);
        await carnet.getByRole('table', { name: 'Parcelas' }).getByRole('row').nth(1).click();
        const parcelDialog = page.getByRole('dialog', { name: 'Parcela de carnê' });
        await expect(parcelDialog).toBeVisible();
        await parcelDialog.getByRole('button', { name: 'Voltar ao carnê' }).click();
        await expect(page.getByRole('dialog', { name: 'Carnê' })).toBeVisible();
        await page.keyboard.press('Escape');
      }

      expect((await a.raw('DELETE', `/financial/charges/${charge.id}?accountId=${acc.id}`)).status()).toBe(204);
      await a.raw('DELETE', `/financial/accounts/${acc.id}/charge-provider`);
    });
  }

  test('credenciamento: a tela oferece Asaas e Efí e mostra as credenciais de cada um', async ({ page }) => {
    const sfx = uid();
    const a = api(page);
    const acc = await a.post('/financial/accounts', { name: `Credenciar ${sfx}`, kind: 'CHECKING', openingBalance: '0' });
    await page.goto(`/app/financial/accounts/${acc.id}/charge-provider`);
    await expect(page.getByRole('heading', { name: 'Credenciamento Asaas' })).toBeVisible();
    await page.getByLabel('Produção').check();
    await expect(page.getByLabel('Chave de API')).toBeVisible();
    await page.getByLabel('Efí Bank').check();
    await expect(page.getByRole('heading', { name: 'Credenciamento Efí Bank' })).toBeVisible();
    await expect(page.getByLabel('Client_Id')).toBeVisible();
    await expect(page.getByLabel('Client_Secret')).toBeVisible();
    await expect(page.getByText(/não usa webhook cadastrado na conta/)).toBeVisible();
    await page.getByLabel('Simulado (demonstração)').check();
    await page.getByRole('button', { name: 'Salvar credenciamento' }).click();
    await expect(page.getByText('Conta credenciada no Efí Bank')).toBeVisible();
    expect((await a.get(`/financial/accounts/${acc.id}/charge-provider`)).provider).toBe('EFI');
    await a.raw('DELETE', `/financial/accounts/${acc.id}/charge-provider`);
  });
});
