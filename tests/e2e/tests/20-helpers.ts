import { demoPassword } from './credentials';
import { test as base, expect, request as pwRequest, type APIResponse, type Browser, type Page } from '@playwright/test';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { csrf } from './helpers';
import { BASE } from '../target';

// O login é limitado a 10 tentativas / 5 min por IP (compartilhado com outras suítes em paralelo):
// as sessões são criadas via API uma única vez e reaproveitadas via storageState em disco.
const STATE_DIR = path.join(__dirname, '..', '.auth-20', Buffer.from(new URL(BASE).origin).toString('hex'));
fs.mkdirSync(STATE_DIR, { recursive: true });

async function valid(file: string, email: string) {
  if (!fs.existsSync(file)) return false;
  const ctx = await pwRequest.newContext({ baseURL: BASE, storageState: file, ignoreHTTPSErrors: true });
  try {
    const response = await ctx.get('/api/v1/auth/me');
    return response.ok() && (await response.json()).user?.email === email;
  } finally {
    await ctx.dispose();
  }
}

/** Caminho do storageState com sessão válida do usuário (faz login via API se necessário). */
export async function sessionFile(who: { email: string; password: string }) {
  const file = path.join(STATE_DIR, `${who.email.replace(/[^a-z0-9]/gi, '_')}.json`);
  if (await valid(file, who.email)) return file;
  const deadline = Date.now() + 320_000;
  for (;;) {
    const ctx = await pwRequest.newContext({ baseURL: BASE, ignoreHTTPSErrors: true });
    try {
      await ctx.get('/api/v1/auth/csrf');
      const token = (await ctx.storageState()).cookies.find((c) => c.name === 'orvya_csrf')?.value ?? '';
      const r = await ctx.post('/api/v1/auth/login', { data: { email: who.email, password: who.password, remember: true }, headers: { 'X-CSRF-Token': token } });
      if (r.ok()) {
        await ctx.storageState({ path: file });
        return file;
      }
      if (r.status() !== 429 || Date.now() > deadline) throw new Error(`login ${who.email} → ${r.status()} ${await r.text()}`);
    } finally {
      await ctx.dispose();
    }
    await new Promise((res) => setTimeout(res, 15_000));
  }
}

