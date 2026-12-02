import { demoPassword } from './credentials';
import { expect, type APIRequestContext, type Browser, type BrowserContext, type Page } from '@playwright/test';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { BASE } from '../target';
export { BASE } from '../target';

// Utilitários do grupo 30 (SA/AS + F-18/F-20/F-22/F-23). Os escritórios e usuários são criados pela API do painel
// (`/api/v1/superadmin/...`, que não mudou com a reorganização das telas em Contas e usuários, Planos e Cobranças).
// O login é limitado a 10 tentativas/5 min por IP (compartilhado com outras suítes), então
// as sessões são reaproveitadas via storageState em disco e o login espera a janela quando recebe 429.

export const PW = demoPassword;
export const NEW_PW = 'Senha-E2E-Teste-2026!';
export const U = {
  sa: 'superadmin@orvya.demo',
  silva: 'coordenador@silva.demo',
  silvaCollab: 'colaborador@silva.demo',
  oliveira: 'coordenador@oliveira.demo',
};

const STATE_DIR = path.join(__dirname, '..', '.auth-30', Buffer.from(new URL(BASE).origin).toString('hex'));
fs.mkdirSync(STATE_DIR, { recursive: true });
const statePath = (email: string) => path.join(STATE_DIR, `${email.replace(/[^a-z0-9]/gi, '_')}.json`);

export const uid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export async function csrfOf(ctx: BrowserContext) {
  return (await ctx.cookies()).find((c) => c.name === 'orvya_csrf')?.value ?? '';
}

/** Cliente de API amarrado a um contexto do navegador (cookies + CSRF). */
export function apiOf(ctx: BrowserContext) {
  const r = ctx.request;
  const h = async () => ({ 'X-CSRF-Token': await csrfOf(ctx) });
  const url = (p: string) => (p.startsWith('/api/') ? p : `/api/v1${p}`);
  return {
    get: (p: string, params?: Record<string, string | number | boolean>) => r.get(url(p), { params }),
    post: async (p: string, data?: unknown, headers?: Record<string, string>) => r.post(url(p), { data: data ?? {}, headers: { ...(await h()), ...headers } }),
    put: async (p: string, data?: unknown) => r.put(url(p), { data: data ?? {}, headers: await h() }),
    patch: async (p: string, data?: unknown) => r.patch(url(p), { data: data ?? {}, headers: await h() }),
    del: async (p: string, data?: unknown, headers?: Record<string, string>) => r.delete(url(p), { data, headers: { ...(await h()), ...headers } }),
    multipart: async (p: string, multipart: Record<string, any>) => r.post(url(p), { multipart, headers: await h() }),
    json: async (p: string, params?: Record<string, string | number | boolean>) => {
      const res = await r.get(url(p), { params });
      expect(res.status(), `GET ${p}: ${await res.text().catch(() => '')}`).toBe(200);
      return res.json();
    },
  };
}
export type Api = ReturnType<typeof apiOf>;

async function sessionValid(ctx: BrowserContext) {
  const res = await ctx.request.get('/api/v1/auth/me');
  return res.status() === 200;
}

/** Login via API com espera quando o limite por IP (429) é atingido. */
export async function apiLogin(ctx: BrowserContext, email: string, password = PW) {
  const deadline = Date.now() + 330_000;
  for (;;) {
    // garante cookie CSRF
    await ctx.request.get('/api/v1/auth/me');
    const res = await ctx.request.post('/api/v1/auth/login', { data: { email, password, remember: true }, headers: { 'X-CSRF-Token': await csrfOf(ctx) } });
    if (res.status() === 200 || res.status() === 201) return res;
    if (res.status() === 429 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 15_000));
      continue;
    }
    return res;
  }
}

