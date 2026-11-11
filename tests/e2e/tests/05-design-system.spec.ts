import { auditA11y } from './a11y';
import { expect, test } from '@playwright/test';

test('Font Awesome 3.2.1: fonte local única, tamanhos e estado de seleção', async ({ page }) => {
  const assets: string[] = [];
  page.on('request', (request) => {
    if (request.resourceType() === 'font' && /(?:fontawesome|fa-(?:solid|regular|brands|v4compatibility))/.test(request.url())) assets.push(request.url());
  });
  await page.goto('/dev/styleguide');
  const examples = page.getByRole('list', { name: 'Exemplos de ícones' });
  await expect(examples.getByRole('listitem')).toHaveCount(12);
  await page.evaluate(() => document.fonts.ready);
  await expect.poll(() => assets.length).toBeGreaterThan(0);
  expect(assets.every((url) => new URL(url).origin === new URL(page.url()).origin)).toBe(true);
  expect(assets.every((url) => /fa-(regular-400|solid-900)[^/]*\.woff2(?:\?|$)/.test(url))).toBe(true);
  expect(
    await examples.locator('[data-slot="icon"]').evaluateAll((icons) =>
      icons.every((icon) => {
        const box = icon.getBoundingClientRect();
        const glyph = getComputedStyle(icon, '::before');
        return box.width > 0 && box.height > 0 && glyph.fontFamily.includes('Font Awesome 5 Free') &&
          glyph.fontWeight === (icon.getAttribute('data-fa-style') === 'solid' ? '900' : '400') &&
          icon.getAttribute('data-fa-version') === '5.15.4' &&
          glyph.content.length > 2 && icon.getAttribute('aria-hidden') === 'true';
      }),
    ),
  ).toBe(true);
  const important = page.getByRole('button', { name: 'Marcar como importante', exact: true });
  const glyph = important.locator('[data-slot="icon"]');
  await expect(important).toHaveAttribute('aria-pressed', 'false');
  await important.click();
  await expect(important).toHaveAttribute('aria-pressed', 'true');
  await expect(important.locator('[data-slot="icon"]')).toHaveAttribute('data-filled', 'true');
  await expect(glyph).toBeVisible();
  await important.click();
  await expect(important.locator('[data-slot="icon"]')).not.toHaveAttribute('data-filled', 'true');
  await expect(page.getByRole('img', { name: 'Informação sobre os ícones' })).toBeVisible();
});

// Exercita somente o catálogo público de componentes, sem criar dados na API.
test('design system: campos, menus e ciclo de foco do modal', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/dev/styleguide');
  await expect(page.getByRole('heading', { name: 'Styleguide Orvya' })).toBeVisible();
  const primary = page.getByRole('button', { name: 'Adicionar primeira tarefa', exact: true }).first();
  await expect(primary).toHaveCSS('font-size', '14px');
  // Escala da identidade visual: 400 no corpo e 600 nas ações (botões em semibold).
  await expect(primary).toHaveCSS('font-weight', '600');
  await expect(primary).toHaveCSS('text-transform', 'none');
  await expect(primary).toHaveCSS('letter-spacing', /^(normal|0px)$/);
  await expect(primary).toHaveCSS('padding-left', '12px');
  await expect(page.getByRole('button', { name: 'Contratar', exact: true })).toHaveCSS('font-size', '14px');
  await expect(page.getByRole('combobox', { name: 'Seleção', exact: true })).toBeVisible();
  const menu = page.getByRole('button', { name: 'Menu', exact: true });
  await menu.focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitem', { name: 'Editar', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitem', { name: 'Excluir', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toBeFocused();

  await page.getByRole('button', { name: 'Modal de tarefa', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Adicionar tarefa' });
  // O foco inicial fica no painel, sem ativar nenhum controle; o Tab não sai do diálogo.
  const description = dialog.getByRole('textbox', { name: 'Descrição da tarefa' });
  await expect(description).not.toBeFocused();
  await expect.poll(() => dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true);
  await description.focus();
  await page.keyboard.press('Shift+Tab');
  await expect.poll(() => dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(page.getByRole('button', { name: 'Modal de tarefa', exact: true })).toBeFocused();
  expect(errors).toEqual([]);
});

for (const viewport of [
  { width: 1366, height: 900 },
  { width: 390, height: 844 },
]) {
  test(`design system: acessibilidade e responsividade em ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto('/dev/styleguide');
    await expect(page.getByRole('heading', { name: 'Styleguide Orvya' })).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Editor de texto' })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    let step = 0;
    const audit = async () => {
      const { unexpected } = await auditA11y(page, test.info(), `design-system-${viewport.width}-${++step}`);
      expect(
        unexpected.filter((node) => node.impact === 'critical' || node.impact === 'serious').map((node) => `${node.id}: ${node.target}`),
      ).toEqual([]);
    };
    await audit();
    await page.getByRole('button', { name: 'Modal de tarefa', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Adicionar tarefa' })).toBeVisible();
    await audit();
  });
}
