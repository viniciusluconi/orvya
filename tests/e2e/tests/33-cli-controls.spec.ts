import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

test('CLI expande sem reconectar, copia a seleção e cola imagens por atalho e botão', async ({ browser, baseURL }, testInfo) => {
  // Toda a API e o socket são simulados: roda sem credenciais nem ações na VPS.
  const ctx = await browser.newContext({ baseURL });
  const fixture = JSON.parse(readFileSync(join(__dirname, '../../apps/web/src/test/fixtures/superadmin.json'), 'utf8'));
  await ctx.addCookies([{ name: 'orvya_csrf', value: 'cli-test', url: baseURL! }]);
  await ctx.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/v1/superadmin/ops/cli/tabs') return route.fulfill({ json: { tabs: [{ id: 'default', name: 'Terminal 1', closing: false }], maxTabs: 8 } });
    if (path === '/api/v1/superadmin/dashboard') return route.fulfill({ status: 503, json: { message: 'Dados indisponíveis neste teste de navegação.' } });
    return route.fulfill({ json: path === '/api/v1/auth/me' ? fixture.me : path === '/api/v1/notices' ? [] : {} });
  });
  const page = await ctx.newPage();
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
  const messages: { type: string; data?: string; cols?: number; rows?: number }[] = [];
  let tickets = 0;
  let uploads = 0;
  let sendOutput: (text: string) => void = () => {};
  const image = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==';
  try {
    await page.route('**/api/v1/superadmin/ops/cli/ticket', (route) => {
      tickets++;
      return route.fulfill({ json: { ticket: 'test', socketPath: '/api/v1/superadmin/ops/cli/socket' } });
    });
    await page.routeWebSocket('**/api/v1/superadmin/ops/cli/socket', (socket) => {
      socket.onMessage((message) => messages.push(JSON.parse(message.toString())));
      sendOutput = (text) => socket.send(JSON.stringify({ type: 'output', data: Buffer.from(text).toString('base64') }));
      socket.send(JSON.stringify({ type: 'ready', username: 'root' }));
      socket.send(JSON.stringify({ type: 'output', data: Buffer.from('Texto para copiar\r\nroot@vps:~# ').toString('base64') }));
    });
    await page.route('**/api/v1/superadmin/ops/cli/images', async (route) => {
      uploads++;
      expect(route.request().headers()['content-type']).toContain('multipart/form-data');
      expect(route.request().postDataBuffer()?.includes(Buffer.from('89504e470d0a1a0a', 'hex'))).toBe(true);
      await route.fulfill({ json: { path: '/tmp/orvya-cli-image-test/image.png' } });
    });
    await page.route('**/api/v1/superadmin/ops/cli/images/preview?**', (route) => route.fulfill({ contentType: 'image/png', body: Buffer.from(image, 'base64') }));
    await page.route('https://images.example/**', (route) => route.fulfill({ contentType: 'image/png', body: Buffer.from(image, 'base64') }));
    await page.goto('/superadmin/ops/cli');
    await expect(page.getByRole('status').filter({ hasText: 'Conectado como root' })).toBeVisible();
    await expect(page.locator('section[aria-label="Terminal SSH da VPS"]')).toHaveCSS('background-color', 'oklch(1 0 0)');
    await expect(page.locator('.xterm-rows')).toHaveCSS('font-size', '11px');
    const input = page.getByRole('textbox', { name: 'Entrada do terminal SSH' });
    await expect(page.locator('.xterm-accessibility-tree')).toContainText('Texto para copiar');
    await expect.poll(() => messages.filter((value) => value.type === 'resize').length).toBeGreaterThan(0);
    const initialRows = messages.filter((value) => value.type === 'resize').at(-1)!.rows!;
    const initialTickets = tickets;
    await page.getByRole('button', { name: 'Modo compacto', exact: true }).click();
    await expect.poll(() => messages.filter((value) => value.type === 'resize').at(-1)?.rows).toBeLessThan(initialRows);
    await page.getByRole('button', { name: 'Modo amplo', exact: true }).click();
    await page.getByRole('button', { name: 'Tela inteira', exact: true }).click();
    const fullscreen = page.locator('header[data-cli-fullscreen="true"]');
    await expect(fullscreen).toBeVisible();
    await expect(fullscreen.getByRole('toolbar', { name: 'Opções do terminal CLI' })).toHaveCount(1);
    await expect(fullscreen.getByRole('tablist', { name: 'Abas do terminal' })).toBeVisible();
    await expect(page.locator('[data-slot="sidebar"]')).toHaveAttribute('data-collapsible', 'icon');
    const headerBounds = (await fullscreen.boundingBox())!;
    const contentBounds = (await page.locator('#conteudo').boundingBox())!;
    expect(contentBounds.y).toBe(headerBounds.y + headerBounds.height);
    expect(contentBounds.y + contentBounds.height).toBe(page.viewportSize()!.height);
    await expect(input).toBeFocused();
    await expect.poll(() => messages.filter((value) => value.type === 'resize').at(-1)?.rows).toBeGreaterThan(initialRows);
    expect(tickets).toBe(initialTickets);

    const screen = await page.locator('.xterm-screen').boundingBox();
    expect(screen).not.toBeNull();
    await page.mouse.move(screen!.x + 1, screen!.y + 8);
    await page.mouse.down();
    await page.mouse.move(screen!.x + 145, screen!.y + 8, { steps: 10 });
    await page.mouse.up();
    await expect(page.getByRole('button', { name: 'Copiar seleção' })).toBeEnabled();
    await page.getByRole('button', { name: 'Copiar seleção' }).click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('Texto para copiar');
    await page.evaluate(() => navigator.clipboard.writeText(''));
    await input.focus();
    await page.keyboard.press('Control+c');
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('Texto para copiar');
    expect(messages.some((value) => value.type === 'input' && value.data?.includes('\u0003'))).toBe(false);
    await input.press('ArrowRight'); // uma tecla de entrada limpa a seleção do xterm
    await input.press('Control+c');
    await expect.poll(() => messages.some((value) => value.type === 'input' && value.data?.includes('\u0003'))).toBe(true);
    await page.evaluate(() => navigator.clipboard.writeText('texto colado pelo atalho'));
    await input.press('Control+v');
    await expect.poll(() => messages.filter((value) => value.type === 'input').map((value) => value.data).join('')).toContain('texto colado pelo atalho');
    expect(messages.some((value) => value.type === 'input' && value.data?.includes('\u0016'))).toBe(false);

    const putImage = () => page.evaluate(async (data) => {
      const bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': new Blob([bytes], { type: 'image/png' }) })]);
    }, image);
    await putImage();
    await input.focus();
    await page.keyboard.press('Control+v');
    await expect.poll(() => uploads).toBe(1);
    await expect(page.getByRole('button', { name: 'Ampliar imagem: Imagem colada', exact: true })).toBeVisible();
    await expect.poll(() => messages.filter((value) => value.type === 'input').map((value) => value.data).join('')).toContain("'/tmp/orvya-cli-image-test/image.png' ");
    await putImage();
    await page.getByRole('button', { name: 'Colar da área de transferência' }).click();
    await expect.poll(() => uploads).toBe(2);
    await expect(page.getByRole('button', { name: 'Colar da área de transferência' })).toBeEnabled();
    await page.evaluate(() => navigator.clipboard.writeText('texto colado pelo botão'));
    await page.getByRole('button', { name: 'Colar da área de transferência' }).click();
    await expect.poll(() => messages.filter((value) => value.type === 'input').map((value) => value.data).join('')).toContain('texto colado pelo botão');
    expect(uploads).toBe(2);

    sendOutput('\r\nImagem gerada: /root/.codex/generated/arte.png\r\nhttps://images.example/referencia.png?token=abc\r\n![Resultado](https://images.example/render?id=1)\r\n');
    const thumbnail = page.getByRole('button', { name: 'Ampliar imagem: arte.png', exact: true });
    await expect(thumbnail).toBeVisible();
    await expect(page.getByRole('button', { name: 'Ampliar imagem: referencia.png', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Ampliar imagem: render', exact: true })).toBeVisible();
    expect((await thumbnail.boundingBox())!.width).toBeLessThan(160);
    await thumbnail.click();
    const imageDialog = page.getByRole('dialog', { name: 'arte.png', exact: true });
    await expect(imageDialog).toBeVisible();
    await expect(imageDialog.getByRole('img')).toBeVisible();
    await imageDialog.getByRole('button', { name: 'Copiar imagem', exact: true }).click();
    await expect.poll(() => page.evaluate(async () => (await navigator.clipboard.read()).some((item) => item.types.includes('image/png')))).toBe(true);
    await page.evaluate(() => navigator.clipboard.writeText(''));
    await imageDialog.getByLabel('Prévia da imagem; Ctrl+C para copiar').press('Control+c');
    await expect.poll(() => page.evaluate(async () => (await navigator.clipboard.read()).some((item) => item.types.includes('image/png')))).toBe(true);
    await page.keyboard.press('Escape');
    await expect(imageDialog).toHaveCount(0);
    await expect(fullscreen).toBeVisible();
    await expect(thumbnail).toBeFocused();
    await thumbnail.click();
    await imageDialog.getByRole('button', { name: 'Fechar imagem' }).click();
    await expect(imageDialog).toHaveCount(0);

    // Saída gráfica inline, além de caminhos e Markdown.
    sendOutput(`\r\n\x1b]1337;File=size=70;inline=1;width=2;height=2:${image}\x07\r\n`);
    await expect(page.locator('.xterm-image-layer')).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('terminal-desktop.png') });

    // Com o terminal em foco, Escape pertence à aplicação em execução (editor, pager) e a tela inteira continua.
    await input.press('Escape');
    await expect.poll(() => messages.some((value) => value.type === 'input' && value.data?.includes('\u001b'))).toBe(true);
    await expect(fullscreen).toBeVisible();
    // Fora do terminal, Escape sai da tela inteira.
    await page.getByRole('button', { name: 'Sair da tela inteira' }).focus();
    await page.keyboard.press('Escape');
    await expect(fullscreen).toHaveCount(0);
    await page.getByRole('button', { name: 'Tela inteira', exact: true }).click();
    await page.getByRole('button', { name: 'Sair da tela inteira' }).click();
    await expect(fullscreen).toHaveCount(0);
    expect(await page.evaluate(() => document.body.style.overflow)).not.toBe('hidden');
    expect(tickets).toBe(initialTickets);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('button', { name: 'Tela inteira', exact: true }).click();
    await expect(fullscreen).toBeVisible();
    const mobileBounds = (await page.locator('#conteudo').boundingBox())!;
    expect(mobileBounds.y + mobileBounds.height).toBe(844);
    await expect(page.getByRole('button', { name: 'Sair da tela inteira' })).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await page.screenshot({ path: testInfo.outputPath('terminal-mobile.png') });
    for (const width of [1366, 768, 390]) {
      await page.setViewportSize({ width, height: 844 });
      for (const dark of [true, false]) {
        await page.getByRole('button', { name: dark ? 'Ativar modo escuro' : 'Ativar modo claro' }).click();
        await expect(page.locator('section[aria-label="Terminal SSH da VPS"]')).toHaveCSS('background-color', dark ? 'oklch(0.16 0 0)' : 'oklch(1 0 0)');
        await expect(page.locator('.xterm-rows')).toHaveCSS('font-size', '11px');
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      }
    }
    expect(tickets).toBe(initialTickets);
    await page.reload();
    await expect(fullscreen).toBeVisible();
    await expect(fullscreen.getByRole('toolbar')).toHaveCount(1);
    await page.setViewportSize({ width: 1366, height: 844 });
    await page.getByRole('link', { name: 'Visão geral', exact: true }).click();
    await expect(fullscreen).toHaveCount(0);
    await page.getByRole('link', { name: 'Abrir terminal CLI', exact: true }).click();
    await expect(fullscreen).toBeVisible();
    await page.getByRole('button', { name: 'Sair da tela inteira' }).click();
    await page.reload();
    await expect(page.getByRole('button', { name: 'Tela inteira', exact: true })).toBeVisible();
  } finally {
    await ctx.close();
  }
});
