import { demoPassword } from './credentials';
import { catalogTitle } from './activity-titles';
import fs from 'node:fs';
import path from 'node:path';
import { expect, request as pwRequest, type APIRequestContext, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { DEMO } from './helpers';
import { BASE } from '../target';
export { BASE } from '../target';

// Helpers do grupo 10 (F-01…F-07, F-16, F-19). Sessões em cache (o login tem limite por IP compartilhado
// com as demais suítes) e usuários novos criados por convite (nunca alteramos os usuários demo).

export const PASSWORD = demoPassword;
const AUTH_DIR = path.join(__dirname, '..', '.auth', Buffer.from(new URL(BASE).origin).toString('hex'));

export type Who = { email: string; password: string };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Login via API num contexto (cookies ficam no contexto). Repete em 429 (limite por IP). */
export async function apiLogin(req: APIRequestContext, who: Who) {
  const r = await rawLogin(req, who.email, who.password);
  if (!r.ok()) throw new Error(`login ${who.email} falhou: ${r.status()} ${await r.text()}`);
}

/**
 * Preenche o login na UI e envia. Se o limite de tentativas por IP (compartilhado com as outras suítes)
 * estourar ("Muitas tentativas"), espera e tenta de novo. Devolve depois que a resposta do login chega.
 */
export async function uiLogin(page: Page, email: string, password: string) {
  for (let i = 0; i < 16; i++) {
    await page.getByLabel('E-mail').fill(email);
    await page.getByLabel('Senha', { exact: true }).fill(password);
    const [res] = await Promise.all([page.waitForResponse((r) => r.url().includes('/api/v1/auth/login')), page.getByRole('button', { name: /entrar/i }).click()]);
    if (res.status() !== 429) return res.status();
    const body = await res.json().catch(() => ({}));
    if (body?.error?.code === 'ACCOUNT_LOCKED') return 429;
    await page.getByRole('button', { name: 'Fechar aviso' }).first().click().catch(() => undefined);
    await sleep(20_000);
  }
  throw new Error('login: limite de tentativas por IP');
}

/** POST /auth/login cru (para testes de falha), repetindo enquanto o limite por IP estiver estourado. */
export async function rawLogin(req: APIRequestContext, email: string, password: string) {
  for (let i = 0; i < 16; i++) {
    await req.get('/api/v1/auth/csrf');
    const csrfTok = (await req.storageState()).cookies.find((c) => c.name === 'orvya_csrf')?.value ?? '';
    const r = await req.post('/api/v1/auth/login', { data: { email, password }, headers: { 'X-CSRF-Token': csrfTok } });
    if (r.status() !== 429) return r;
    const body = await r.json().catch(() => ({}));
    if (body?.error?.code !== 'RATE_LIMITED') return r;
    await sleep(20_000);
  }
  throw new Error('login: limite de tentativas por IP');
}

/** Contas criadas por teste abrem com as boas-vindas da OAB, que cobririam a tela em exercício. */
export function dismissWelcome(p: Page) {
  void p.addLocatorHandler(p.getByRole('dialog', { name: 'Bem-vindo ao Orvya!' }), async (d) => {
    await d.getByRole('button', { name: 'Agora não / Não possuo OAB' }).click();
  });
}

/** Fecha automaticamente as dicas de onboarding (coachmarks "Entendi") que sobrepõem botões. */
export function guardCoachmarks(ctx: BrowserContext) {
  ctx.on('page', (p) => {
    void p.addLocatorHandler(p.locator('[role="dialog"]:has(button:text-is("Entendi"))'), async (d) => {
      await d.getByRole('button', { name: 'Entendi' }).click();
    });
    dismissWelcome(p);
  });
  return ctx;
}

async function dismissCoachmarks(ctx: BrowserContext) {
  for (const key of ['workspace', 'calendar', 'kanban', 'matters', 'publications', 'documents'])
    await api(ctx, 'POST', `/me/help-tips/coach.${key}/dismiss`);
  return guardCoachmarks(ctx);
}

/** Contexto autenticado reutilizando o storageState salvo em disco (valida com /auth/me). */
export async function authedContext(browser: Browser, who: Who): Promise<BrowserContext> {
  fs.mkdirSync(AUTH_DIR, { recursive: true });
  const file = path.join(AUTH_DIR, `10-${who.email.replace(/[^a-z0-9]/gi, '_')}.json`);
  if (fs.existsSync(file)) {
    const ctx = await browser.newContext({ baseURL: BASE, storageState: file });
    const me = await ctx.request.get('/api/v1/auth/me');
    if (me.ok() && (await me.json())?.user?.email === who.email) return dismissCoachmarks(ctx);
    await ctx.close();
  }
  const ctx = await browser.newContext({ baseURL: BASE });
  await apiLogin(ctx.request, who);
  await ctx.storageState({ path: file });
  return dismissCoachmarks(ctx);
}

export async function authedPage(browser: Browser, who: Who) {
  const ctx = await authedContext(browser, who);
  const page = await ctx.newPage();
  return { ctx, page };
}

async function csrfOf(ctx: BrowserContext) {
  let c = (await ctx.cookies()).find((x) => x.name === 'orvya_csrf')?.value;
  if (!c) {
    await ctx.request.get('/api/v1/auth/csrf');
    c = (await ctx.cookies()).find((x) => x.name === 'orvya_csrf')?.value;
  }
  return c ?? '';
}

/** Chamadas à API reutilizando a sessão do contexto. Lança erro se o status não for 2xx (exceto `raw`). */
export async function api<T = any>(ctx: BrowserContext, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', p: string, data?: unknown, opts: { raw?: boolean; headers?: Record<string, string> } = {}): Promise<T> {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (method !== 'GET') headers['X-CSRF-Token'] = await csrfOf(ctx);
  const r = await ctx.request.fetch(`/api/v1${p}`, { method, data, headers });
  if (opts.raw) return r as unknown as T;
  if (!r.ok()) throw new Error(`${method} ${p} → ${r.status()} ${await r.text()}`);
  const t = await r.text();
  return (t ? JSON.parse(t) : undefined) as T;
}

// ---------------- Mailpit ----------------
let mailAuth: string | null = null;
function mailpitAuth() {
  if (mailAuth) return mailAuth;
  let v = process.env.MAILPIT_UI_AUTH ?? '';
  if (!v) {
    try {
      const env = fs.readFileSync(path.resolve(__dirname, '../../.env'), 'utf8');
      v = /^MAILPIT_UI_AUTH=(.*)$/m.exec(env)?.[1]?.trim().replace(/^['"]|['"]$/g, '') ?? '';
    } catch {
      /* sem .env */
    }
  }
  mailAuth = `Basic ${Buffer.from(v).toString('base64')}`;
  return mailAuth;
}

let mailCtx: APIRequestContext | null = null;
async function mailpit() {
  mailCtx ??= await pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { Authorization: mailpitAuth() } });
  return mailCtx;
}

/** Espera um e-mail para `to` (assunto opcional) e devolve texto + HTML. */
export async function waitForMail(to: string, subject?: RegExp, timeoutMs = 60_000, contains?: string) {
  const mp = await mailpit();
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const r = await mp.get(`/mailpit/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}&limit=50`);
    if (r.ok()) {
      const list = (await r.json()).messages as { ID: string; Subject: string }[];
      for (const m of list.filter((x) => !subject || subject.test(x.Subject))) {
        const full = await (await mp.get(`/mailpit/api/v1/message/${m.ID}`)).json();
        const mail = { subject: full.Subject as string, text: (full.Text as string) ?? '', html: (full.HTML as string) ?? '' };
        if (!contains || (mail.text + mail.html).includes(contains)) return mail;
      }
    }
    await sleep(1500);
  }
  throw new Error(`E-mail para ${to} não chegou`);
}

