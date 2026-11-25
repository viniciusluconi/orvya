import { expect, test } from '@playwright/test';
import { auditA11y } from './a11y';
import { themeColor } from './helpers';
import { login } from './ui-helpers';

// Regressões da auditoria docs/historico/audits/04-design-system-ui-ux.md medidas no navegador (estilos computados e axe).
test.skip(process.env.ORVYA_DEV_E2E !== '1', 'Auditoria explícita contra dados fictícios.');

test('tokens de layout exportados seguem a escala vigente (D-24) e a largura da Sidebar', async ({ page }) => {
  await page.goto('/dev/styleguide');
  const value = (name: string) => page.evaluate((token) => getComputedStyle(document.documentElement).getPropertyValue(token).trim(), name);
  expect(await value('--control-h-md')).toBe('38px');
  expect(await value('--control-h-lg')).toBe('40px');
  expect(await value('--size-sidebar-w')).toBe('255px');
  expect(await value('--size-search-box-w')).toBe('300px');
  const box = page.locator('[data-slot="search-box"]').first();
  await expect(box).toHaveCSS('width', '300px');
  await box.hover();
  await expect(box).toHaveCSS('width', '300px');
});

test('só a pesquisa global do cabeçalho expande; o foco mantém a largura ao retirar o ponteiro', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await login(page);
  await page.goto('/app/contacts');
  const search = page.getByRole('banner').getByRole('search', { name: 'Pesquisa global' });
  await page.getByRole('main').hover();
  await expect(search).toHaveCSS('width', '280px');
  await search.hover();
  await expect(search).toHaveCSS('width', '480px');
  await search.getByRole('combobox', { name: 'Pesquisar' }).click();
  await page.getByRole('main').hover();
  await expect(search).toHaveCSS('width', '480px');
  await page.getByRole('main').getByRole('searchbox', { name: 'Buscar contatos' }).focus();
  await expect(search).toHaveCSS('width', '280px');
});

test('contador vermelho atinge AA e notificações seguem o tema do app, não o do sistema', async ({ page }, info) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/dev/styleguide');
  await expect(page.locator('[data-slot="counter"]').first()).toBeVisible();
  const { unexpected } = await auditA11y(page, info, 'contadores', (builder) => builder.include('[data-slot="counter"]'));
  expect(unexpected).toEqual([]);
  await page.getByRole('button', { name: 'Toast sucesso', exact: true }).click();
  await expect(page.locator('[data-sonner-toast][data-type="success"]')).toBeVisible();
  await expect(page.locator('[data-sonner-toaster]')).toHaveAttribute('data-sonner-theme', 'light');
});

test('o foco do teclado continua visível no campo inválido', async ({ page }) => {
  await page.goto('/dev/styleguide');
  await page.getByRole('textbox', { name: 'Título', exact: true }).press('Tab');
  const invalid = page.getByRole('textbox', { name: 'Com erro' });
  await expect(invalid).toBeFocused();
  await expect(invalid).toHaveAttribute('aria-invalid', 'true');
  await expect(invalid).toHaveCSS('outline-style', 'solid');
  await expect(invalid).toHaveCSS('outline-width', '1px');
  // O anel liso de 2 px do foco (como nos campos do Astrea) envolve a moldura do campo, por fora da borda.
  await expect(invalid.locator('xpath=ancestor-or-self::*[@data-field-frame][1]')).toHaveCSS('box-shadow', /0px 0px 0px 2px/);
});

test('o campo de valor mostra a borda de 1 px e o anel do foco no grupo inteiro com mouse e teclado', async ({ page }) => {
  await page.goto('/dev/styleguide');
  const money = page.getByRole('textbox', { name: 'Valor', exact: true });
  const frame = page.locator('[data-slot="input-group"]').filter({ has: money });
  await money.click();
  await expect(frame).toHaveCSS('border-top-width', '1px');
  await expect(frame).toHaveCSS('border-top-color', await themeColor(page, '--input-focus'));
  await expect(frame).toHaveCSS('box-shadow', /0px 0px 0px 2px/);
  await money.press('Tab');
  await expect(frame).toHaveCSS('box-shadow', 'none');
  await page.keyboard.press('Shift+Tab');
  await expect(money).toBeFocused();
  await expect(frame).toHaveCSS('box-shadow', /0px 0px 0px 2px/);
});

test('botão de perfil usa o texto visível como nome acessível (WCAG 2.5.3)', async ({ page }, info) => {
  await login(page);
  for (const width of [1366, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/app/contacts');
    const banner = page.getByRole('banner');
    const profile = banner.locator('button[aria-haspopup="menu"]').filter({ has: page.locator('[data-slot="avatar"]') });
    await expect(profile).toBeVisible();
    await expect(profile).not.toHaveAttribute('aria-label', /./);
    await expect(profile).toHaveAccessibleName(/\S/);
    const { unexpected } = await auditA11y(page, info, `perfil-${width}`, (builder) => builder.include('header'));
    expect(unexpected.filter((node) => node.id === 'label-content-name-mismatch')).toEqual([]);
  }
});

test('cartão do CRM sem espaçamento duplicado e com título alinhado ao conteúdo', async ({ page }) => {
  await login(page);
  await page.addInitScript(() => { try { localStorage.setItem('orvya.tip.timer', '1'); } catch { /* sem storage */ } });
  await page.goto('/app/crm');
  const card = page.locator('main article').first().locator('[data-slot="card"]');
  await expect(card).toBeVisible();
  // Título de atividade em 500, como nas listas, apesar do 400 que a regra global dá aos botões.
  await expect(card.locator('[data-card-title]')).toHaveCSS('font-weight', '500');
  const geometry = await card.evaluate((element) => {
    const bounds = element.getBoundingClientRect();
    const checkbox = element.querySelector('[role="checkbox"]')!.getBoundingClientRect();
    const title = element.querySelector('[data-card-title]')!.getBoundingClientRect();
    const footer = element.querySelector('footer')!.getBoundingClientRect();
    const body = element.querySelector('[data-crm-card-body]')!.getBoundingClientRect();
    return { top: checkbox.top - bounds.top, left: checkbox.left - bounds.left, bottom: bounds.bottom - footer.bottom, gap: title.left - checkbox.right, overflow: body.right > bounds.right + 1 };
  });
  // Sem marcador de tipo: a seleção abre o conteúdo (px-4, pt-3), o título vem logo depois e o rodapé encosta na borda.
  expect(geometry.top).toBeLessThanOrEqual(24);
  expect(Math.abs(geometry.left - 16)).toBeLessThanOrEqual(1);
  expect(geometry.bottom).toBeLessThanOrEqual(1);
  expect(Math.abs(geometry.gap - 8)).toBeLessThanOrEqual(1);
  expect(geometry.overflow).toBe(false);
});

test('diálogo de atividade é anunciado com o tipo e o título (ariaLabel do Modal)', async ({ page }) => {
  await login(page);
  const list = await (await page.request.get('/api/v1/activities?types=TASK&limit=1')).json();
  const activity = list.items[0] as { id: string; title: string };
  await page.goto(`/app/workspace?activity=${activity.id}`);
  await expect(page.getByRole('dialog', { name: `Tarefa: ${activity.title}`, exact: true })).toBeVisible();
  const heading = page.getByRole('heading', { name: activity.title, exact: true });
  await expect(heading).toBeVisible();
  await expect(heading).toHaveCSS('font-weight', '400');
});
