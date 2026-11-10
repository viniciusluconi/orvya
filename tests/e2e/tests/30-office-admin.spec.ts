import { expect, test } from '@playwright/test';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { addSuiteMember, as, BASE, createContact, createEntry, createMatter, createTenant, deleteTenant, inTenant, itemsOf, linkFrom, NEW_PW, U, uid, waitMail } from './30-helpers';

// F-18 — Administração do escritório, executada num escritório NOVO criado pelo Super Admin (o titular é admin).
test.describe.configure({ mode: 'serial' });

let sa: Awaited<ReturnType<typeof as>>;
let T: Awaited<ReturnType<typeof createTenant>>;
let owner: Awaited<ReturnType<typeof inTenant>>;

test.beforeAll(async ({ browser }) => {
  test.setTimeout(300_000);
  sa = await as(browser, U.sa);
  T = await createTenant(sa.api, browser, { prefix: 'E2E30 F18', mode: 'COMPLIMENTARY' });
  owner = await inTenant(browser, T.users.owner.email, T.id);
});
test.afterAll(async () => {
  await deleteTenant(sa.api, T).catch(() => undefined);
  await owner?.ctx.close();
  await sa?.ctx.close();
});

test('F-18 editar dados do escritório e do faturamento (impostos repetíveis, mínimo e Simples nacional)', async () => {
  const p = owner.page;
  await p.goto('/app/config/office');
  await p.getByRole('button', { name: 'Editar dados do escritório' }).click();
  let dlg = p.getByRole('dialog');
  await dlg.locator('#o-oab').fill('SP 123.456');
  await dlg.locator('#o-site').fill('https://e2e30.example.com');
  await dlg.locator('#o-areas').fill('Cível, Trabalhista');
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await expect(p.getByText('Dados do escritório atualizados.')).toBeVisible();
  const o = await owner.api.json('/office');
  expect(o.oabNumber).toBe('SP 123.456');
  expect(o.practiceAreas).toEqual(['Cível', 'Trabalhista']);

  await p.getByRole('button', { name: 'Editar dados do faturamento' }).click();
  dlg = p.getByRole('dialog');
  await dlg.locator('#b-type').fill('Serviços advocatícios');
  for (const [name, pct, min] of [['ISS', '5', '10'], ['IRRF', '1,5', '10']]) {
    await dlg.getByRole('button', { name: 'Adicionar imposto' }).click();
    await dlg.getByLabel('Nome do imposto').last().fill(name);
    await dlg.getByLabel('Percentual').last().fill(pct);
    await dlg.getByLabel('Mínimo de retenção').last().fill(min);
  }
  await dlg.getByRole('radio', { name: 'Sim', exact: true }).check();
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await expect(p.getByText('Dados do faturamento atualizados.')).toBeVisible();
  const b = await owner.api.json('/office/billing-settings');
  expect(b.serviceType).toBe('Serviços advocatícios');
  expect(b.simplesNacional).toBe(true);
  expect(b.taxes.map((t: any) => [t.name, Number(t.pct), Number(t.minRetention)])).toEqual(expect.arrayContaining([['ISS', 5, 10], ['IRRF', 1.5, 10]]));
});

test('F-18 equipes CRUD e processo com acesso "Equipe" visível só aos membros', async ({ browser }) => {
  const p = owner.page;
  const teamName = `Equipe E2E ${uid()}`;
  await p.goto('/app/config/teams');
  await p.getByRole('button', { name: /Adicionar equipe/ }).first().click();
  const dlg = p.getByRole('dialog');
  await dlg.locator('#t-name').fill(teamName);
  await dlg.getByPlaceholder('Adicionar pessoa').fill('Titular');
  await p.getByRole('option', { name: /Titular/ }).first().click();
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await expect(p.getByText('Equipe adicionada.')).toBeVisible();
  await expect(p.locator('tr', { hasText: teamName })).toBeVisible();
  const team = (await owner.api.json('/office/teams')).find((t: any) => t.name === teamName);

  // processo TEAM: colaborador fora da equipe não enxerga (404); dentro da equipe, enxerga
  await addSuiteMember(sa.api, browser, T.id, T.users);
  const me = await owner.api.json('/auth/me');
  const matter = await createMatter(owner.api, `Processo equipe ${uid()}`, { responsibleId: me.user.id, visibility: 'TEAM', teamId: team.id });
  const member = await inTenant(browser, T.users.member.email, T.id);
  expect((await member.api.get(`/matters/${matter.id}`)).status()).toBe(404);
  const list = await (await member.api.post('/matters/search', {})).json();
  expect(itemsOf(list).some((m: any) => m.id === matter.id)).toBe(false);
  const upd = await owner.api.put(`/office/teams/${team.id}`, { name: teamName, memberIds: [me.user.id, T.users.member.id] });
  expect(upd.status(), await upd.text()).toBeLessThan(300);
  // a lista de equipes do vínculo é lida na sessão — refaz a leitura
  expect((await member.api.get(`/matters/${matter.id}`)).status()).toBe(200);
  await member.api.post('/auth/switch-tenant', { tenantId: T.users.baseTenantId });
  await member.ctx.close();

  // editar e excluir pela UI
  await p.reload();
  await p.locator('tr', { hasText: teamName }).hover();
  await p.locator('tr', { hasText: teamName }).getByRole('button', { name: 'Excluir equipe' }).click();
  await p.getByRole('dialog').getByRole('button', { name: 'Excluir' }).click();
  await expect(p.getByText('A equipe foi excluída.')).toBeVisible();
  await expect(p.locator('tr', { hasText: teamName })).toHaveCount(0);
});