export const linkFrom = (mail: { text: string; html: string }, re: RegExp) => {
  const m = re.exec(mail.html) ?? re.exec(mail.text);
  if (!m) throw new Error(`Link ${re} não encontrado no e-mail`);
  return m[0].replace(/&amp;/g, '&');
};

// ---------------- Usuários novos ----------------
export const stamp = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export interface FreshUser extends Who {
  name: string;
  memberId: string;
  userId: string;
}

/** Convida um usuário novo (via API do admin) e aceita o convite pelo link do e-mail. Retorna o contexto já autenticado. */
export async function freshUser(
  browser: Browser,
  admin: BrowserContext,
  opts: { profile?: 'COORDINATOR' | 'AUTONOMOUS_LAWYER' | 'SUPERVISED_LAWYER' | 'COLLABORATOR'; isAdmin?: boolean; prefix?: string } = {},
): Promise<{ user: FreshUser; ctx: BrowserContext }> {
  const s = stamp();
  const email = `e2e10.${opts.prefix ?? 'u'}.${s}@orvya.test`;
  const name = `E2E ${opts.prefix ?? 'Usuário'} ${s}`;
  const profile = opts.profile ?? 'AUTONOMOUS_LAWYER';
  const m = await api(admin, 'POST', '/office/members', { name, email, profile, isAdmin: profile === 'COLLABORATOR' ? false : !!opts.isAdmin, canAccessFinancial: false, canAccessHonoraries: false });
  const mail = await waitForMail(email, /Convite/);
  const token = linkFrom(mail, /\/invite\/[A-Za-z0-9_-]+/).split('/invite/')[1];
  const ctx = guardCoachmarks(await browser.newContext({ baseURL: BASE }));
  const r = await api(ctx, 'POST', '/auth/accept-invite', { token, name, password: PASSWORD, gender: 'FEMALE' }, { raw: true });
  const rr = r as unknown as { ok(): boolean; status(): number; text(): Promise<string> };
  if (!rr.ok()) throw new Error(`accept-invite ${rr.status()} ${await rr.text()}`);
  // Dicas de onboarding (coachmarks) já vistas: elas sobrepõem botões da página
  for (const k of ['workspace', 'calendar', 'kanban', 'matters', 'publications', 'documents']) await api(ctx, 'POST', `/me/help-tips/coach.${k}/dismiss`).catch(() => undefined);
  const me = await api(ctx, 'GET', '/auth/me');
  return { user: { email, password: PASSWORD, name, memberId: m.id, userId: me.user.id }, ctx };
}

