import { openPageSearch } from './search-helpers';
import type { Locator, Page } from '@playwright/test';
import { test, expect, api, cpf, createContact, createMatter, expectToastText, sessionFile, today, U, uid } from './20-helpers';

const br = (iso: string) => iso.split('-').reverse().join('/');
const brl = (v: string) => new RegExp(`R\\$\\s?${v.replace('.', '\\.')}`);

/** Lançamentos do processo saíram do menu "Adicionar ao processo": abre pela aba Financeiro. */
const FINANCIAL_ADD = {
  Honorário: ['honoraries', 'Adicionar honorário'],
  Despesa: ['expenses', 'Adicionar despesa'],
} as const;
async function openMatterPlus(page: Page, item: keyof typeof FINANCIAL_ADD) {
  const [kind, button] = FINANCIAL_ADD[item];
  const url = new URL(page.url());
  url.searchParams.set('tab', 'financial');
  url.searchParams.set('financialKind', kind);
  await page.goto(url.toString());
  await page.locator('main').getByRole('button', { name: button, exact: true }).click();
}

async function cellText(row: Locator, i: number) {
  return (await row.locator('td').nth(i).innerText()).replace(/\s+/g, ' ');
}

// F-12 Faturamento → Fatura → Recebimento.
test.describe('F-12 Faturamento → Fatura → Recebimento', () => {
  test.describe.configure({ timeout: 240_000 });
  test.use({ storageState: async ({}, use) => use(await sessionFile(U.coord)) });

  test('2 honorários + 1 despesa → A faturar → fatura com retenções → boleto/PIX simulado → paga', async ({ page }) => {
    const sfx = uid();
    const a = api(page);
    const client = await createContact(a, `Cliente Fatura ${sfx}`, { documents: { cpf: cpf() } });
    const matter = await createMatter(a, `Processo Fatura ${sfx}`, client.id);
    const hoje = today();

    // Conta própria do teste credenciada no Asaas em modo simulado (não altera as contas do seed).
    const acc = await a.post('/financial/accounts', { name: `Conta E2E ${sfx}`, kind: 'CHECKING', openingBalance: '0' });
    await a.post(`/financial/accounts/${acc.id}/asaas/connect`, { environment: 'SIMULATED' });

    await page.goto(`/app/matters/${matter.id}`);
    await expect(page.getByRole('heading', { level: 1, name: matter.title })).toBeVisible();

    // Honorários (2 linhas)
    await openMatterPlus(page, 'Honorário');
    let dlg = page.getByRole('dialog', { name: 'Adicionar honorário' });
    if (!(await dlg.getByLabel('Cliente').inputValue())) {
      await dlg.getByLabel('Cliente').fill(`Cliente Fatura ${sfx}`);
      await page.getByRole('listbox').getByRole('option', { name: new RegExp(`^Cliente Fatura ${sfx}`) }).first().click();
    }
    await dlg.getByRole('button', { name: 'Adicionar linhas', exact: true }).click();
    await dlg.getByLabel('Valor linha 1').fill('100000');
    await dlg.getByLabel('Descrição linha 1').fill(`Honorário inicial ${sfx}`);
    await dlg.getByLabel('Valor linha 2').fill('50000');
    await dlg.getByLabel('Descrição linha 2').fill(`Honorário mensal ${sfx}`);
    await dlg.getByRole('button', { name: 'Salvar' }).click();
    await expectToastText(page, 'O honorário foi salvo.');

    // Despesa
    await openMatterPlus(page, 'Despesa');
    dlg = page.getByRole('dialog', { name: 'Adicionar despesa' });
    if (!(await dlg.getByLabel('Cliente').inputValue())) {
      await dlg.getByLabel('Cliente').fill(`Cliente Fatura ${sfx}`);
      await page.getByRole('listbox').getByRole('option', { name: new RegExp(`^Cliente Fatura ${sfx}`) }).first().click();
    }
    await dlg.getByLabel('Valor linha 1').fill('15000');
    await dlg.getByLabel('Descrição linha 1').fill(`Custas iniciais ${sfx}`);
    await dlg.getByRole('button', { name: 'Salvar' }).click();
    await expectToastText(page, 'A despesa foi salva.');

    // KPIs das abas do contato batem com os lançamentos (F-08)
    await page.goto(`/app/contacts/${client.id}/honoraries`);
    await expect(page.locator('main')).toContainText(/Total lançado \(bruto\)\s*R\$\s?1\.500,00/);
    await page.goto(`/app/contacts/${client.id}/expenses`);
    await page.getByRole('tab', { name: 'Despesas', exact: true }).click();
    await expect(page.getByRole('list', { name: 'Despesas do contato' }).getByRole('listitem').filter({ hasText: `Custas iniciais ${sfx}` })).toBeVisible();

    // Central "A faturar"
    await page.goto('/app/financial/bills');
    await page.getByRole('button', { name: 'A faturar' }).click();
    await (await openPageSearch(page, 'Buscar faturamentos')).fill(`Cliente Fatura ${sfx}`);
    const row = page.getByRole('row').filter({ hasText: `Cliente Fatura ${sfx}` });
    await expect(row).toBeVisible();
    expect(await cellText(row, 1)).toMatch(brl('150,00'));
    expect(await cellText(row, 2)).toMatch(brl('1.500,00'));
    expect(await cellText(row, 3)).toMatch(brl('1.650,00'));

    const before = (await a.get('/office/billing-settings')).nextInvoiceNumber as number;
    await row.hover();
    await row.getByRole('button', { name: 'Faturar' }).click();
    await page.getByRole('button', { name: 'Gerar fatura' }).click();
    const gen = page.getByRole('dialog', { name: 'Gerar fatura' });
    await gen.getByLabel('Vencimento').fill(br(hoje));
    const sum = gen.getByLabel('Resumo da fatura');
    await expect(sum).toContainText(/Valor bruto\s*R\$\s?2\.250,00/);
    await expect(sum).toContainText(/Retenção PCC \(4,65%\)\s*− R\$\s?69,75/);
    await expect(sum).toContainText(/Retenção IRRF \(1,5%\)\s*− R\$\s?22,50/);
    await expect(sum).toContainText(/Valor líquido\s*R\$\s?2\.120,85/);
    const created = page.waitForResponse((r) => r.url().endsWith('/api/v1/financial/bills') && r.request().method() === 'POST');
    await gen.getByRole('button', { name: 'Gerar fatura' }).click();
    const bill = await (await created).json();
    await expectToastText(page, `Fatura nº ${bill.number} gerada.`);
    expect(bill.number).toBeGreaterThanOrEqual(before);
    expect((await a.get('/office/billing-settings')).nextInvoiceNumber).toBeGreaterThan(bill.number);
    expect(bill.grossValue).toMatch(/^1650(\.00?)?$/);
    expect(bill.netValue).toMatch(/^1557\.85$/);

    // Itens "Faturado" e lançamento "A receber"
    const det = await a.get(`/financial/bills/${bill.id}`);
    expect(det.honoraries.every((h: { status: string }) => h.status === 'BILLED')).toBe(true);
    expect(det.expenses.every((e: { status: string }) => e.status === 'BILLED')).toBe(true);
    expect(det.entry).toBeTruthy();
    const entry = await a.get(`/financial/entries/${det.entry.id}`);
    expect(entry.direction).toBe('IN');
    expect(entry.settled).toBe(false);
    expect(Number(entry.value)).toBeCloseTo(1557.85, 2);

    // Segunda fatura: numeração incrementa
    const c2 = await createContact(a, `Cliente Fatura 2 ${sfx}`);
    const m2 = await createMatter(a, `Processo Fatura 2 ${sfx}`, c2.id);
    const me = await a.me();
    const h2 = await a.post('/honoraries', { kind: 'FIXED', items: [{ dueDate: hoje, value: '5.00', description: `Pequeno ${sfx}` }], matterId: m2.id, clientId: c2.id, responsibleId: me.user.id });
    const hId = (Array.isArray(h2) ? h2[0] : (h2.items?.[0] ?? h2)).id;
    const bill2 = await a.post('/financial/bills', { clientId: c2.id, honoraryIds: [hId], dueDate: hoje });
    expect(bill2.number).toBeGreaterThan(bill.number);
    // abaixo do mínimo de retenção (R$ 10) → sem retenções
    expect(Number(bill2.netValue)).toBeCloseTo(5, 2);

    // Lançamento vai para a conta credenciada do teste (isola o fluxo de caixa) e emite boleto/PIX simulado
    await a.put(`/financial/entries/${det.entry.id}`, { accountId: acc.id });
    const cfBefore = await a.get(`/financial/cash-flow?year=${hoje.slice(0, 4)}&accountIds=${acc.id}`);
    const mi = Number(hoje.slice(5, 7)) - 1;
    const hon = (cf: any) => cf.inflows.find((c: { name: string }) => c.name === 'Honorários')?.values[mi] ?? { realized: '0', forecast: '0' };
    expect(Number(hon(cfBefore).forecast)).toBeCloseTo(1557.85, 2);
    expect(Number(hon(cfBefore).realized)).toBe(0);

    await page.goto(`/app/financial/bills?bill=${bill.id}`);
    const bd = page.getByRole('dialog', { name: `Fatura nº ${bill.number}` });
    await expect(bd).toContainText(`Conta E2E ${sfx}`);
    await bd.getByRole('button', { name: 'Emitir boleto/PIX' }).click();
    await expectToastText(page, 'Cobrança emitida.');
    const cr = page.getByRole('dialog', { name: 'Cobrança emitida' });
    await expect(cr).toContainText(/Linha digitável|PIX copia e cola|Link da fatura/);
    await cr.getByRole('button', { name: 'Concluir' }).click();

    const sim = await a.raw('POST', `/financial/bills/${bill.id}/charge/simulate-payment`, { event: 'PAYMENT_RECEIVED' });
    expect(sim.status(), await sim.text()).toBeLessThan(300);
    await expect.poll(async () => (await a.get(`/financial/bills/${bill.id}`)).status, { timeout: 30_000 }).toBe('PAID');
    await expect.poll(async () => (await a.get(`/financial/entries/${det.entry.id}`)).settled, { timeout: 30_000 }).toBe(true);
    const paid = await a.get(`/financial/bills/${bill.id}`);
    expect(paid.honoraries.every((h: { status: string }) => h.status === 'RECEIVED')).toBe(true);

    // Fluxo de caixa: entrada realizada no mês
    const cfAfter = await a.get(`/financial/cash-flow?year=${hoje.slice(0, 4)}&accountIds=${acc.id}`);
    expect(Number(hon(cfAfter).realized)).toBeCloseTo(1557.85, 2);
    await page.goto('/app/financial/bills');
    await page.getByRole('button', { name: 'Faturas emitidas' }).click();
    await (await openPageSearch(page, 'Buscar faturas')).fill(`Cliente Fatura ${sfx}`);
    await expect(page.getByRole('row').filter({ hasText: `Cliente Fatura ${sfx}` }).filter({ hasText: 'Paga' }).first()).toBeVisible();
  });
});