test('F-18 usuários: convidar NOVO, reenviar convite, aceitar pelo e-mail, alterar perfil/flags e desativar (sessões revogadas)', async ({ browser }) => {
  test.setTimeout(240_000);
  const p = owner.page;
  const id = uid();
  const email = `e2e30-convidado-${id}@e2e.test`;
  await p.goto('/app/config/access');
  await p.getByRole('button', { name: 'Adicionar usuário' }).click();
  let dlg = p.getByRole('dialog');
  await dlg.locator('#m-name').fill(`Convidado ${id}`);
  await dlg.locator('#m-email').fill(email);
  await dlg.getByLabel('Advogado com autonomia').check();
  await dlg.getByRole('button', { name: 'Enviar convite' }).click();
  await expect(p.getByText(`Convite enviado para ${email}.`)).toBeVisible();
  const row = p.locator('tr', { hasText: email });
  await expect(row.getByText('Convite enviado')).toBeVisible();

  const first = await waitMail(owner.ctx.request, email, { subject: /Convite/ });
  await row.hover();
  await row.getByRole('button', { name: 'Reenviar convite' }).click();
  await expect(p.getByText('Convite reenviado.')).toBeVisible();
  // o reenvio gera um novo link (o anterior deixa de valer)
  const deadline = Date.now() + 30_000;
  let latest = first;
  while (Date.now() < deadline) {
    latest = await waitMail(owner.ctx.request, email, { subject: /Convite/ });
    if (linkFrom(latest, /\/invite\/[A-Za-z0-9_-]+/) !== linkFrom(first, /\/invite\/[A-Za-z0-9_-]+/)) break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  const link = linkFrom(latest, /\/invite\/[A-Za-z0-9_-]+/);
  expect(link).not.toBe(linkFrom(first, /\/invite\/[A-Za-z0-9_-]+/));

  // aceite pela UI do convite
  const inv = await browser.newContext({ baseURL: BASE, locale: 'pt-BR' });
  const ip = await inv.newPage();
  await ip.goto(link);
  await expect(ip.getByRole('heading', { name: new RegExp(`Bem-vindo\\(a\\) ao ${T.name}`) })).toBeVisible();
  await ip.getByRole('checkbox', { name: 'Feminino' }).check();
  await ip.locator('#password').fill(NEW_PW);
  await ip.locator('#confirm').fill(NEW_PW);
  await ip.getByRole('button', { name: 'Aceitar convite' }).click();
  await ip.waitForURL(/\/app\/workspace/);
  const csrf = async () => (await inv.cookies()).find((c) => c.name === 'orvya_csrf')?.value ?? '';
  const meInv = await (await inv.request.get('/api/v1/auth/me')).json();
  expect(meInv.membership.profile).toBe('AUTONOMOUS_LAWYER');
  expect(meInv.membership.canAccessFinancial).toBe(false);

  // alterar perfil e flags
  await p.reload();
  await p.locator('tr', { hasText: email }).getByRole('button', { name: 'Editar' }).click();
  dlg = p.getByRole('dialog');
  await dlg.getByLabel('Coordenador').check();
  await dlg.getByText('Acesso ao módulo financeiro').click();
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await expect(p.getByText('Usuário atualizado.')).toBeVisible();
  const m = (await owner.api.json('/office/members')).find((x: any) => x.email === email);
  expect(m.profile).toBe('COORDINATOR');
  expect(m.canAccessFinancial).toBe(true);
  expect((await (await inv.request.get('/api/v1/auth/me')).json()).membership.profile).toBe('COORDINATOR');

  // desativar → perde acesso imediatamente
  await p.locator('tr', { hasText: email }).getByRole('button', { name: 'Desativar' }).click();
  await p.getByRole('dialog').getByRole('button', { name: 'Desativar' }).click();
  await expect(p.getByText('Acesso desativado. As sessões do usuário foram encerradas.')).toBeVisible();
  expect((await inv.request.get('/api/v1/contacts')).status()).toBe(401);
  const relog = await inv.request.post('/api/v1/auth/login', { data: { email, password: NEW_PW }, headers: { 'X-CSRF-Token': await csrf() } });
  expect(relog.status()).toBe(403);
  await inv.close();
});

test('F-18 modelos de documento CRUD', async () => {
  const title = `Modelo E2E ${uid()}`;
  const created = await (await owner.api.post('/document-templates', { title, contentHtml: '<p>Olá {{cliente.nome}}</p>' })).json();
  expect(created.id).toBeTruthy();
  await owner.page.goto('/app/config/templates');
  await owner.page.waitForURL(/\/app\/documents\/templates/);
  await expect(owner.page.getByText(title)).toBeVisible();
  const upd = await owner.api.put(`/document-templates/${created.id}`, { title: `${title} v2`, contentHtml: '<p>v2</p>' });
  expect(upd.status(), await upd.text()).toBeLessThan(300);
  expect((await owner.api.json('/document-templates')).find((t: any) => t.id === created.id).title).toBe(`${title} v2`);
  expect((await owner.api.del(`/document-templates/${created.id}`)).status()).toBeLessThan(300);
  expect((await owner.api.json('/document-templates')).some((t: any) => t.id === created.id)).toBe(false);
});

test('F-18 certificado A1: upload pela UI; a senha nunca é retornada pela API', async () => {
  const p = owner.page;
  const file = path.join(test.info().outputDir, 'cert-e2e.pfx');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.from('PFX-FAKE-E2E-' + uid()));
  const secret = `Senha-Cert-${uid()}`;
  await p.goto('/app/config/certificates');
  await p.getByRole('button', { name: 'Adicionar certificado' }).first().click();
  const dlg = p.getByRole('dialog');
  await dlg.locator('input[type=file]').setInputFiles(file);
  await dlg.locator('#ce-label').fill('Certificado E2E');
  await dlg.locator('#ce-pass').fill(secret);
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await expect(p.getByText('Certificado armazenado. O arquivo e a senha ainda não foram verificados.')).toBeVisible();
  await expect(p.getByText('Certificado E2E')).toBeVisible();
  const raw = await (await owner.api.get('/office/certificates')).text();
  expect(raw).toContain('Certificado E2E');
  expect(raw).not.toContain(secret);
  expect(raw.toLowerCase()).not.toMatch(/"password"|passwordenc/);
});