/** Libera a vaga do plano: desativa o usuário criado pelo teste (somente usuários e2e10.*). */
export async function deactivate(admin: BrowserContext, u: FreshUser | undefined) {
  if (!u || !u.email.startsWith('e2e10.')) return;
  await api(admin, 'PATCH', `/office/members/${u.memberId}`, { status: 'INACTIVE' }).catch(() => undefined);
}

export const coordinator = DEMO.coordinator;
export const collaborator = DEMO.collaborator;

/** Toast visível com o texto. */
export async function toast(page: Page, text: string | RegExp) {
  await expect(page.locator('[role="status"], [role="alert"], [data-sonner-toast]').filter({ hasText: text }).first()).toBeVisible();
}

/** Data ISO (YYYY-MM-DD) de hoje em São Paulo, deslocada em `n` dias. */
export function spDate(n = 0) {
  return new Date(Date.now() - 3 * 3600_000 + n * 86400_000).toISOString().slice(0, 10);
}
export const br = (iso: string) => iso.split('-').reverse().join('/');

/** Diálogo modal pelo título (aria-label). */
export const dialog = (page: Page, title: string | RegExp) => page.getByRole('dialog', { name: title });

export function activityTitle(ctx: BrowserContext, type: 'TASK' | 'EVENT' | 'DEADLINE' | 'HEARING', title: string) {
  return catalogTitle({ get: (path) => api(ctx, 'GET', path), post: (path, body) => api(ctx, 'POST', path, body) }, type, title);
}
