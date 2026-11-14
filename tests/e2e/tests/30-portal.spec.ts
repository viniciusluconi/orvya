import { expect, test } from '@playwright/test';
import { as, BASE, createContact, createMatter, itemsOf, linkFrom, NEW_PW, U, uid, waitMail } from './30-helpers';

// F-23 — Portal do cliente: convite (Admin › Acesso › Clientes) aceito pelo link do e-mail; o cliente vê apenas
// seus processos, andamentos compartilhados e faturas. Também verifica o isolamento sessão portal × app.
test('F-23 cliente convidado acessa o portal e vê só os próprios processos, andamentos compartilhados e faturas', async ({ browser }) => {
  test.setTimeout(180_000);
  const silva = await as(browser, U.silva);
  const me = await silva.api.json('/auth/me');
  const id = uid();
  const clientA = await createContact(silva.api, `Cliente Portal ${id}`);
  const clientB = await createContact(silva.api, `Outro Cliente ${id}`);
  const matterA = await createMatter(silva.api, `Caso portal ${id}`, { clientId: clientA.id, responsibleId: me.user.id });
  const matterB = await createMatter(silva.api, `Caso alheio ${id}`, { clientId: clientB.id, responsibleId: me.user.id });
  const today = new Date().toISOString().slice(0, 10);
  const mv = async (txt: string, share: boolean) =>
    expect((await silva.api.post(`/matters/${matterA.id}/movements`, { contentHtml: `<p>${txt}</p>`, date: today, shareWithClient: share })).status()).toBeLessThan(300);
  await mv(`Andamento compartilhado ${id}`, true);
  await mv(`Andamento interno ${id}`, false);
  const due = new Date(Date.now() + 15 * 86400_000).toISOString().slice(0, 10);
  const hon = await (await silva.api.post('/honoraries', { kind: 'FIXED', items: [{ dueDate: due, value: '321.00', description: `Honorário portal ${id}` }], matterId: matterA.id, clientId: clientA.id, responsibleId: me.user.id })).json();
  const honIds = (Array.isArray(hon) ? hon : hon.items ?? [hon]).map((h: any) => h.id);
  const billRes = await silva.api.post('/financial/bills', { clientId: clientA.id, honoraryIds: honIds, dueDate: due });
  expect(billRes.status(), await billRes.text()).toBeLessThan(300);
  const bill = await billRes.json();

  // convite pela UI
  const email = `e2e30-portal-${id}@e2e.test`;
  const p = silva.page;
  await p.goto('/app/config/access');
  await p.getByRole('button', { name: 'Clientes', exact: true }).click();
  await p.getByRole('button', { name: 'Adicionar cliente' }).click();
  const dlg = p.getByRole('dialog');
  await dlg.getByLabel('Cliente').fill(`Cliente Portal ${id}`);
  await p.getByRole('option', { name: new RegExp(`Cliente Portal ${id}`) }).first().click();
  await dlg.locator('#pc-email').fill(email);
  await dlg.getByRole('button', { name: 'Enviar convite' }).click();
  await expect(p.getByText(`Convite enviado para ${email}.`)).toBeVisible();
  await expect(p.locator('tr', { hasText: email }).getByText('Convite enviado')).toBeVisible();

  // aceite pelo link do e-mail (Mailpit)
  const mail = await waitMail(silva.ctx.request, email, { subject: /Portal do Cliente/ });
  const link = linkFrom(mail, /https?:\/\/[^\s"'<>]+\/invite\/[A-Za-z0-9_-]+/);
  const ctx = await browser.newContext({ baseURL: BASE, locale: 'pt-BR' });
  const pp = await ctx.newPage();
  await pp.goto(link.replace(/^https?:\/\/[^/]+/, ''));
  await pp.locator('#name').fill(`Cliente Portal ${id}`);
  await pp.locator('#password').fill(NEW_PW);
  await pp.locator('#confirm').fill(NEW_PW);
  // O gênero do usuário saiu do aceite do convite (11/2026).
  await expect(pp.getByRole('checkbox', { name: 'Feminino', exact: true })).toHaveCount(0);
  await pp.getByRole('button', { name: 'Aceitar convite' }).click();
  await pp.waitForURL(/\/portal/);
  await expect(pp.getByRole('heading', { name: 'Meus processos' })).toBeVisible();
  const ownMatter = pp.getByRole('link').filter({ hasText: matterA.title }).and(pp.locator(`a[href="/portal/matters/${matterA.id}"]`));
  await expect(ownMatter).toBeVisible();
  await expect(pp.locator(`a[href="/portal/matters/${matterB.id}"]`)).toHaveCount(0);
  await expect(pp.getByText(matterB.title, { exact: true })).toHaveCount(0);

  // detalhe: só andamentos compartilhados
  await ownMatter.click();
  await expect(pp.getByText(`Andamento compartilhado ${id}`)).toBeVisible();
  await expect(pp.getByText(`Andamento interno ${id}`)).toHaveCount(0);

  // pagamentos: fatura do cliente
  await pp.goto('/portal/payments');
  await expect(pp.getByRole('heading', { name: 'Pagamentos' })).toBeVisible();
  await expect(pp.getByText(`Nº ${bill.number}`)).toBeVisible();

  // API do portal: processo de outro cliente → 404; rotas do app → 404
  const papi = ctx.request;
  expect((await papi.get(`/api/v1/portal/matters/${matterB.id}`)).status()).toBe(404);
  expect((await papi.get(`/api/v1/portal/matters/${matterA.id}`)).status()).toBe(200);
  const invoices = itemsOf(await (await papi.get('/api/v1/portal/invoices')).json());
  expect(invoices.map((i: any) => i.id)).toEqual([bill.id]);
  for (const path of ['/api/v1/contacts', `/api/v1/matters/${matterA.id}`, '/api/v1/financial/entries', '/api/v1/office/members']) expect((await papi.get(path)).status(), path).toBe(404);
  await pp.goto('/app/workspace');
  await pp.waitForURL(/\/portal/);
  // Falha na revogação conserva a sessão; a nova tentativa precisa revogá-la de fato.
  await pp.route('**/api/v1/auth/logout', route => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'UNAVAILABLE', message: 'Não foi possível sair. Tente novamente.' } }) }), { times: 1 });
  await pp.getByRole('button', { name: `Cliente Portal ${id}`, exact: true }).click();
  await pp.getByRole('menuitem', { name: 'Sair', exact: true }).click();
  await expect(pp.getByText('Não foi possível sair. Tente novamente.', { exact: true })).toBeVisible();
  await expect(pp.getByRole('menuitem', { name: 'Sair', exact: true })).toHaveCount(0);
  expect((await papi.get('/api/v1/auth/me')).status()).toBe(200);
  await pp.getByRole('button', { name: `Cliente Portal ${id}`, exact: true }).click();
  await pp.getByRole('menuitem', { name: 'Sair', exact: true }).click();
  await expect(pp).toHaveURL(/\/login(?:\?next=[^&]*)?$/);
  expect(new URL(pp.url()).searchParams.has('expired')).toBe(false);
  expect((await papi.get('/api/v1/portal/me')).status()).toBe(401);
  await ctx.close();

  // limpeza: desativa o acesso ao portal
  const pc = itemsOf(await silva.api.json('/office/portal-clients')).find((x: any) => x.email === email);
  if (pc) await silva.api.patch(`/office/portal-clients/${pc.id}`, { status: 'INACTIVE' });
  await silva.ctx.close();
});
