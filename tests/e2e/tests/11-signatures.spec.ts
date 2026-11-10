import { expect, test } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';

test.skip(
  process.env.ORVYA_DEV_E2E !== '1',
  'Execute contra a instalação de desenvolvimento com ORVYA_DEV_E2E=1.',
);

test('cria, envia, assina e verifica um documento pelo navegador', async ({ page, browser }) => {
  test.setTimeout(120_000);
  page.setDefaultTimeout(15000);
  await expect
    .poll(
      async () => {
        try {
          return (await page.request.get('/api/v1/healthz', { timeout: 2000 })).status();
        } catch {
          return 0;
        }
      },
      { timeout: 30000 },
    )
    .toBe(200);
  const mode = await (await page.request.get('/__orvya_dev')).json();
  expect(mode.database).toMatch(/^orvya_dev/);
  const file = resolve(__dirname, '../../.env.development');
  const password =
    process.env.DEMO_PASSWORD ||
    (existsSync(file) ? parseEnv(readFileSync(file, 'utf8')).DEMO_PASSWORD : undefined) ||
    'Orvya-Dev-2026!';
  await page.request.get('/api/v1/auth/csrf');
  const csrf = (await page.context().cookies()).find((c) => c.name === 'orvya_csrf')!.value;
  expect(
    (
      await page.request.post('/api/v1/auth/login', {
        headers: { 'X-CSRF-Token': csrf },
        data: { email: 'coordenador@silva.demo', password },
      })
    ).status(),
  ).toBe(200);
  // Use a real existing PDF from the demonstration dataset.
  const docs = await (await page.request.get('/api/v1/documents?limit=200')).json();
  const source = docs.items.find((d: { fileName?: string }) => d.fileName?.endsWith('.pdf'));
  expect(source).toBeTruthy();
  await page.goto(`/app/assinaturas/nova?documentId=${source.id}`);
  await page.getByRole('textbox', { name: /^Nome completo/ }).fill('Maria da Silva');
  await page.getByLabel('Foto do documento oficial (frente e verso)').uncheck();
  await page.getByRole('button', { name: 'Salvar e enviar', exact: true }).click();
  await expect(page).toHaveURL(/\/assinaturas\/[^/]+\/enviado$/);
  // O link de cada signatário só existe depois de gerado nesta tela.
  await page.getByRole('button', { name: 'Gerar link', exact: true }).click();
  const link = await page.getByLabel('Link de Maria da Silva', { exact: true }).inputValue();
  const publicOrigin = new URL(process.env.E2E_BASE_URL!).origin;
  const context = await browser.newContext({ baseURL: publicOrigin, permissions: [] });
  try {
    const publicPage = await context.newPage();
    const errors: string[] = [];
    publicPage.on('pageerror', (err) => errors.push(err.message));
    const [publicPreview] = await Promise.all([
      publicPage.waitForResponse((r) => /\/api\/v1\/public\/signatures\/[^/]+\/document$/.test(new URL(r.url()).pathname), { timeout: 30000 }),
      publicPage.goto(new URL(new URL(link).pathname, publicOrigin).href),
    ]);
    expect(publicPreview.status()).toBe(200);
    await expect(publicPage.getByText('Página 1', { exact: true })).toBeVisible();
    await publicPage.getByRole('button', { name: 'Li o documento, continuar', exact: true }).click();
    await publicPage.getByRole('textbox', { name: /^Seu CPF/ }).fill('52998224725');
    await publicPage.getByLabel(/^Data de nascimento/).fill('15/01/1990');
    await publicPage.getByRole('button', { name: 'Continuar', exact: true }).click();
    // A assinatura digitada usa o nome do signatário automaticamente.
    await publicPage.getByRole('button', { name: 'Digitar', exact: true }).click();
    await publicPage.getByRole('checkbox').check();
    await publicPage.getByRole('button', { name: 'Assinar documento', exact: true }).click();
    await expect(
      publicPage.getByRole('heading', { name: 'Sua assinatura foi registrada', exact: true }),
    ).toBeVisible();
    await expect(publicPage.getByRole('button', { name: 'Baixar PDF assinado', exact: true })).toBeVisible({
      timeout: 60000,
    });
    await publicPage.getByRole('link', { name: 'Verificar documento', exact: true }).click();
    await publicPage.getByRole('button', { name: 'Verificar documento', exact: true }).click();
    await expect(
      publicPage.getByText('A integridade da via assinada e da trilha de evidências confere.', {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      publicPage.getByText('Documento selado com certificado de teste.', { exact: true }),
    ).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test('abre o certificado da plataforma e o módulo em tela pequena', async ({ page }) => {
  page.setDefaultTimeout(15000);
  const local = resolve(__dirname, '../../.env.development');
  const password =
    process.env.DEMO_PASSWORD ||
    (existsSync(local) ? parseEnv(readFileSync(local, 'utf8')).DEMO_PASSWORD : undefined) ||
    'Orvya-Dev-2026!';
  await page.request.get('/api/v1/auth/csrf');
  const csrf = (await page.context().cookies()).find((c) => c.name === 'orvya_csrf')!.value;
  expect(
    (
      await page.request.post('/api/v1/auth/login', {
        headers: { 'X-CSRF-Token': csrf },
        data: { email: 'superadmin@orvya.demo', password },
      })
    ).status(),
  ).toBe(200);
  await page.goto('/superadmin/integrations/assinatura-digital');
  await expect(page.getByRole('heading', { name: 'Selo da plataforma', exact: true })).toBeVisible();
  await expect(page.getByText('Serviço conectado e certificado disponível.', { exact: true })).toBeVisible();
  await expect(page.getByText('Certificado de teste', { exact: true })).toBeVisible();
  const status = await page.request.get('/api/v1/platform/signature-certificate');
  expect((await status.json()).certificateReady).toBe(true);
  await page.request.post('/api/v1/auth/logout', { headers: { 'X-CSRF-Token': csrf } });
  expect(
    (
      await page.request.post('/api/v1/auth/login', {
        headers: { 'X-CSRF-Token': csrf },
        data: { email: 'coordenador@silva.demo', password },
      })
    ).status(),
  ).toBe(200);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/app/assinaturas');
  await expect(page.getByRole('heading', { name: 'Assinatura digital', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Enviar documento', exact: true }).first().click();
  await expect(page.getByRole('textbox', { name: /^Nome completo/ })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