/** Novo contexto + página autenticados como `who`. */
export async function pageAs(browser: Browser, who: { email: string; password: string }) {
  const ctx = await browser.newContext({ storageState: await sessionFile(who), locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' });
  await ctx.addInitScript((keys) => {
    try {
      for (const k of keys) localStorage.setItem(`orvya.tip.${k}`, '1');
    } catch {
      /* ignore */
    }
  }, TIP_KEYS);
  return ctx.newPage();
}

/** Usuários demo adicionais usados pelos fluxos do grupo 20 (F-08…F-21). */
export const PW = demoPassword;
export const U = {
  coord: { email: 'coordenador@silva.demo', password: PW },
  autonomo: { email: 'autonomo@silva.demo', password: PW },
  supervisionado: { email: 'supervisionado@silva.demo', password: PW },
  colaborador: { email: 'colaborador@silva.demo', password: PW },
  oliveira: { email: 'coordenador@oliveira.demo', password: PW },
  sa: { email: 'superadmin@orvya.demo', password: PW },
};

/** Cliente HTTP da API reaproveitando a sessão (cookies) do navegador. */
export function api(page: Page) {
  const call = async (method: string, path: string, data?: unknown, headers: Record<string, string> = {}): Promise<APIResponse> => {
    const h = { 'X-CSRF-Token': await csrf(page), ...headers };
    const url = `/api/v1${path}`;
    const opts = { headers: h, data: data as never };
    switch (method) {
      case 'GET': return page.request.get(url, { headers: h });
      case 'POST': return page.request.post(url, opts);
      case 'PUT': return page.request.put(url, opts);
      case 'PATCH': return page.request.patch(url, opts);
      default: return page.request.delete(url, opts);
    }
  };
  const ok = async <T = any>(method: string, path: string, data?: unknown): Promise<T> => {
    const r = await call(method, path, data);
    if (!r.ok()) throw new Error(`${method} ${path} → ${r.status()} ${await r.text()}`);
    const t = await r.text();
    return (t ? JSON.parse(t) : null) as T;
  };
  return {
    raw: call,
    get: <T = any>(p: string) => ok<T>('GET', p),
    post: <T = any>(p: string, d?: unknown) => ok<T>('POST', p, d ?? {}),
    put: <T = any>(p: string, d?: unknown) => ok<T>('PUT', p, d ?? {}),
    patch: <T = any>(p: string, d?: unknown) => ok<T>('PATCH', p, d ?? {}),
    del: <T = any>(p: string) => ok<T>('DELETE', p),
    me: () => ok<any>('GET', '/auth/me'),
  };
}
export type Api = ReturnType<typeof api>;

/** Sufixo curto e único (somente letras minúsculas) — útil para buscas e filtros. */
export const uid = () => {
  const n = Date.now() + Math.floor(Math.random() * 1000);
  return n.toString(36).replace(/[0-9]/g, (d) => 'abcdefghij'[+d]);
};

function dv(nums: number[], weights: number[]) {
  const s = nums.reduce((a, n, i) => a + n * weights[i], 0) % 11;
  return s < 2 ? 0 : 11 - s;
}
export function cpf() {
  const b = Array.from({ length: 9 }, () => Math.floor(Math.random() * 10));
  if (new Set(b).size === 1) b[0] = (b[0] + 1) % 10;
  const d1 = dv(b, [10, 9, 8, 7, 6, 5, 4, 3, 2]);
  const d2 = dv([...b, d1], [11, 10, 9, 8, 7, 6, 5, 4, 3, 2]);
  return [...b, d1, d2].join('');
}
export function cnpj() {
  const b = [...Array.from({ length: 8 }, () => Math.floor(Math.random() * 10)), 0, 0, 0, 1];
  const d1 = dv(b, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  const d2 = dv([...b, d1], [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return [...b, d1, d2].join('');
}

/** Cria um contato pela API. */
export async function createContact(a: Api, name: string, extra: Record<string, unknown> = {}) {
  return a.post<{ id: string; name: string }>('/contacts', { kind: 'PERSON', isClient: true, name, phones: [], emails: [], websites: [], addresses: [], documents: {}, bankAccount: {},  ...extra });
}

let roleCache: Record<string, string> = {};
export async function roleId(a: Api, label: string) {
  if (roleCache[label]) return roleCache[label];
  const r = await a.get<{ id: string; label: string }[]>(`/suggest?type=stakeholder-role&q=${encodeURIComponent(label)}&limit=20`);
  const f = r.find((x) => x.label === label);
  if (!f) throw new Error(`Qualificação ${label} não encontrada`);
  roleCache = { ...roleCache, [label]: f.id };
  return f.id;
}

/** Cria um processo pela API com o cliente informado como Autor. */
export async function createMatter(a: Api, title: string, clientId: string, extra: Record<string, unknown> = {}) {
  const me = await a.me();
  const autor = await roleId(a, 'Autor');
  return a.post<{ id: string; title: string }>('/matters', {
    type: 'LAWSUIT',
    title,
    parties: [{ contactId: clientId, roleId: autor, isClient: true, isMainClient: true }],
    instance: 'FIRST',
    responsibleId: me.user.id,
    visibility: 'PUBLIC',
    ...extra,
  });
}

/** Aguarda um download disparado por `trigger` e devolve o conteúdo. */
export async function download(page: Page, trigger: () => Promise<unknown>) {
  const [d] = await Promise.all([page.waitForEvent('download'), trigger()]);
  const path = await d.path();
  const fs = await import('node:fs');
  return { name: d.suggestedFilename(), body: fs.readFileSync(path!) };
}

export async function expectToastText(page: Page, text: string | RegExp) {
  await expect(page.getByRole('status').or(page.getByRole('alert')).or(page.locator('[data-sonner-toast]')).filter({ hasText: text }).first()).toBeVisible({ timeout: 15_000 });
}

export const today = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);

const TIP_KEYS = ['coach.matters', 'coach.kanban', 'coach.workspace', 'coach.calendar', 'coach.publications', 'coach.documents', 'coach.contacts', 'coach.financial', 'coach.billing', 'coach.consultations', 'invite-colleagues'];
/** `test` com dicas/coachmarks de onboarding já dispensadas (não interceptam cliques). */
export const test = base.extend<{ noTips: void }>({
  noTips: [
    async ({ context }, use) => {
      await context.addInitScript((keys) => {
        try {
          for (const k of keys) localStorage.setItem(`orvya.tip.${k}`, '1');
        } catch {
          /* ignore */
        }
      }, TIP_KEYS);
      await use();
    },
    { auto: true },
  ],
});
export { expect };

/** Escolhe a primeira opção do campo de busca que começa com `text`. */
export async function pickIn(page: Page, input: ReturnType<Page['getByRole']>, text: string) {
  await input.click();
  await input.fill(text);
  await page.getByRole('listbox').getByRole('option', { name: new RegExp(`^${text}`) }).first().click();
}
