import { openPageSearch } from './search-helpers';
import type { Page } from '@playwright/test';
import { test, expect, api, createContact, expectToastText, pageAs, sessionFile, today, U, uid, pickIn } from './20-helpers';

async function addMenu(page: Page, item: string) {
  await page.getByRole('button', { name: 'Adicionar lançamento' }).click();
  await page.getByRole('menuitem', { name: item, exact: true }).click();
}

// F-13 Financeiro — lançamentos, transferências, configurações.
test.describe('F-13 Financeiro', () => {
  test.describe.configure({ timeout: 180_000 });
  test.use({ storageState: async ({}, use) => use(await sessionFile(U.coord)) });

  test('entrada e saída avulsas, recorrência mensal (12) e transferência entre contas', async ({ page }) => {
    const sfx = uid();
    const a = api(page);
    await createContact(a, `Parceiro Fin ${sfx}`);
    const accA = await a.post('/financial/accounts', { name: `Conta A ${sfx}`, kind: 'CHECKING', openingBalance: '1000.00' });
    const accB = await a.post('/financial/accounts', { name: `Conta B ${sfx}`, kind: 'OTHER', openingBalance: '0' });
    await a.post('/financial/cost-centers', { name: `Centro ${sfx}` });
    await page.goto('/app/financial/entries');
    await expect(page.getByRole('heading', { name: 'Financeiro' })).toBeVisible();

    // Entrada recebida
    await addMenu(page, 'Outras Entradas');
    let dlg = page.getByRole('dialog', { name: 'Adicionar entrada' });
    await dlg.getByRole('button', { name: 'Recebida', exact: true }).click();
    await pickIn(page, dlg.getByLabel('Recebida de'), `Parceiro Fin ${sfx}`);
    await dlg.locator('#en-desc').fill(`Entrada avulsa ${sfx}`);
    await dlg.locator('#en-value').fill('25000');
    await dlg.locator('#en-cat').selectOption({ label: 'Rendimentos financeiros' });
    await dlg.locator('#en-cc').selectOption({ label: `Centro ${sfx}` });
    await dlg.locator('#en-acc').selectOption({ label: `Conta A ${sfx}` });
    await dlg.getByRole('button', { name: 'Salvar', exact: true }).click();
    await expectToastText(page, 'O lançamento foi salvo.');

    // Saída a pagar com repetição mensal
    await addMenu(page, 'Saída');
    dlg = page.getByRole('dialog', { name: 'Adicionar saída' });
    await pickIn(page, dlg.getByLabel('Paga para'), `Parceiro Fin ${sfx}`);
    await dlg.locator('#en-desc').fill(`Aluguel mensal ${sfx}`);
    await dlg.locator('#en-value').fill('8000');
    await dlg.locator('#en-cat').selectOption({ label: 'Aluguel' });
    await dlg.locator('#en-acc').selectOption({ label: `Conta A ${sfx}` });
    await dlg.getByLabel('Repetir lançamento mensalmente').check();
    await expect(dlg.getByText('Serão criadas 12 ocorrências mensais')).toBeVisible();
    await dlg.getByRole('button', { name: 'Salvar', exact: true }).click();
    await expectToastText(page, 'Os lançamentos mensais foram criados.');
    const rec = await a.get(`/financial/entries?q=${encodeURIComponent(`Aluguel mensal ${sfx}`)}&from=2000-01-01&to=2100-12-31&limit=100`);
    const recItems = rec.items as { dueDate: string; recurrenceGroupId: string; direction: string }[];
    expect(recItems).toHaveLength(12);
    expect(new Set(recItems.map((x) => x.recurrenceGroupId)).size).toBe(1);
    expect(new Set(recItems.map((x) => x.dueDate.slice(0, 7))).size).toBe(12);

    await (await openPageSearch(page, 'Buscar lançamentos')).fill(`${sfx}`);
    await expect(page.getByRole('row').filter({ hasText: `Entrada avulsa ${sfx}` })).toBeVisible();

    // Transferência A → B
    await (await openPageSearch(page, 'Buscar lançamentos')).fill('');
    await addMenu(page, 'Transferência');
    dlg = page.getByRole('dialog', { name: 'Adicionar transferência' });
    await dlg.locator('#tr-from').selectOption({ label: `Conta A ${sfx}` });
    await dlg.locator('#tr-to').selectOption({ label: `Conta A ${sfx}` });
    await dlg.locator('#tr-value').fill('10000');
    await dlg.locator('#tr-desc').fill(`Reforço ${sfx}`);
    await dlg.getByRole('button', { name: 'Confirmar' }).click();
    await expect(dlg.getByText('A conta de destino deve ser diferente da conta de origem')).toBeVisible();
    await dlg.locator('#tr-to').selectOption({ label: `Conta B ${sfx}` });
    await dlg.getByRole('button', { name: 'Confirmar' }).click();
    await expectToastText(page, 'A transferência foi registrada.');
    const tr = await a.get(`/financial/entries?q=${encodeURIComponent(`Reforço ${sfx}`)}&from=2000-01-01&to=2100-12-31`);
    const pair = tr.items as { direction: string; isTransfer: boolean; account: { id: string }; value: string }[];
    expect(pair).toHaveLength(2);
    expect(pair.every((x) => x.isTransfer)).toBe(true);
    expect(pair.find((x) => x.direction === 'OUT')?.account.id).toBe(accA.id);
    expect(pair.find((x) => x.direction === 'IN')?.account.id).toBe(accB.id);

    // Fluxo de caixa: transferência não entra nos totais por categoria
    const y = today().slice(0, 4);
    const mi = Number(today().slice(5, 7)) - 1;
    const cf = await a.get(`/financial/cash-flow?year=${y}&accountIds=${accA.id},${accB.id}`);
    expect(cf.inflows.map((c: { name: string }) => c.name)).toEqual(['Rendimentos financeiros']);
    expect(Number(cf.inflowTotal[mi].realized)).toBeCloseTo(250, 2);
    expect(Number(cf.outflowTotal[mi].forecast)).toBeCloseTo(80, 2);
    expect(cf.transfers).toBeTruthy();
    // resultado do período não muda com a transferência (soma A+B)
    expect(Number(cf.periodBalance[mi].realized)).toBeCloseTo(250, 2);
    const cfB = await a.get(`/financial/cash-flow?year=${y}&accountIds=${accB.id}`);
    expect(Number(cfB.closingBalance[mi].realized)).toBeCloseTo(100, 2);
  });

  test('categorias: sistema não excluível; criar, desativar (some dos selects) e excluir', async ({ page }) => {
    const sfx = uid();
    const a = api(page);
    const cats = await a.get('/financial/categories');
    const sys = cats.items.find((c: { isSystem: boolean }) => c.isSystem);
    const del = await a.raw('DELETE', `/financial/categories/${sys.id}`);
    expect(del.status()).toBeGreaterThanOrEqual(400);
    expect(del.status()).toBeLessThan(500);

    await page.goto('/app/financial/settings?section=categories');
    const sysRow = page.getByRole('row').filter({ hasText: sys.name }).filter({ has: page.getByLabel('Categoria do sistema') }).first();
    await expect(sysRow).toBeVisible();
    await expect(sysRow.getByRole('button', { name: 'Excluir' })).toHaveCount(0);

    const name = `Categoria E2E ${sfx}`;
    await page.getByRole('button', { name: 'Adicionar categoria' }).click();
    let dlg = page.getByRole('dialog', { name: 'Adicionar categoria' });
    await dlg.locator('#cat-name').fill(name);
    await dlg.getByRole('button', { name: 'Salvar' }).click();
    await expectToastText(page, 'A categoria foi adicionada.');
    const row = page.getByRole('row').filter({ hasText: name });
    await expect(row).toBeVisible();

    await row.hover();
    await row.getByRole('button', { name: 'Editar' }).click();
    dlg = page.getByRole('dialog', { name: 'Editar categoria' });
    await dlg.getByText('Ativa (inativas não aparecem nos formulários)').click();
    await expect(dlg.getByRole('switch', { name: /Ativa/ })).not.toBeChecked();
    await dlg.getByRole('button', { name: 'Salvar' }).click();
    await expectToastText(page, 'A categoria foi alterada.');
    await expect(row.getByText('Inativo')).toBeVisible();

    // Inativa não aparece no select de classificação
    await page.goto('/app/financial/entries');
    await addMenu(page, 'Saída');
    await expect(page.getByRole('dialog', { name: 'Adicionar saída' }).locator('#en-cat option', { hasText: /^Aluguel$/ })).toHaveCount(1);
    const opts = await page.getByRole('dialog', { name: 'Adicionar saída' }).locator('#en-cat option').allInnerTexts();
    expect(opts.map((o) => o.trim())).not.toContain(name);
    expect(opts.map((o) => o.trim())).toContain('Aluguel');
    await page.getByRole('dialog', { name: 'Adicionar saída' }).getByRole('button', { name: 'Cancelar' }).click();

    await page.goto('/app/financial/settings?section=categories');
    await row.hover();
    await row.getByRole('button', { name: 'Excluir' }).click();
    await page.getByRole('dialog', { name: `Excluir a categoria "${name}"?` }).getByRole('button', { name: 'Excluir' }).click();
    await expectToastText(page, 'A categoria foi excluída.');
    await expect(row).toHaveCount(0);
  });

  test('fluxo de caixa: 5 meses (2 realizados, atual, 2 previstos) e navegação por ano', async ({ page }) => {
    await page.goto('/app/financial/cash-flow');
    const y = Number(today().slice(0, 4));
    const mi = Number(today().slice(5, 7)) - 1;
    const MONTHS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
    // O ano fica no navegador de período do design system, entre "Ano anterior" e "Próximo ano".
    const period = page.locator('[data-slot="period-nav"]');
    await expect(period.filter({ hasText: `Fluxo de caixa de ${y}` })).toBeVisible();
    const table = page.getByRole('table', { name: `Fluxo de caixa de ${y}` });
    await expect(table).toBeVisible();
    const heads = (await table.locator('thead th').allTextContents()).map((t) => t.replace(/(Realizado|Previsto)/, ' $1').replace(/\s+/g, ' ').trim());
    expect(heads[0]).toBe('Descrição');
    const start = Math.max(0, Math.min(7, mi - 2));
    const expected: string[] = [];
    for (let i = start; i < start + 5; i++) {
      if (i === mi) expected.push(`${MONTHS[i]} Realizado`, `${MONTHS[i]} Previsto`);
      else expected.push(`${MONTHS[i]} ${i < mi ? 'Realizado' : 'Previsto'}`);
    }
    expect(heads.slice(1)).toEqual(expected);
    for (const r of ['Saldo anterior', 'Entradas', 'Saídas', 'Saldo do período', 'Saldo final']) await expect(table.getByRole('cell', { name: r, exact: true }).first()).toBeVisible();

    await page.getByRole('button', { name: 'Ano anterior' }).click();
    await expect(period.filter({ hasText: `Fluxo de caixa de ${y - 1}` })).toBeVisible();
    await expect(page.getByRole('table', { name: `Fluxo de caixa de ${y - 1}` })).toBeVisible();
    const prev = (await page.getByRole('table', { name: `Fluxo de caixa de ${y - 1}` }).locator('thead th').allTextContents()).map((t) => t.replace(/(Realizado|Previsto)/, ' $1').replace(/\s+/g, ' ').trim());
    expect(prev.slice(1)).toEqual(['Agosto Realizado', 'Setembro Realizado', 'Outubro Realizado', 'Novembro Realizado', 'Dezembro Realizado']);
    await page.getByRole('button', { name: 'Próximo ano' }).click();
    await page.getByRole('button', { name: 'Próximo ano' }).click();
    await expect(period.filter({ hasText: `Fluxo de caixa de ${y + 1}` })).toBeVisible();
    await expect(page.getByRole('table', { name: `Fluxo de caixa de ${y + 1}` })).toBeVisible();
    const next = (await page.getByRole('table', { name: `Fluxo de caixa de ${y + 1}` }).locator('thead th').allTextContents()).map((t) => t.replace(/(Realizado|Previsto)/, ' $1').replace(/\s+/g, ' ').trim());
    expect(next.slice(1)).toEqual(['Janeiro Previsto', 'Fevereiro Previsto', 'Março Previsto', 'Abril Previsto', 'Maio Previsto']);
  });

  test('usuário sem acesso ao financeiro não vê o menu e recebe 403 na API', async ({ browser }) => {
    const p = await pageAs(browser, U.supervisionado);
    const b = api(p);
    const me = await b.me();
    expect(me.membership.canAccessFinancial).toBe(false);
    for (const path of ['/financial/entries', '/financial/accounts', '/financial/cash-flow', '/financial/bills', '/financial/categories']) {
      expect((await b.raw('GET', path)).status(), path).toBe(403);
    }
    expect((await b.raw('POST', '/financial/entries', { direction: 'IN' })).status()).toBe(403);
    await p.goto('/app/workspace');
    const nav = p.getByRole('navigation', { name: 'Menu principal' });
    await expect(nav.getByRole('link', { name: 'Área de trabalho' })).toBeVisible();
    await expect(nav.getByRole('link', { name: /^Financeiro/ })).toHaveCount(0);
    await p.goto('/app/financial/entries');
    await expect(p.getByText('Acesso restrito')).toBeVisible();
    await p.context().close();
  });
});
