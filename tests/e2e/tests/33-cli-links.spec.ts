import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

for (const wrap of ['terminal', 'cli'] as const) {
  test(`CLI abre a URL completa em qualquer linha com quebra pelo ${wrap}`, async ({ page, context, baseURL }, testInfo) => {
    // API e SSH simulados; o link de autenticação é fictício e nunca é acessado.
    const fixture = JSON.parse(readFileSync(join(__dirname, '../../apps/web/src/test/fixtures/superadmin.json'), 'utf8'));
    await context.addCookies([{ name: 'orvya_csrf', value: 'cli-links-test', url: baseURL! }]);
    await context.route('**/api/v1/**', (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/cli/tabs')) return route.fulfill({ json: { tabs: [{ id: 'default', name: 'Terminal 1', closing: false }], maxTabs: 8 } });
      if (path.endsWith('/cli/ticket')) return route.fulfill({ json: { ticket: 'test', socketPath: '/api/v1/superadmin/ops/cli/socket' } });
      return route.fulfill({ json: path === '/api/v1/auth/me' ? fixture.me : path === '/api/v1/notices' ? [] : {} });
    });
    await page.addInitScript(() => {
      Object.assign(window, { openedCliLinks: [] });
      window.open = (url) => { (window as unknown as { openedCliLinks: string[] }).openedCliLinks.push(String(url)); return null; };
    });
    let cols = 0;
    let sendOutput: (text: string) => void = () => {};
    await page.routeWebSocket('**/api/v1/superadmin/ops/cli/socket', (socket) => {
      socket.onMessage((data) => { const message = JSON.parse(String(data)); if (message.type === 'resize') cols = message.cols; });
      sendOutput = (text) => socket.send(JSON.stringify({ type: 'output', data: Buffer.from(text).toString('base64') }));
      socket.send(JSON.stringify({ type: 'ready' }));
    });
    await page.goto('/superadmin/ops/cli');
    await expect(page.getByRole('status').filter({ hasText: 'Conectado como root' })).toBeVisible();
    await expect.poll(() => cols).toBeGreaterThan(0);

    const uri = 'https://claude.com/cai/oauth/authorize?code=true&client_id=test-client&response_type=code'
      + '&redirect_uri=https%3A%2F%2Fplatform.claude.com%2Foauth%2Fcode%2Fcallback'
      + '&scope=org%3Acreate_api_key+user%3Aprofile+user%3Ainference+user%3Asessions%3Aclaude_code'
      + '&code_challenge=' + 'abc0123456789'.repeat(12) + '&code_challenge_method=S256&state=test-state';
    let opened = 0;
    for (const viewport of [{ width: 1366, height: 800 }, { width: 390, height: 844 }]) {
      const previousCols = cols;
      await page.setViewportSize(viewport);
      if (viewport.width === 390) await expect.poll(() => cols).toBeLessThan(previousCols);
      const width = wrap === 'cli' ? cols - 1 : cols;
      const lines = uri.match(new RegExp(`.{1,${width}}`, 'g'))!;
      sendOutput('\x1b[2J\x1b[H' + (wrap === 'cli' ? lines.join('\r\n') : uri) + '\r\n\r\nHold Shift while selecting text.');
      await expect(page.locator('.xterm-accessibility-tree')).toContainText('Hold Shift');
      const screen = await page.locator('.xterm-screen').boundingBox();
      const row = await page.locator('.xterm-accessibility-tree > div').first().boundingBox();
      expect(screen).not.toBeNull();
      expect(row).not.toBeNull();
      for (let index = 0; index < lines.length; index++) {
        const x = screen!.x + screen!.width / cols * 2.5;
        const y = screen!.y + row!.height * (index + 0.5);
        await page.mouse.move(x, y);
        await expect(page.locator('.xterm')).toHaveAttribute('title', uri);
        await page.mouse.click(x, y);
        await expect.poll(() => page.evaluate(() => (window as unknown as { openedCliLinks: string[] }).openedCliLinks.length)).toBe(++opened);
        await expect.poll(() => page.evaluate(() => (window as unknown as { openedCliLinks: string[] }).openedCliLinks.at(-1))).toBe(uri);
      }
      await page.screenshot({ path: testInfo.outputPath(`cli-links-${wrap}-${viewport.width}.png`) });
    }
    // Links OSC 8 mantêm o destino explícito, mesmo se o rótulo for outra URL.
    sendOutput(`\x1b[2J\x1b[H\x1b]8;;${uri}\x07https://label.example/\x1b]8;;\x07\r\n`);
    await expect(page.locator('.xterm-accessibility-tree')).toContainText('https://label.example/');
    const screen = await page.locator('.xterm-screen').boundingBox();
    const row = await page.locator('.xterm-accessibility-tree > div').first().boundingBox();
    await page.mouse.move(screen!.x + 10, screen!.y + row!.height / 2);
    await expect(page.locator('.xterm')).toHaveAttribute('title', uri);
    await page.mouse.click(screen!.x + 10, screen!.y + row!.height / 2);
    await expect.poll(() => page.evaluate(() => (window as unknown as { openedCliLinks: string[] }).openedCliLinks.length)).toBe(++opened);
    await expect.poll(() => page.evaluate(() => (window as unknown as { openedCliLinks: string[] }).openedCliLinks.at(-1))).toBe(uri);
  });
}
