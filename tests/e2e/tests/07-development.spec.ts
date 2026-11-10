import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseEnv } from 'node:util';

test.skip(process.env.ORVYA_DEV_E2E !== '1', 'Execute explicitamente contra pnpm dev com ORVYA_DEV_E2E=1.');

test.beforeEach(async ({ request }) => {
  await expect.poll(async () => {
    try { return (await request.get('/__orvya_dev', { timeout: 2000 })).status(); } catch { return 0; }
  }, { timeout: 30000 }).toBe(200);
  const response = await request.get('/__orvya_dev');
  expect(response.ok()).toBe(true);
  const mode = await response.json();
  expect(mode.mode).toBe('development');
  expect(mode.database).toMatch(/^orvya_dev(?:_[a-z0-9_]+)?$/);
  await expect.poll(async () => {
    try { return (await request.get('/api/v1/healthz', { timeout: 2000 })).status(); } catch { return 0; }
  }, { timeout: 30000 }).toBe(200);
});

async function login(page: Page, email = 'coordenador@silva.demo') {
  const local = resolve(__dirname, '../../.env.development');
  const password = process.env.DEMO_PASSWORD || (existsSync(local) ? parseEnv(readFileSync(local, 'utf8')).DEMO_PASSWORD : undefined) || 'Orvya-Dev-2026!';
  await page.request.get('/api/v1/auth/csrf');
  const token = (await page.context().cookies()).find((cookie) => cookie.name === 'orvya_csrf')?.value ?? '';
  const response = await page.request.post('/api/v1/auth/login', {
    headers: { 'X-CSRF-Token': token },
    data: { email, password },
  });
  expect(response.status()).toBe(200);
  return token;
}

test('base rica, autenticação real e dados editáveis', async ({ page }) => {
  const token = await login(page);
  await page.goto('/app/workspace');
  await expect(page.getByRole('heading', { name: /^(Bom dia|Boa tarde|Boa noite), /, level: 1 })).toBeVisible();
  await expect(page).toHaveTitle('ORVYA');
  const contacts = await (await page.request.get('/api/v1/contacts?limit=1')).json();
  const mode = await (await page.request.get('/__orvya_dev')).json();
  expect(contacts.total).toBeGreaterThanOrEqual(mode.profile === 'rich' ? 160 : 40);
  const headers = { 'X-CSRF-Token': token };
  const created = await page.request.post('/api/v1/contacts', { headers, data: { name: `Contato desenvolvimento ${Date.now()}`, kind: 'PERSON', isClient: false } });
  expect(created.status()).toBe(201);
  const contact = await created.json();
  try {
    const updated = await page.request.put(`/api/v1/contacts/${contact.id}`, { headers, data: { name: 'Contato fictício atualizado', kind: 'PERSON', isClient: false } });
    expect(updated.ok()).toBe(true);
    const saved = await (await page.request.get(`/api/v1/contacts/${contact.id}`)).json();
    expect(saved.name).toBe('Contato fictício atualizado');
  } finally {
    expect((await page.request.delete(`/api/v1/contacts/${contact.id}`, { headers })).ok()).toBe(true);
  }
});

test('portal possui processo e PDF fictício para download', async ({ page }) => {
  await login(page, 'cliente@silva.demo');
  await page.goto('/portal');
  await expect(page.getByRole('heading', { name: 'Meus processos', exact: true })).toBeVisible();
  const matters = await (await page.request.get('/api/v1/portal/matters')).json();
  expect(matters.length).toBeGreaterThan(0);
  let file: { id: string; kind: string } | undefined;
  for (const item of matters) {
    const matter = await (await page.request.get(`/api/v1/portal/matters/${item.id}`)).json();
    file = matter.documents.find((document: { kind: string }) => document.kind === 'FILE');
    if (file) break;
  }
  expect(file).toBeTruthy();
  const download = await page.request.get(`/api/v1/portal/documents/${file!.id}/download`);
  expect(download.ok()).toBe(true);
  expect(download.headers()['content-type']).toContain('application/pdf');
  expect((await download.body()).subarray(0, 4).toString()).toBe('%PDF');
});

test('alteração React aparece sem build; Fast Refresh preserva estado', async ({ page, request }) => {
  const info = await (await request.get('/__orvya_dev')).json();
  const web = resolve(__dirname, '../../apps/web');
  const id = `dev-smoke-${process.pid}-${Date.now()}`;
  const component = join(web, 'src', `${id}.tsx`);
  const entry = join(web, 'src', `${id}-entry.tsx`);
  const html = join(web, `${id}.html`);
  const source = (version: string) => `import { useState } from 'react';
    export default function Smoke() { const [count, setCount] = useState(0); return <button onClick={() => setCount(count + 1)}>${version} — {count}</button>; }`;
  try {
    writeFileSync(component, source('versao-1'));
    writeFileSync(entry, `import { createRoot } from 'react-dom/client'; import Smoke from './${id}'; createRoot(document.getElementById('root')!).render(<Smoke />);`);
    writeFileSync(html, `<html><head><title>Desenvolvimento</title></head><body><div id="root"></div><script type="module" src="/src/${id}-entry.tsx"></script></body></html>`);
    await page.goto(`/${id}.html`);
    await page.getByRole('button', { name: 'versao-1 — 0' }).click();
    await expect(page.getByRole('button', { name: 'versao-1 — 1' })).toBeVisible();
    let navigations = 0;
    page.on('framenavigated', (frame) => { if (frame === page.mainFrame()) navigations++; });
    const started = Date.now();
    writeFileSync(component, source('versao-2'));
    await expect(page.getByRole('button', { name: `versao-2 — ${info.fullReload ? 0 : 1}` })).toBeVisible();
    expect(navigations).toBe(info.fullReload ? 1 : 0);
    console.log(`Atualização da interface: ${Date.now() - started} ms (${info.fullReload ? 'recarga completa' : 'Fast Refresh'}).`);
  } finally {
    for (const file of [html, component, entry]) rmSync(file, { force: true });
  }
});

test('salvar código da API reinicia o backend e atualiza o navegador', async ({ page }) => {
  const file = resolve(__dirname, '../../apps/api/src', `dev-smoke-${process.pid}-${Date.now()}.ts`);
  await page.goto('/dev/styleguide');
  await expect(page.getByRole('heading', { name: 'Styleguide Orvya' })).toBeVisible();
  try {
    const navigation = page.waitForEvent('framenavigated', { predicate: (frame) => frame === page.mainFrame(), timeout: 30000 });
    const started = Date.now();
    writeFileSync(file, 'export const developmentSmoke = true;\n');
    await navigation;
    await expect(page.getByRole('heading', { name: 'Styleguide Orvya' })).toBeVisible();
    expect((await page.request.get('/api/v1/healthz')).ok()).toBe(true);
    console.log(`Reinício da API e recarga do navegador: ${Date.now() - started} ms.`);
  } finally {
    // A remoção também reinicia a API. Aguarde essa segunda recarga antes de
    // liberar o próximo teste, evitando login durante a janela sem servidor.
    const reloaded = page.waitForEvent('framenavigated', { predicate: frame => frame === page.mainFrame(), timeout: 30000 });
    rmSync(file, { force: true });
    await reloaded;
    await expect.poll(async () => { try { return (await page.request.get('/api/v1/readyz')).ok(); } catch { return false; } }).toBe(true);
  }
});
