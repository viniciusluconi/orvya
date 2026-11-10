import { type BrowserContext, type Page } from '@playwright/test';
import { demoPassword } from './credentials';

export const DEMO = {
  superAdmin: { email: process.env.E2E_SA_EMAIL ?? 'superadmin@orvya.demo', password: process.env.E2E_SA_PASSWORD ?? demoPassword },
  coordinator: { email: process.env.E2E_USER_EMAIL ?? 'coordenador@silva.demo', password: demoPassword },
  collaborator: { email: process.env.E2E_COLLAB_EMAIL ?? 'colaborador@silva.demo', password: demoPassword },
  otherTenant: { email: process.env.E2E_OTHER_EMAIL ?? 'coordenador@oliveira.demo', password: demoPassword },
};

export async function login(page: Page, who: { email: string; password: string }) {
  await page.goto('/login');
  await page.getByLabel('E-mail').fill(who.email);
  await page.getByLabel('Senha', { exact: true }).fill(who.password);
  await page.getByRole('button', { name: /entrar/i }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
}

export async function logout(page: Page) {
  await page.request.post('/api/v1/auth/logout', { headers: { 'X-CSRF-Token': await csrf(page) } });
}

export async function csrf(page: Page) {
  const cookies = await page.context().cookies();
  return cookies.find((c) => c.name === 'orvya_csrf')?.value ?? '';
}

/** Cenários com API fictícia: as mutações exigem o cookie do CSRF de duplo envio, que só a API real emitiria. */
export async function seedCsrfCookie(context: BrowserContext, baseURL: string | undefined) {
  await context.addCookies([{ name: 'orvya_csrf', value: 'e2e', url: baseURL! }]);
}

/** Cor de uma variável do tema resolvida pelo navegador, no formato de `getComputedStyle`. */
export function themeColor(page: Page, variable: string) {
  return page.evaluate((name) => {
    const probe = document.createElement('div');
    probe.style.color = `var(${name})`;
    document.body.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  }, variable);
}

/** Chamada à API reutilizando a sessão do navegador. */
export async function apiPost(page: Page, path: string, data: unknown) {
  return page.request.post(`/api/v1${path}`, { data, headers: { 'X-CSRF-Token': await csrf(page) } });
}