/** Abre um contexto autenticado (reaproveitando a sessão em disco). */
export async function as(browser: Browser, email: string, password = PW, opts: { fresh?: boolean; viewport?: { width: number; height: number } } = {}) {
  const file = statePath(email);
  const base = { baseURL: BASE, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', viewport: opts.viewport ?? { width: 1366, height: 800 } };
  if (!opts.fresh && fs.existsSync(file)) {
    const ctx = await browser.newContext({ ...base, storageState: file });
    if (await sessionValid(ctx)) return { ctx, page: await ctx.newPage(), api: apiOf(ctx) };
    await ctx.close();
  }
  const ctx = await browser.newContext(base);
  const res = await apiLogin(ctx, email, password);
  expect(res.status(), `login ${email}: ${await res.text()}`).toBeLessThan(300);
  await ctx.storageState({ path: file });
  return { ctx, page: await ctx.newPage(), api: apiOf(ctx) };
}

/** Guarda a sessão atual de um contexto (ex.: após aceitar convite). */
export async function saveState(ctx: BrowserContext, email: string) {
  await ctx.storageState({ path: statePath(email) });
}
export function forgetState(email: string) {
  fs.rmSync(statePath(email), { force: true });
}

// ---------- Mailpit ----------
function mailpitAuth() {
  let v = process.env.MAILPIT_UI_AUTH;
  if (!v) {
    try {
      const env = fs.readFileSync(path.resolve(__dirname, '../../.env'), 'utf8');
      v = env.match(/^MAILPIT_UI_AUTH=(.*)$/m)?.[1]?.trim().replace(/^['"]|['"]$/g, '');
    } catch {
      /* sem .env */
    }
  }
  return v ? `Basic ${Buffer.from(v).toString('base64')}` : '';
}

export async function waitMail(request: APIRequestContext, to: string, opts: { subject?: RegExp; timeout?: number; since?: number } = {}) {
  const deadline = Date.now() + (opts.timeout ?? 45_000);
  const headers = { Authorization: mailpitAuth() };
  for (;;) {
    const res = await request.get(`${BASE}/mailpit/api/v1/search`, { params: { query: `to:"${to}"`, limit: 20 }, headers });
    if (res.ok()) {
      const body = await res.json();
      const msg = (body.messages ?? []).find((m: { Subject: string; Created: string }) => (!opts.subject || opts.subject.test(m.Subject)) && (!opts.since || Date.parse(m.Created) >= opts.since));
      if (msg) {
        const full = await (await request.get(`${BASE}/mailpit/api/v1/message/${msg.ID}`, { headers })).json();
        return { subject: msg.Subject as string, html: (full.HTML as string) ?? '', text: (full.Text as string) ?? '' };
      }
    }
    if (Date.now() > deadline) throw new Error(`E-mail para ${to} não chegou`);
    await new Promise((r) => setTimeout(r, 1500));
  }
}

export function linkFrom(mail: { html: string; text: string }, re: RegExp) {
  const m = (mail.html + '\n' + mail.text).match(re);
  if (!m) throw new Error(`Link ${re} não encontrado no e-mail`);
  return m[0].replace(/&amp;/g, '&');
}

// ---------- Escritórios descartáveis ----------

let mailOk: boolean | undefined;
/** O SMTP entrega no Mailpit? (o teste de SMTP do painel tenta enviar de fato). */
export async function mailWorks(sa: Api) {
  if (mailOk === undefined) {
    const r = await sa.post('/superadmin/integrations/smtp/test', { to: `e2e30-probe-${uid()}@e2e.test` });
    mailOk = r.ok() && (await r.json()).ok === true;
    if (!mailOk) console.warn('[30] SMTP não entrega (Mailpit indisponível): usando link de redefinição do Super Admin como alternativa ao convite por e-mail.');
  }
  return mailOk;
}

export interface E2EUsers {
  baseTenantId: string;
  owner: { id: string; email: string };
  member: { id: string; email: string };
}
const USERS_FILE = path.join(STATE_DIR, 'users.json');

/** Usuários próprios da suíte (com senha), criados uma única vez num escritório-base próprio. */
export async function ensureE2EUsers(sa: Api, browser: Browser): Promise<E2EUsers> {
  if (fs.existsSync(USERS_FILE)) {
    const u = JSON.parse(fs.readFileSync(USERS_FILE, 'utf8')) as E2EUsers;
    const d = await sa.get(`/superadmin/tenants/${u.baseTenantId}`);
    if (d.ok() && !(await d.json()).deletedAt) return u;
  }
  const id = uid();
  const ownerEmail = `e2e30-owner-${id}@e2e.test`;
  const memberEmail = `e2e30-member-${id}@e2e.test`;
  const res = await sa.post('/superadmin/tenants', {
    name: `E2E30 Base ${id}`, slug: `e2e30-base-${id}`, document: '', email: '', phone: '', planCode: 'BUSINESS', cycle: 'MONTHLY',
    initialState: { mode: 'COMPLIMENTARY', trialDays: null }, owner: { mode: 'INVITE', name: `Titular E2E ${id}`, email: ownerEmail, userId: null }, internalNotes: 'base da suíte E2E 30',
  });
  expect(res.status(), await res.text()).toBe(201);
  const base = await res.json();
  const o = await activateInvited(sa, browser, { tenantId: base.id, email: ownerEmail, name: `Titular E2E ${id}` });
  await o.ctx.close();
  const mr = await sa.post(`/superadmin/tenants/${base.id}/members`, { email: memberEmail, name: `Membro E2E ${id}`, profile: 'COLLABORATOR', isAdmin: false, canAccessFinancial: false, canAccessHonoraries: false });
  expect(mr.status(), await mr.text()).toBeLessThan(300);
  const m = await mr.json();
  const mm = await activateInvited(sa, browser, { tenantId: base.id, email: memberEmail, name: `Membro E2E ${id}` });
  await mm.ctx.close();
  const u: E2EUsers = { baseTenantId: base.id, owner: { id: base.owner?.id ?? base.ownerUserId, email: ownerEmail }, member: { id: m.userId, email: memberEmail } };
  fs.writeFileSync(USERS_FILE, JSON.stringify(u, null, 2));
  return u;
}

/** Cria um escritório novo pelo Super Admin cujo titular é o usuário-titular da suíte. */
export async function createTenant(sa: Api, browser: Browser, opts: { planCode?: string; mode?: 'TRIAL' | 'COMPLIMENTARY' | 'PAID'; trialDays?: number; prefix?: string; document?: string; email?: string } = {}) {
  const users = await ensureE2EUsers(sa, browser);
  const id = uid();
  const name = `${opts.prefix ?? 'E2E30'} Escritório ${id}`;
  const res = await sa.post('/superadmin/tenants', {
    name, slug: `e2e30-${id}`, document: opts.document ?? '', email: opts.email ?? '', phone: '', planCode: opts.planCode ?? 'BUSINESS', cycle: 'MONTHLY',
    initialState: { mode: opts.mode ?? 'TRIAL', trialDays: opts.mode === 'COMPLIMENTARY' ? null : opts.trialDays ?? 10 },
    owner: { mode: 'EXISTING', userId: users.owner.id, email: users.owner.email, name: null }, internalNotes: 'criado pela suíte E2E 30',
  });
  expect(res.status(), await res.text()).toBe(201);
  const t = await res.json();
  return { id: t.id as string, name, slug: `e2e30-${id}`, users, warning: t.warning as string | undefined };
}

/** Sessão de um usuário da suíte posicionada no escritório indicado. */
export async function inTenant(browser: Browser, email: string, tenantId: string, opts: { viewport?: { width: number; height: number } } = {}) {
  const s = await as(browser, email, NEW_PW, opts);
  const me = await (await s.api.get('/auth/me')).json();
  if (me.tenant?.id !== tenantId) {
    const r = await s.api.post('/auth/switch-tenant', { tenantId });
    expect(r.status(), await r.text()).toBeLessThan(300);
  }
  return s;
}

/** Adiciona o membro da suíte a um escritório (via Super Admin) já ativo. */
export async function addSuiteMember(sa: Api, browser: Browser, tenantId: string, users: E2EUsers, profile = 'COLLABORATOR') {
  // O mesmo e-mail já recebeu convites de outros escritórios: só vale o que chegar depois deste pedido.
  const since = Date.now() - 1000;
  const r = await sa.post(`/superadmin/tenants/${tenantId}/members`, { email: users.member.email, profile, isAdmin: false, canAccessFinancial: false, canAccessHonoraries: false });
  expect(r.status(), await r.text()).toBeLessThan(300);
  const m = await r.json();
  // O vínculo só fica ativo com o aceite do convidado, também pelo painel da plataforma.
  const accepted = await activateInvited(sa, browser, { tenantId, email: users.member.email, name: `Membro E2E ${tenantId.slice(-6)}`, since });
  await accepted.ctx.close();
  return m.id as string;
}

/** Exclui (soft delete) um escritório da suíte. */
export async function deleteTenant(sa: Api, t: { id: string; name: string }) {
  await sa.del(`/superadmin/tenants/${t.id}`, { confirmName: t.name, reason: 'limpeza da suíte E2E 30', skipExport: true });
}

/** Ativa um convidado: pelo link do e-mail (Mailpit) ou, sem SMTP, por link de redefinição + ativação do vínculo pelo Super Admin. */
async function acceptInvite(browser: Browser, email: string, name: string, password: string, since?: number) {
  const ctx = await browser.newContext({ baseURL: BASE, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' });
  try {
    const mail = await waitMail(ctx.request, email, { subject: /convite|portal/i, since });
    const link = linkFrom(mail, /\/invite\/[A-Za-z0-9_-]+/);
    await ctx.request.get('/api/v1/auth/csrf');
    const response = await ctx.request.post('/api/v1/auth/accept-invite', { data: { token: link.split('/invite/')[1], name, password }, headers: { 'X-CSRF-Token': await csrfOf(ctx) } });
    expect(response.status(), await response.text()).toBe(200);
    await saveState(ctx, email);
    return { ctx, page: await ctx.newPage(), api: apiOf(ctx), link };
  } catch (error) {
    await ctx.close();
    throw error;
  }
}

export async function activateInvited(sa: Api, browser: Browser, who: { tenantId: string; email: string; name: string; password?: string; since?: number }) {
  const password = who.password ?? NEW_PW;
  if (await mailWorks(sa)) return acceptInvite(browser, who.email, who.name, password, who.since);
  const users = await sa.json('/superadmin/users', { q: who.email });
  const user = itemsOf(users).find((u: any) => u.email === who.email);
  expect(user, `usuário ${who.email}`).toBeTruthy();
  const r = await sa.post(`/superadmin/users/${user.id}/password-reset`, { delivery: 'LINK' });
  expect(r.status(), await r.text()).toBeLessThan(300);
  const { link } = await r.json();
  const ctx = await browser.newContext({ baseURL: BASE, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', viewport: { width: 1366, height: 800 } });
  await ctx.request.get('/api/v1/auth/me');
  const rr = await ctx.request.post('/api/v1/auth/reset-password', { data: { token: link.split('/reset-password/')[1], password }, headers: { 'X-CSRF-Token': await csrfOf(ctx) } });
  expect(rr.status(), await rr.text()).toBeLessThan(300);
  const members = await sa.json(`/superadmin/tenants/${who.tenantId}/members`, { pageSize: 100 });
  const m = itemsOf(members).find((x: any) => x.email === who.email);
  expect(m, `vínculo de ${who.email}`).toBeTruthy();
  const pr = await sa.patch(`/superadmin/tenants/${who.tenantId}/members/${m.id}`, { status: 'ACTIVE' });
  expect(pr.status(), await pr.text()).toBeLessThan(300);
  const lr = await apiLogin(ctx, who.email, password);
  expect(lr.status(), await lr.text()).toBeLessThan(300);
  await saveState(ctx, who.email);
  return { ctx, page: await ctx.newPage(), api: apiOf(ctx), link: '' };
}

/** Lê o primeiro item de uma lista paginada do app (`items`) ou do painel (`data`). */
export const itemsOf = (b: any): any[] => b?.items ?? b?.data ?? (Array.isArray(b) ? b : []);

/**
 * Aba de uma página do painel Super Admin: as `Tabs` do design system (as mesmas do aplicativo), numa lista de abas com
 * o nome da página (ou da seção, como "Seções do escritório"), que alternam `?tab=`; a aba atual tem
 * `aria-selected="true"`.
 */
export function pageTab(page: Page, section: string, name: RegExp | string) {
  return page.getByRole('tablist', { name: section, exact: true }).getByRole('tab', { name });
}

/**
 * Filtros de uma listagem do painel: o botão único "Filtrar" abre o painel, escolhe a opção do grupo e aplica.
 */
export async function applyFilter(page: Page, panel: string, option: RegExp | string) {
  await page.getByRole('button', { name: /^Filtrar/ }).click();
  const dialog = page.getByRole('dialog', { name: panel, exact: true });
  await dialog.getByRole('radio', { name: option }).click();
  await dialog.getByRole('button', { name: 'Aplicar', exact: true }).click();
  await expect(dialog).toHaveCount(0);
}

/**
 * Escolhe uma opção do menu lateral de uma lista (ex.: a Situação, no `FilterSectionLayout` do Super Admin), que fica
 * fora do botão "Filtrar", e confere que ela ficou marcada.
 */
export async function pickSection(page: Page, nav: string, option: RegExp | string) {
  const item = page.getByRole('navigation', { name: nav, exact: true }).getByRole('button', { name: option });
  await item.click();
  await expect(item).toHaveAttribute('aria-current', 'page');
}

/** Verifica ausência de rolagem horizontal. */
export async function expectNoHScroll(page: Page) {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(over, 'rolagem horizontal').toBeLessThanOrEqual(1);
}

// ---------- Dados do app ----------
export async function okJson(res: Awaited<ReturnType<Api['post']>>, what = '') {
  expect(res.status(), `${what} ${await res.text()}`).toBeLessThan(300);
  return res.json();
}
export async function createContact(api: Api, name: string, extra: Record<string, unknown> = {}) {
  return okJson(await api.post('/contacts', { kind: 'PERSON', isClient: true, name, ...extra }), 'contato');
}
export async function createMatter(api: Api, title: string, opts: { clientId?: string; clientName?: string; responsibleId: string; visibility?: string; teamId?: string | null }) {
  return okJson(
    await api.post('/matters', {
      type: 'CASE',
      title,
      responsibleId: opts.responsibleId,
      visibility: opts.visibility ?? 'PUBLIC',
      teamId: opts.teamId ?? null,
      parties: [{ contactId: opts.clientId ?? null, contactName: opts.clientId ? null : opts.clientName ?? `Cliente ${title}`, roleName: 'Autor', isClient: true, isMainClient: true }],
    }),
    'processo',
  );
}
export async function createEntry(api: Api, opts: { contactId: string; description: string; value?: string; matterId?: string | null; direction?: 'IN' | 'OUT' }) {
  const cats = await api.json('/financial/categories');
  const cat = itemsOf(cats).find((c: any) => c.allowsEntries && !c.isSystem) ?? itemsOf(cats)[0];
  const accounts = await api.json('/financial/accounts');
  const acc = accounts.find((a: any) => a.isDefault) ?? accounts[0];
  const due = new Date(Date.now() + 10 * 86400_000).toISOString().slice(0, 10);
  return okJson(
    await api.post('/financial/entries', { direction: opts.direction ?? 'IN', kind: 'STANDALONE', dueDate: due, counterpartId: opts.contactId, description: opts.description, value: opts.value ?? '150.00', categoryId: cat.id, accountId: acc.id, matterId: opts.matterId ?? null }),
    'lançamento',
  );
}