test('F-18 limpeza do financeiro exige confirmação digitada e gera auditoria', async () => {
  const p = owner.page;
  const c = await createContact(owner.api, `Cliente fin ${uid()}`);
  const e = await createEntry(owner.api, { contactId: c.id, description: 'Lançamento a limpar' });
  await p.goto('/app/config/office');
  await p.getByRole('button', { name: 'Limpar dados do financeiro' }).click();
  const dlg = p.getByRole('dialog');
  const btn = dlg.getByRole('button', { name: 'Limpar dados' });
  await expect(btn).toBeDisabled();
  await dlg.getByLabel('Texto de confirmação').fill('errado');
  await expect(btn).toBeDisabled();
  expect((await owner.api.post('/office/maintenance/cleanup-financial', { confirm: 'errado' })).status()).toBe(422);
  await dlg.getByLabel('Texto de confirmação').fill('LIMPAR');
  await btn.click();
  await expect(p.getByText('Os dados do financeiro foram removidos.')).toBeVisible();
  expect((await owner.api.get(`/financial/entries/${e.id}`)).status()).toBe(404);
  const audit = itemsOf(await sa.api.json(`/superadmin/tenants/${T.id}/audit`, { action: 'office.maintenance' }));
  expect(audit.map((a: any) => a.action)).toContain('office.maintenance.cleanupFinancial');
});
