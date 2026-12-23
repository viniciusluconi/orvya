import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import { startCli } from './server.mjs';

/** Super Admin › CLI (docs/modulos/cli.md), com o serviço e o agente de verdade: só o su e a API do app são de mentira. */
const PASSWORD = 'açúcar com senha';
const DESKTOP = { viewport: { width: 1440, height: 900 } };
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
let cli: Awaited<ReturnType<typeof startCli>>;
const problems: string[] = [];
test.beforeAll(async () => {
  cli = await startCli();
});
test.afterAll(() => cli?.stop());
test.beforeEach(() => void problems.splice(0));
// Nada pode falhar na página nem esbarrar na política de conteúdo dela.
test.afterEach(() => expect(problems).toEqual([]));

const shot = (page: Page, name: string) =>
  process.env.CLI_SHOTS ? page.screenshot({ path: `${process.env.CLI_SHOTS}/${name}.png` }) : undefined;
async function open(browser: Browser, options: object = DESKTOP): Promise<Page> {
  const context = await browser.newContext({ ...options, baseURL: cli.origin, locale: 'pt-BR' });
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: cli.origin });
  const page = await context.newPage();
  page.on('pageerror', (e) => problems.push(e.stack ?? e.message));
  page.on('console', (m) => /Content Security Policy/.test(m.text()) && problems.push(m.text()));
  // Sem a placa de vídeo, o texto do terminal fica na página, onde o teste o lê.
  await page.addInitScript(() =>
    localStorage.getItem('orvya.cli') ?? localStorage.setItem('orvya.cli', JSON.stringify({ gpu: false })),
  );
  await page.goto('/superadmin/cli');
  return page;
}
const password = (page: Page): Locator => page.getByLabel(/^Senha do root/);
const screen = (page: Page): Locator => page.locator('.ods-cli .xterm-rows').first();
async function enter(page: Page): Promise<void> {
  await password(page).fill(PASSWORD);
  await page.keyboard.press('Enter');
  await expect(screen(page)).toContainText('#');
}
/** Abre o painel lateral na aba pedida. */
async function side(page: Page, name: string): Promise<void> {
  const panel = page.getByRole('complementary', { name: 'Painel lateral' });
  if (!(await panel.count())) await page.getByRole('button', { name: 'Painel lateral' }).click();
  await panel.getByRole('tab', { name }).click();
}
async function run(page: Page, line: string): Promise<void> {
  await page.keyboard.type(line);
  await page.keyboard.press('Enter');
}

test('pede só a senha do root e abre o terminal em tela cheia, na pasta /', async ({ browser }) => {
  const page = await open(browser);
  await expect(page.getByRole('dialog', { name: 'Entrar na CLI' }).getByRole('textbox')).toHaveCount(1);
  await shot(page, '01-senha');
  await password(page).fill('senha errada');
  await page.keyboard.press('Enter');
  await expect(page.getByText(/A senha do root não confere\. Restam 4 tentativas/)).toBeVisible();
  await enter(page);
  expect(await page.evaluate(() => !!document.fullscreenElement)).toBe(true);
  await run(page, 'echo "pasta $PWD, $((40 + 2))"');
  await expect(screen(page)).toContainText(/pasta.\/,.42/);
  await shot(page, '02-terminal');
});

test('recarregar pede a senha de novo e devolve o que ficou aberto', async ({ browser }) => {
  const page = await open(browser);
  await enter(page);
  await run(page, 'echo guar"dado"');
  await expect(screen(page)).toContainText('guardado');
  await page.reload();
  await expect(page.locator('.ods-cli')).toHaveCount(0);
  await enter(page);
  await expect(screen(page)).toContainText('guardado');
});

