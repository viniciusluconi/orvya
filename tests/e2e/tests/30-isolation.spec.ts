import { expect, test } from '@playwright/test';
import { as, createContact, createEntry, itemsOf, U, uid, type Api } from './30-helpers';

// F-22 — Isolamento multi-tenant (bloqueante): usuário de Oliveira recebe 404 para IDs de Silva (leitura, download, export, edição, exclusão).

async function firstId(api: Api, p: string, method: 'GET' | 'POST' = 'GET', body: unknown = {}) {
  const res = method === 'GET' ? await api.get(p) : await api.post(p, body);
  if (!res.ok()) return null;
  const items = itemsOf(await res.json());
  return (items[0]?.id as string | undefined) ?? null;
}

test('F-22 Oliveira recebe 404 para recursos, downloads e exports de Silva', async ({ browser }) => {
  const silva = await as(browser, U.silva);
  const oli = await as(browser, U.oliveira);
  const silvaTenant = (await silva.api.json('/auth/me')).tenant.id;
  expect((await oli.api.json('/auth/me')).tenant.id).not.toBe(silvaTenant);
  // Export requires a STANDARD document; the latest upload may be a signed FILE
  // created by another suite. Create a real exportable fixture explicitly.
  const exportResponse = await silva.api.post('/documents/draft', { description: `Export isolado ${uid()}`, contentHtml: '<p>Documento sintético de Silva</p>' });
  expect(exportResponse.status(), await exportResponse.text()).toBe(201);
  const exportDocument = await exportResponse.json();

  const ids: Record<string, string | null> = {
    contact: await firstId(silva.api, '/contacts'),
    matter: await firstId(silva.api, '/matters/search', 'POST'),
    activity: await firstId(silva.api, '/activities'),
    consultation: await firstId(silva.api, '/consultations'),
    document: await firstId(silva.api, '/documents'),
    entry: await firstId(silva.api, '/financial/entries'),
    bill: await firstId(silva.api, '/financial/bills'),
    publication: await firstId(silva.api, '/publications'),
    honorary: await firstId(silva.api, '/honoraries'),
    expense: await firstId(silva.api, '/expenses'),
    account: (await silva.api.json('/financial/accounts'))[0]?.id ?? null,
    team: (await silva.api.json('/office/teams'))[0]?.id ?? null,
    template: (await silva.api.json('/document-templates'))[0]?.id ?? null,
  };
  // o seed demo de Silva tem dados nos módulos principais
  for (const k of ['contact', 'matter', 'activity', 'entry', 'bill']) expect(ids[k], `Silva sem ${k}`).toBeTruthy();

  const reads: [string, string][] = [];
  const add = (k: string, ...paths: string[]) => ids[k] && paths.forEach((p) => reads.push([k, p.replace(':id', ids[k]!)]));
  add('contact', '/contacts/:id', '/contacts/:id/summary');
  add('matter', '/matters/:id', '/matters/:id/overview', '/matters/:id/parties', '/matters/:id/movements', '/matters/:id/report', '/matters/:id/parties/export');
  add('activity', '/activities/:id', '/activities/:id/checklists');
  add('consultation', '/consultations/:id', '/consultations/:id/report');
  add('document', '/documents/:id', '/documents/:id/download');
  reads.push(['exportDocument', `/documents/${exportDocument.id}/export?format=pdf`]);
  add('entry', '/financial/entries/:id');
  add('bill', '/financial/bills/:id', '/financial/bills/:id/pdf');
  add('publication', '/publications/:id');
  add('honorary', '/honoraries/:id');
  add('expense', '/expenses/:id');
  add('account', '/financial/accounts/:id');
  add('team', '/office/teams/:id');
  for (const [k, p] of reads) {
    expect((await silva.api.get(p)).status(), `Silva lê o próprio ${p}`).toBeLessThan(400);
    const r = await oli.api.get(p);
    expect(r.status(), `Oliveira → ${k} ${p}`).toBe(404);
  }
  // listas de Oliveira não contêm IDs de Silva
  const oliContacts = itemsOf(await oli.api.json('/contacts', { limit: 200 })).map((c: any) => c.id);
  expect(oliContacts).not.toContain(ids.contact);
  const oliMatters = itemsOf(await (await oli.api.post('/matters/search', {})).json()).map((m: any) => m.id);
  expect(oliMatters).not.toContain(ids.matter);
  const search = await oli.api.get('/search', { q: 'a' });
  if (search.ok()) expect(await search.text()).not.toContain(ids.matter!);

  // edição/exclusão: contato criado por Silva para o teste
  const victim = await createContact(silva.api, `Isolamento ${uid()}`);
  expect((await oli.api.put(`/contacts/${victim.id}`, { kind: 'PERSON', isClient: true, name: 'Invadido' })).status()).toBe(404);
  expect((await oli.api.patch(`/contacts/${victim.id}`, { name: 'Invadido' })).status()).toBeGreaterThanOrEqual(404);
  expect((await oli.api.del(`/contacts/${victim.id}`)).status()).toBe(404);
  if (ids.template) expect((await oli.api.del(`/document-templates/${ids.template}`)).status()).toBe(404);
  const myEntry = await createEntry(silva.api, { contactId: victim.id, description: `Isolamento ${uid()}` });
  expect((await oli.api.post(`/financial/entries/${myEntry.id}/settle`, { date: new Date().toISOString().slice(0, 10), accountId: null })).status()).toBe(404);
  expect((await oli.api.del(`/financial/entries/${myEntry.id}`)).status()).toBe(404);
  expect((await silva.api.json(`/financial/entries/${myEntry.id}`)).settled).toBe(false);
  await silva.api.del(`/financial/entries/${myEntry.id}`);
  const still = await silva.api.json(`/contacts/${victim.id}`);
  expect(still.name).toBe(victim.name);
  await silva.api.del(`/contacts/${victim.id}`);

  // UI: navegar até o processo de Silva mostra "não encontrado"
  await oli.page.goto(`/app/matters/${ids.matter}`);
  await expect(oli.page.getByText('Processo não encontrado')).toBeVisible();
  // e o caminho inverso: Silva não acessa um contato de Oliveira
  if (oliContacts[0]) expect((await silva.api.get(`/contacts/${oliContacts[0]}`)).status()).toBe(404);
  // troca de escritório para um escritório do qual não é membro → 404
  expect((await oli.api.post('/auth/switch-tenant', { tenantId: silvaTenant })).status()).toBe(404);
  expect((await silva.api.del(`/documents/${exportDocument.id}`)).status()).toBeLessThan(300);

  await silva.ctx.close();
  await oli.ctx.close();
});

test('F-22 sessão do app não acessa rotas do portal (e vice-versa via portal spec)', async ({ browser }) => {
  const silva = await as(browser, U.silva);
  for (const p of ['/portal/me', '/portal/matters', '/portal/invoices']) expect((await silva.api.get(p)).status(), p).toBe(404);
  await silva.ctx.close();
});
