import { expect, test } from '@playwright/test';
import { login } from './ui-helpers';

test.skip(process.env.ORVYA_DEV_E2E !== '1', 'Validação contra dados fictícios de desenvolvimento.');

test('navegação e avatar seguem os atalhos vigentes do menu e do cabeçalho', async ({ page }) => {
  await login(page);
  const me = await (await page.request.get('/api/v1/auth/me')).json();
  await page.goto('/app/workspace');
  const header = page.getByRole('banner');
  const nav = page.getByRole('navigation', { name: 'Menu principal' });
  await expect(nav.getByRole('link', { name: 'Área de trabalho', exact: true })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Área de trabalho', exact: true }).locator('[data-slot="icon"]')).toHaveAttribute('data-icon', 'desktop_windows');
  await expect(nav.getByRole('link', { name: 'Criação de peças', exact: true })).toHaveCount(0);
  await expect(nav.getByRole('link', { name: 'Painel Super Admin', exact: true })).toHaveCount(0);
  await expect(nav.getByRole('link', { name: /^(Workflows|Alertas|Administração|Suporte|Business)/i })).toHaveCount(0);
  // Configurações ficam no menu lateral; Business Intelligence fica na Agenda.
  for (const name of ['Business intelligence', 'Administração', 'Configurações']) await expect(header.getByRole('button', { name, exact: true })).toHaveCount(0);
  await expect(header.getByRole('button', { name: 'Conheça as IAs do Orvya', exact: true })).toHaveCount(0);
  await expect(header.getByRole('button', { name: 'Comentários', exact: true })).toHaveCount(0);
  expect(await nav.getByRole('link').evaluateAll((links) => links.slice(-2).map((link) => link.querySelector('span:not([data-slot="icon"])')?.textContent?.trim()))).toEqual(['Relatórios', 'Configurações']);
  const avatar = header.getByRole('button', { name: me.user.nickname || me.user.name, exact: true }).locator(':scope > span').first();
  const round = await avatar.evaluate((element) => { const rect = element.getBoundingClientRect(); return rect.width === rect.height && parseFloat(getComputedStyle(element).borderRadius) >= rect.width / 2; });
  expect(round).toBe(true);
});

test('pesquisa do cabeçalho atualiza sugestões, pesquisa ficha curta e abre resultados', async ({ page }) => {
  const csrf = await login(page);
  const list = await page.request.post('/api/v1/matters/search', { headers: { 'X-CSRF-Token': csrf }, data: { q: '0001' } });
  const matter = (await list.json()).items.find((item: { recordNumber: string }) => item.recordNumber === '0001');
  expect(matter).toBeTruthy();
  await page.goto('/app/workspace');
  const input = page.getByRole('banner').getByRole('combobox', { name: 'Pesquisar', exact: true });
  await input.fill('1');
  const suggestions = page.getByRole('listbox', { name: 'Sugestões de pesquisa' });
  const option = suggestions.getByRole('option').filter({ hasText: matter.title }).first();
  await expect(option).toContainText('Ficha 0001');
  await input.press('Escape');
  await expect(suggestions).toHaveCount(0);
  await expect(input).toBeFocused();
  await input.fill('Ficha 0001');
  await expect(option).toBeVisible();
  await option.click();
  await expect(page).toHaveURL(new RegExp(`/app/matters/${matter.id}$`));
  await page.goto('/app/workspace');
  await input.fill('1');
  await input.press('Enter');
  await expect(page).toHaveURL(/\/app\/search\?q=1$/);
  await expect(page.locator(`main a[href="/app/matters/${matter.id}"]`)).toBeVisible();

  let oldStarted = false;
  let oldFinished = false;
  await page.route('**/api/v1/search?**', async (route) => {
    const q = new URL(route.request().url()).searchParams.get('q');
    if (q === 'busca-antiga') { oldStarted = true; await new Promise((resolve) => setTimeout(resolve, 1000)); oldFinished = true; }
    await route.fulfill({ json: [{ id: q, title: q === 'busca-antiga' ? 'Resultado antigo' : 'Resultado atualizado', type: 'contact', typeLabel: 'Contato', subtitle: null, link: '/app/contacts/result/data' }] });
  });
  await input.fill('busca-antiga');
  await expect.poll(() => oldStarted).toBe(true);
  await input.fill('busca-nova');
  await expect(suggestions.getByRole('option').filter({ hasText: 'Resultado atualizado' })).toBeVisible();
  await expect.poll(() => oldFinished).toBe(true);
  await expect(suggestions).not.toContainText('Resultado antigo');
});

test('atividade permite agendar por ícone, trocar responsável sem busca e comentar com menções estilizadas', async ({ page }, info) => {
  await login(page);
  const result = await (await page.request.get('/api/v1/activities?types=TASK&mine=true&limit=1')).json();
  const activity = result.items[0];
  const members: { userId: string; name: string; email: string; status: string }[] = await (await page.request.get('/api/v1/lookups/members')).json();
  const person = members.find((member) => member.status === 'ACTIVE' && member.userId !== activity.responsibleId)!;
  expect(person).toBeTruthy();
  let assigned = '';
  await page.route(`**/api/v1/activities/${activity.id}/quick`, (route) => {
    assigned = route.request().postDataJSON().responsibleId;
    return route.fulfill({ json: {} });
  });
  const comments: Record<string, unknown>[] = [];
  let sent: { text: string; mentions: string[] } | undefined;
  await page.route(`**/api/v1/activities/${activity.id}/comments`, (route) => {
    if (route.request().method() === 'POST') {
      sent = route.request().postDataJSON();
      const record = { ...sent, id: `comment-preview-${comments.length}`, activityId: activity.id, authorName: 'Pessoa de teste', authorId: null, kind: 'MANUAL', createdAt: new Date().toISOString() };
      comments.push(record);
      return route.fulfill({ json: record });
    }
    return route.fulfill({ json: comments });
  });
  await page.goto(`/app/workspace?activity=${activity.id}`);
  const dialog = page.getByRole('dialog').filter({ has: page.getByRole('tablist', { name: 'Seções da atividade' }) });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Agendar', exact: true })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: /^Reagendar: .+/ })).toBeVisible();
  await dialog.getByRole('button', { name: /^Responsável:/ }).click();
  const menu = page.getByRole('menu');
  await expect(menu.getByRole('combobox')).toHaveCount(0);
  await expect(menu.getByRole('textbox')).toHaveCount(0);
  await menu.getByRole('menuitem').filter({ hasText: person.name }).click();
  await expect.poll(() => assigned).toBe(person.userId);
  await dialog.getByRole('tab', { name: /^Comentários/ }).click();
  await expect(dialog.getByText('Mencionar pessoas', { exact: true })).toHaveCount(0);
  const input = dialog.getByRole('textbox', { name: 'Comentário', exact: true });
  // Barra de uma linha, com o placeholder curto e uma única ação de envio em texto.
  const bar = dialog.locator('[data-slot="mention-input-control"]');
  const send = dialog.getByRole('tabpanel').getByRole('button', { name: 'Adicionar comentário', exact: true });
  await expect(input).toHaveAttribute('aria-placeholder', 'Digite @ para mencionar');
  await expect(dialog.getByText('Digite @ para mencionar uma pessoa.', { exact: true })).toHaveCount(0);
  expect((await bar.boundingBox())?.height).toBe(36);
  await expect(send).toHaveAttribute('data-variant', 'link');
  await expect(send).toBeDisabled();
  await input.fill(`Olá @${person.name.split(' ')[0]}`);
  const suggestions = page.getByRole('listbox', { name: 'Pessoas para mencionar' });
  await expect(suggestions.getByRole('option').filter({ hasText: person.name })).toBeVisible();
  await suggestions.getByRole('option').filter({ hasText: person.name }).click();
  const token = input.locator('[data-person-mention]');
  await expect(token).toHaveText(`@${person.name}`);
  await expect(token).toHaveCSS('font-weight', '400');
  // Raio dos controles do Astrea (8 px).
  await expect(token).toHaveCSS('border-radius', '8px');
  expect(await token.evaluate((element) => getComputedStyle(element).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)');
  await input.press('Backspace');
  await input.press('Backspace');
  await expect(token).toHaveCount(0);
  await input.fill('@');
  await expect(suggestions).toBeVisible();
  await input.press('Escape');
  await expect(suggestions).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await input.fill(`Pode revisar, @${person.name.split(' ')[0]}`);
  await suggestions.getByRole('option').filter({ hasText: person.name }).click();
  await expect(send).toBeEnabled();
  await send.click();
  await expect.poll(() => sent?.mentions).toEqual([person.userId]);
  expect(sent?.text).toContain(`@${person.name}`);
  await expect(input).toHaveText('');
  await expect(input).toBeFocused();
  const posted = dialog.getByText(`@${person.name}`, { exact: true });
  await expect(posted).toHaveCSS('font-weight', '400');
  await expect(posted).toHaveCSS('border-radius', '8px');
  // Enter envia; Shift+Enter só quebra a linha (um envio antes do Enter mudaria o texto e a contagem).
  await input.fill('Primeira linha');
  await input.press('Shift+Enter');
  await input.pressSequentially('segunda linha');
  await input.press('Enter');
  await expect.poll(() => sent?.text).toBe('Primeira linha\nsegunda linha');
  expect(comments).toHaveLength(2);
  await expect(input).toHaveText('');
  await page.screenshot({ path: info.outputPath('comment-mention.png') });
});