test('abas, painéis, arquivos, comandos, histórico, ações, preferências e atalhos', async ({ browser }) => {
  const page = await open(browser);
  await enter(page);
  const box = page.locator('.ods-cli');
  // O Ctrl+K é do terminal: a barra de comandos do Console Admin não abre por baixo.
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('dialog', { name: 'Barra de comandos' })).toHaveCount(0);
  await page.keyboard.press('Control+Shift+P');
  const palette = page.getByRole('dialog', { name: 'Todas as ações' });
  await palette.getByRole('combobox').fill('dividir');
  await shot(page, '03-acoes');
  await page.keyboard.press('Enter');
  await expect(palette).toHaveCount(0);
  await expect(box.locator('.xterm-rows')).toHaveCount(2);
  for (const [name, seen] of [
    ['Arquivos', 'Filtrar os arquivos'],
    ['Comandos', 'Pesquisar nos comandos'],
    ['Histórico', 'Pesquisar no histórico'],
  ]) {
    await side(page, name);
    await expect(page.getByLabel(seen)).toBeVisible();
    await page.waitForTimeout(400);
    await shot(page, `04-${name}`);
  }
  await page.keyboard.press('Control+Shift+P');
  await palette.getByRole('combobox').fill('preferências');
  await page.keyboard.press('Enter');
  const drawer = page.getByRole('dialog', { name: 'Preferências da CLI' });
  await expect(drawer).toBeVisible();
  await page.waitForTimeout(400);
  await shot(page, '05-preferencias');
  await drawer.getByRole('combobox', { name: 'Tema' }).click();
  await page.getByRole('option', { name: 'Orvya claro' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-ods-workspace', 'light');
  await shot(page, '06-claro');
  await drawer.getByRole('button', { name: 'Concluir' }).click();
  await expect(drawer).toHaveCount(0);
  await page.keyboard.press('Control+Shift+P');
  await palette.getByRole('combobox').fill('atalhos');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Atalhos do teclado' })).toBeVisible();
  await page.waitForTimeout(400);
  await shot(page, '07-atalhos');
});

test('envia, renomeia, baixa e exclui um arquivo', async ({ browser }) => {
  const page = await open(browser);
  await enter(page);
  await run(page, 'mkdir -p /tmp/cli-e2e && cd /tmp/cli-e2e && rm -rf -- *');
  await side(page, 'Arquivos');
  await expect(page.getByRole('textbox', { name: 'Pasta', exact: true })).toHaveValue('/tmp/cli-e2e');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Enviar', exact: true }).click();
  await (await chooser).setFiles({ name: 'nota.txt', mimeType: 'text/plain', buffer: Buffer.from('olá') });
  await expect(page.getByRole('checkbox', { name: 'Selecionar nota.txt' })).toBeVisible();
  await page.getByRole('button', { name: 'Ações para nota.txt' }).click();
  await page.getByRole('menuitem', { name: 'Renomear' }).click();
  await page.getByRole('dialog').getByLabel('Nome').fill('outra.txt');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('checkbox', { name: 'Selecionar outra.txt' })).toBeVisible();
  await page.getByRole('button', { name: 'Ações para outra.txt' }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'Baixar', exact: true }).click();
  expect((await download).suggestedFilename()).toBe('outra.txt');
  await page.getByRole('button', { name: 'Ações para outra.txt' }).click();
  await page.getByRole('menuitem', { name: 'Excluir' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Excluir' }).click();
  await expect(page.getByRole('checkbox', { name: 'Selecionar outra.txt' })).toHaveCount(0);
});

test('cola a imagem copiada como arquivo no servidor e deixa o programa copiar', async ({ browser }) => {
  const page = await open(browser);
  await enter(page);
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.items.add(new File(['imagem'], 'image.png', { type: 'image/png' }));
    document
      .querySelector('.ods-cli-terminal textarea')!
      .dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect(screen(page)).toContainText(/orvya-cli\/colado-[0-9a-f]{8}-image\.png/);
  await page.keyboard.press('Control+c');
  await run(page, "printf '\\033]52;c;%s\\007' $(printf copiado | base64)");
  await expect(page.getByText('Copiado pelo programa.')).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('copiado');
});

test('a página recarrega ao entrar vindo de outra tela e ao sair', async ({ browser }) => {
  const page = await open(browser);
  await page.goto('/superadmin/profile');
  await page.evaluate(() => Object.assign(window, { antes: true }));
  await page.getByRole('link', { name: 'CLI', exact: true }).click();
  await expect(password(page)).toBeVisible();
  expect(await page.evaluate(() => 'antes' in window)).toBe(false);
  await page.evaluate(() => Object.assign(window, { antes: true }));
  await page.getByRole('button', { name: 'Cancelar' }).click();
  await shot(page, '08-pagina');
  await page.getByRole('link', { name: 'Configurações', exact: true }).click();
  await expect.poll(() => page.evaluate(() => 'antes' in window).catch(() => true)).toBe(false);
  expect(new URL(page.url()).pathname).toBe('/superadmin/settings');
  // As outras telas pedem à API o que este teste não tem: aqui só conta a carga.
  problems.splice(0);
});

test('no celular, a CLI cabe na tela, com a barra de teclas', async ({ browser }) => {
  const page = await open(browser, PHONE);
  await enter(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await expect(page.locator('.ods-cli').getByRole('button', { name: 'Ctrl', exact: true })).toBeVisible();
  await shot(page, '09-celular');
});
