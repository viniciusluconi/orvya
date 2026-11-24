import { expect, test } from '@playwright/test';
import { auditA11y } from './a11y';
import { themeColor } from './helpers';

for (const width of [390, 768, 1366]) {
  test(`tema, controles e modais shadcn consistentes em ${width}px`, async ({ page }, info) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/dev/styleguide');
    await expect(page.getByRole('heading', { name: 'Styleguide Orvya' })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const input = page.getByRole('textbox', { name: 'Título', exact: true });
    const select = page.getByRole('combobox', { name: 'Seleção', exact: true });
    const button = page.getByRole('button', { name: 'Adicionar primeira tarefa', exact: true });
    const border = 'rgb(210, 209, 209)';
    const filter = page.locator('.page-toolbar').getByRole('button', { name: /Filtrar/ }).first();
    const search = page.locator('[data-slot="input-group"]').filter({ has: page.getByRole('searchbox', { name: 'Busca aplicada ao parar de digitar' }) });
    for (const control of [input, select, filter, search]) await expect(control).toHaveCSS('border-top-color', border);
    await expect(page.locator('tbody [data-slot="table-row"]').first()).toHaveCSS('border-bottom-color', border);
    await expect(page.locator('[data-slot="card"]').first()).toHaveCSS('box-shadow', /rgb\(210, 209, 209\)/);
    // Raios da identidade: 6 px nos quatro cantos, nos campos e nos botões.
    for (const control of [input, select, button]) await expect(control).toHaveCSS('border-radius', '6px');
    // Botão primário em Marinho no tema claro (D-31).
    await expect(button).toHaveCSS('background-color', await themeColor(page, '--button-primary'));
    await expect(button).toHaveCSS('color', await themeColor(page, '--primary-foreground'));
    await expect(page.locator('body')).toHaveCSS('color', await themeColor(page, '--foreground'));
    for (const control of [input, select, button]) {
      await expect(control).toHaveCSS('height', '38px');
      await expect(control).toHaveCSS('font-size', '14px');
    }
    await expect(page.getByRole('button', { name: 'Contratar', exact: true })).toHaveCSS('height', '38px');
    await expect(page.locator('[data-slot="field-label"]').first()).toHaveCSS('font-size', '14px');
    await expect(page.getByRole('heading', { name: 'Botões', exact: true })).toHaveCSS('font-size', '16px');
    await expect(page.locator('[data-slot="card-content"]').first()).toHaveCSS('font-size', '14px');
    await expect(page.getByRole('tab', { name: 'Resumo', exact: true })).toHaveCSS('font-size', '13px');
    await expect(page.locator('[data-slot="table"]').first()).toHaveCSS('font-size', '14px');
    await expect(page.locator('html')).toHaveCSS('font-family', /^"?Akzidenz-Grotesk BE"?, -apple-system, BlinkMacSystemFont, system-ui, sans-serif$/);
    const checkbox = page.getByRole('checkbox', { name: 'Dia inteiro', exact: true });
    await expect(checkbox).toBeChecked();
    await checkbox.click();
    await expect(checkbox).not.toBeChecked();
    await checkbox.press('Space');
    await expect(checkbox).toBeChecked();
    await expect(page.locator('[data-slot="chart"] svg.recharts-surface')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const { unexpected } = await auditA11y(page, info, `shadcn-${width}`);
    expect(unexpected).toEqual([]);
    await page.screenshot({ path: info.outputPath(`shadcn-${width}.png`), fullPage: true });
    await page.getByRole('button', { name: 'Modal de tarefa', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Adicionar tarefa', exact: true });
    // O foco inicial fica no painel do modal, não no primeiro campo.
    await expect(dialog.locator('[data-slot="modal-body"]')).toBeFocused();
    await expect(dialog.getByRole('textbox', { name: 'Descrição da tarefa', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).not.toBeVisible();
    await expect(page.getByRole('button', { name: 'Modal de tarefa', exact: true })).toBeFocused();
    expect(errors).toEqual([]);
  });
}

test('menus e filtros compartilham o contorno, com a seta cobrindo a borda na junção', async ({ page }) => {
  await page.goto('/dev/styleguide');
  const divider = await themeColor(page, '--divider');
  const filter = page.locator('.page-toolbar').getByRole('button', { name: /Filtrar/ }).first();
  const menu = page.getByRole('button', { name: 'Menu', exact: true });
  for (const trigger of [filter, menu]) {
    await trigger.click();
    const panel = page.locator('[data-slot="dropdown-menu-content"], [data-slot="popover-content"]').filter({
      has: page.locator('[data-slot="floating-panel-arrow"]'),
    });
    await expect(panel).toHaveCSS('border-radius', '6px');
    await expect(panel).toHaveCSS('border-top-color', divider);
    await expect(panel).toHaveCSS('filter', 'none');
    const arrow = panel.locator('[data-slot="floating-panel-arrow"]');
    await expect(arrow.locator('path').last()).toHaveCSS('stroke', divider);
    const surface = (await panel.boundingBox())!;
    const fill = (await arrow.locator('path').first().boundingBox())!;
    const overlap = Math.min(surface.y + surface.height, fill.y + fill.height) - Math.max(surface.y, fill.y);
    expect(overlap).toBeGreaterThanOrEqual(1);
    if (trigger === menu) {
      await expect(panel.getByRole('menuitem').first()).toHaveCSS('border-radius', '0px');
      await expect(panel.getByRole('separator')).toHaveCSS('background-color', divider);
    }
    await page.keyboard.press('Escape');
    await expect(panel).not.toBeVisible();
  }
});

for (const side of ['bottom', 'top'] as const) {
  test(`o calendário em ${side} mantém o raio só nos cantos externos`, async ({ page }) => {
    await page.goto('/dev/styleguide');
    const field = page.locator('[data-calendar-field]').filter({ has: page.getByRole('textbox', { name: 'Data', exact: true }) });
    // Reproduz o campo mais estreito que o calendário junto a cada borda da janela.
    const outer = side === 'bottom' ? 'top' : 'bottom';
    await field.evaluate((node, edge) => {
      Object.assign(node.style, { position: 'fixed', left: '32px', [edge]: '8px', width: '160px', zIndex: '40' });
    }, outer);
    const frame = field.locator('[data-field-frame]');
    const radius = await frame.evaluate(node => getComputedStyle(node).getPropertyValue('--identity-radius-control').trim());
    await expect(frame).toHaveCSS('border-radius', radius);
    await field.getByRole('textbox').fill('');
    await field.getByRole('button', { name: 'Abrir calendário' }).click();
    const panel = page.getByRole('dialog', { name: 'Escolher data', exact: true });
    await expect(panel.locator('button[aria-current="date"]')).toHaveCSS('background-color', await themeColor(page, '--identity-navy'));
    await expect(panel).toHaveAttribute('data-side', side);
    await expect(panel).toHaveCSS('border-width', '2px');
    await expect(panel).toHaveCSS('border-color', await frame.evaluate(node => getComputedStyle(node).borderTopColor));
    for (const end of ['left', 'right']) {
      await expect(frame).toHaveCSS(`border-${outer}-${end}-radius`, radius);
      await expect(frame).toHaveCSS(`border-${side}-${end}-radius`, '0px');
      await expect(panel).toHaveCSS(`border-${side}-${end}-radius`, radius);
    }
    await expect(panel).toHaveCSS(`border-${outer}-left-radius`, '0px');
    await expect(panel).toHaveCSS(`border-${outer}-right-radius`, radius);
    const trigger = (await frame.boundingBox())!;
    const popup = (await panel.boundingBox())!;
    const gap = side === 'top' ? trigger.y - popup.y - popup.height : popup.y - trigger.y - trigger.height;
    expect(Math.abs(gap + 2)).toBeLessThan(1.1);
    await page.keyboard.press('Escape');
    await expect(panel).not.toBeVisible();
    await expect(frame).toHaveCSS('border-radius', radius);
  });
}

test('autocomplete usa o Select do shadcn e associa o item ativo ao campo, com mouse e teclado', async ({ page }) => {
  await page.goto('/dev/styleguide');
  const input = page.getByRole('combobox', { name: 'Cliente (autocomplete creatable)', exact: true });
  await input.press('Enter');
  await input.fill('Maria');
  const option = page.getByRole('option', { name: 'Maria Aparecida Souza', exact: true });
  await expect(option).toBeVisible();
  const panel = page.locator('[data-field-panel]').filter({ has: option });
  const focusColor = await input.evaluate(node => getComputedStyle(node.closest('[data-field-frame]')!).borderTopColor);
  await expect(panel).toHaveCSS('border-width', '2px');
  await expect(panel).toHaveCSS('border-color', focusColor);
  await expect(option).toHaveCSS('height', '32px');
  await expect(option).toHaveCSS('white-space', 'nowrap');
  await expect(option).not.toContainText('Cliente');
  await expect(input).toHaveAttribute('aria-activedescendant', await option.getAttribute('id') as string);
  await input.press('Enter');
  await expect(input).toHaveValue('Maria Aparecida Souza');
  await expect(page.getByRole('button', { name: 'Limpar seleção', exact: true })).toHaveCount(0);
  await input.press('Enter');
  await page.getByRole('option', { name: 'Limpar seleção', exact: true }).click();
  await expect(input).toHaveValue('');
  await expect(input).toBeFocused();
  await input.press('Enter');
  await input.fill('João');
  await page.getByRole('option', { name: 'João Pereira Lima', exact: true }).click();
  await expect(input).toHaveValue('João Pereira Lima');
});

test('tooltip shadcn aceita foco, Escape e ponteiro sobre o conteúdo', async ({ page }) => {
  await page.goto('/dev/styleguide');
  const trigger = page.getByRole('button', { name: 'Tooltip', exact: true });
  await trigger.scrollIntoViewIfNeeded();
  await trigger.focus();
  const tooltip = page.getByRole('tooltip');
  await expect(tooltip).toBeVisible();
  await trigger.press('Escape');
  await expect(tooltip).not.toBeVisible();
  await page.getByRole('heading', { name: 'Feedback', exact: true }).click();
  await trigger.hover();
  await expect(tooltip).toBeVisible();
  await tooltip.hover();
  await expect(tooltip).toBeVisible();
  await page.mouse.move(0, 0);
  await expect(tooltip).not.toBeVisible();
});
