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
    // Raios da identidade: 8 px nos campos e nos botões, com o canto superior direito do botão em 3 px.
    for (const control of [input, select]) await expect(control).toHaveCSS('border-radius', '8px');
    await expect(button).toHaveCSS('border-radius', '8px 3px 8px 8px');
    // Primária do botão de referência (D-31).
    await expect(button).toHaveCSS('background-color', await themeColor(page, '--primary-action'));
    await expect(button).toHaveCSS('color', await themeColor(page, '--primary-foreground'));
    await expect(page.locator('body')).toHaveCSS('color', await themeColor(page, '--foreground'));
    for (const control of [input, select, button]) {
      await expect(control).toHaveCSS('height', '36px');
      await expect(control).toHaveCSS('font-size', '14px');
    }
    await expect(page.getByRole('button', { name: 'Contratar', exact: true })).toHaveCSS('height', '32px');
    await expect(page.locator('[data-slot="field-label"]').first()).toHaveCSS('font-size', '14px');
    await expect(page.getByRole('heading', { name: 'Botões', exact: true })).toHaveCSS('font-size', '16px');
    await expect(page.locator('[data-slot="card-content"]').first()).toHaveCSS('font-size', '14px');
    await expect(page.getByRole('tab', { name: 'Resumo', exact: true })).toHaveCSS('font-size', '14px');
    await expect(page.locator('[data-slot="table"]').first()).toHaveCSS('font-size', '14px');
    await expect(page.locator('html')).toHaveCSS('font-family', /Inter Variable/);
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

test('autocomplete usa cmdk e associa o item ativo ao campo, com mouse e teclado', async ({ page }) => {
  await page.goto('/dev/styleguide');
  const input = page.getByRole('combobox', { name: 'Cliente (autocomplete creatable)', exact: true });
  await input.fill('Maria');
  const option = page.getByRole('option', { name: 'Maria Aparecida Souza', exact: true });
  await expect(option).toBeVisible();
  await expect(option).toHaveCSS('height', '32px');
  await expect(option).toHaveCSS('white-space', 'nowrap');
  await expect(option).not.toContainText('Cliente');
  await expect(input).toHaveAttribute('aria-activedescendant', await option.getAttribute('id') as string);
  await input.press('Enter');
  await expect(input).toHaveValue('Maria Aparecida Souza');
  await page.getByRole('button', { name: 'Limpar seleção', exact: true }).click();
  await expect(input).toBeFocused();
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
