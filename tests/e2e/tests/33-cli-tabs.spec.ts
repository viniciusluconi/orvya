import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

test('abas têm conexões independentes, persistem e encerram somente o terminal escolhido', async ({ browser, baseURL }, testInfo) => {
  const ctx = await browser.newContext({ baseURL });
  const fixture = JSON.parse(readFileSync(join(__dirname, '../../apps/web/src/test/fixtures/superadmin.json'), 'utf8'));
  await ctx.addCookies([{ name: 'orvya_csrf', value: 'cli-tabs-test', url: baseURL! }]);
  let tabs = [{ id: 'default', name: 'Terminal 1', closing: false }];
  let next = 1;
  const tickets: string[] = [];
  const inputs: { tabId: string; data: string }[] = [];
  const resizes: { tabId: string; cols: number; rows: number }[] = [];
  const deleted: string[] = [];
  const previewTabs: string[] = [];
  const outputs = new Map<string, (value: string) => void>();
  const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==', 'base64');
  await ctx.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    const method = route.request().method();
    if (path.endsWith('/cli/tabs')) {
      if (method === 'POST') {
        const tab = { id: `tab-${next++}`, name: `Terminal ${tabs.length + 1}`, closing: false };
        tabs.push(tab);
        return route.fulfill({ status: 201, json: tab });
      }
      return route.fulfill({ json: { tabs, maxTabs: 3 } });
    }
    if (path.includes('/cli/tabs/')) {
      const id = path.split('/').at(-1)!;
      if (method === 'DELETE') { deleted.push(id); tabs = tabs.filter((tab) => tab.id !== id); }
      else tabs = tabs.map((tab) => tab.id === id ? { ...tab, name: route.request().postDataJSON().name } : tab);
      return route.fulfill({ json: { ok: true } });
    }
    if (path.endsWith('/cli/ticket')) {
      const { tabId } = route.request().postDataJSON();
      tickets.push(tabId);
      return route.fulfill({ json: { ticket: 'test', socketPath: `/api/v1/superadmin/ops/cli/socket?tab=${tabId}` } });
    }
    if (path.endsWith('/cli/images/preview')) {
      previewTabs.push(url.searchParams.get('tabId')!);
      return route.fulfill({ contentType: 'image/png', body: image });
    }
    return route.fulfill({ json: path === '/api/v1/auth/me' ? fixture.me : path === '/api/v1/notices' ? [] : {} });
  });
  const page = await ctx.newPage();
  await page.routeWebSocket('**/cli/socket?*', (socket) => {
    const tabId = new URL(socket.url()).searchParams.get('tab')!;
    const output = (value: string) => socket.send(JSON.stringify({ type: 'output', data: Buffer.from(value).toString('base64') }));
    outputs.set(tabId, output);
    socket.onMessage((data) => {
      const message = JSON.parse(data.toString());
      if (message.type === 'input') { inputs.push({ tabId, data: message.data }); output(message.data); }
      if (message.type === 'resize') resizes.push({ tabId, cols: message.cols, rows: message.rows });
    });
    socket.send(JSON.stringify({ type: 'ready', username: 'root' }));
    output(`root@vps:${tabId}# `);
  });
  try {
    await page.goto('/superadmin/ops/cli');
    await expect(page.getByRole('status').filter({ hasText: 'Conectado como root' })).toBeVisible();
    const input = page.getByRole('textbox', { name: 'Entrada do terminal SSH' });
    await input.pressSequentially('first-shell');
    await page.getByRole('button', { name: 'Adicionar aba' }).click();
    await expect(page.getByRole('tab', { name: 'Terminal 2', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('status').filter({ hasText: 'Conectado como root' })).toBeVisible();
    await input.pressSequentially('second-shell');
    await expect.poll(() => inputs.filter((item) => item.tabId === 'default').map((item) => item.data).join('')).toContain('first-shell');
    expect(inputs.filter((item) => item.tabId === 'default').map((item) => item.data).join('')).not.toContain('second-shell');
    await expect.poll(() => inputs.filter((item) => item.tabId === 'tab-1').map((item) => item.data).join('')).toContain('second-shell');
    expect(inputs.filter((item) => item.tabId === 'tab-1').map((item) => item.data).join('')).not.toContain('first-shell');
    const connectedTickets = tickets.length;
    outputs.get('default')!('\r\noutput-in-background\r\n');
    await page.getByRole('tab', { name: 'Terminal 1', exact: true }).click();
    await expect(page.locator('[role=tabpanel]:visible .xterm-accessibility-tree')).toContainText('output-in-background');
    expect(tickets.length).toBe(connectedTickets);
    expect([...new Set(tickets)]).toEqual(['default', 'tab-1']);
    expect(resizes.every((size) => size.cols >= 2 && size.rows >= 1)).toBe(true);
    await page.getByRole('button', { name: 'Renomear Terminal 2' }).click();
    await page.getByLabel('Nome da aba').fill('Logs');
    await page.getByRole('button', { name: 'Salvar nome' }).click();
    await page.getByRole('tab', { name: 'Logs', exact: true }).click();
    outputs.get('tab-1')!('\r\nImagem: ./image.png\r\n');
    await expect(page.getByRole('button', { name: 'Ampliar imagem: image.png', exact: true })).toBeVisible();
    expect(previewTabs).toContain('tab-1');
    await page.getByRole('button', { name: 'Tela inteira', exact: true }).click();
    await expect(page.locator('header').getByRole('tab', { name: 'Logs', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Adicionar aba' }).click();
    await expect(page.getByRole('tab')).toHaveCount(3);
    await expect(page.getByRole('button', { name: 'Adicionar aba' })).toBeDisabled();
    await page.getByRole('button', { name: 'Sair da tela inteira' }).click();
    await page.reload();
    await expect(page.getByRole('tab', { name: 'Logs', exact: true })).toBeVisible();
    await expect(page.getByRole('tab')).toHaveCount(3);
    await page.getByRole('tab', { name: 'Logs', exact: true }).click();
    await page.getByRole('button', { name: 'Desconectar', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Desconectado' })).toBeVisible();
    expect(deleted).toEqual([]);
    await page.getByRole('button', { name: 'Reconectar', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Conectado como root' })).toBeVisible();
    expect(tickets.at(-1)).toBe('tab-1');
    await page.getByRole('button', { name: 'Fechar Logs', exact: true }).click();
    await page.getByRole('button', { name: 'Cancelar', exact: true }).click();
    expect(deleted).toEqual([]);
    await page.getByRole('button', { name: 'Fechar Logs', exact: true }).click();
    await page.getByRole('button', { name: 'Fechar aba', exact: true }).click();
    await expect(page.getByRole('tab', { name: 'Logs', exact: true })).toHaveCount(0);
    expect(deleted).toEqual(['tab-1']);
    await expect(page.getByRole('tab')).toHaveCount(2);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole('button', { name: 'Adicionar aba' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath('cli-tabs-mobile.png') });
    for (const tab of [...tabs]) {
      await page.getByRole('button', { name: `Fechar ${tab.name}`, exact: true }).click();
      await page.getByRole('button', { name: 'Fechar aba', exact: true }).click();
      await expect(page.getByRole('tab', { name: tab.name, exact: true })).toHaveCount(0);
    }
    await expect(page.getByText('Nenhuma aba aberta.')).toBeVisible();
    await page.getByRole('button', { name: 'Abrir terminal' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Conectado como root' })).toBeVisible();
  } finally { await ctx.close(); }
});
