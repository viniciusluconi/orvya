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
    // Cinza das bordas do Astrea (#DEE2E6) nos campos, nas pesquisas, nas linhas das tabelas e na moldura dos cartões.
    const border = 'rgb(222, 226, 230)';
    const filter = page.locator('.page-toolbar').getByRole('button', { name: /Filtrar/ }).first();
    const search = page.locator('[data-slot="input-group"]').filter({ has: page.getByRole('searchbox', { name: 'Busca aplicada ao parar de digitar' }) });
    for (const control of [input, select, search]) await expect(control).toHaveCSS('border-top-color', border);
    await expect(page.locator('tbody [data-slot="table-row"]').first()).toHaveCSS('border-bottom-color', border);
    await expect(page.locator('[data-slot="card"]').first()).toHaveCSS('box-shadow', /rgb\(222, 226, 230\)/);
    // Botões de filtro no cinza claro dos botões do Astrea, sem borda, com o texto no cinza 600 (AA sobre o fundo).
    await expect(filter).toHaveCSS('background-color', await themeColor(page, '--secondary'));
    await expect(filter).toHaveCSS('color', await themeColor(page, '--secondary-foreground'));
    await expect(filter).toHaveCSS('text-transform', 'uppercase');
    for (const control of [input, select, button, filter]) await expect(control).toHaveCSS('border-radius', '8px');
    // Botão primário em Marinho no tema claro (D-31).
    await expect(button).toHaveCSS('background-color', await themeColor(page, '--button-primary'));
    await expect(button).toHaveCSS('color', await themeColor(page, '--primary-foreground'));
    await expect(page.locator('body')).toHaveCSS('color', await themeColor(page, '--foreground'));
    for (const control of [input, select, button]) await expect(control).toHaveCSS('height', '38px');
    // Texto de 14 px nos campos e de 12 px, em caixa alta, nos botões com fundo.
    for (const control of [input, select]) await expect(control).toHaveCSS('font-size', '14px');
    await expect(button).toHaveCSS('font-size', '12px');
    await expect(page.getByRole('button', { name: 'Contratar', exact: true })).toHaveCSS('height', '38px');
    await expect(page.locator('[data-slot="field-label"]').first()).toHaveCSS('font-size', '14px');
    await expect(page.getByRole('heading', { name: 'Botões', exact: true })).toHaveCSS('font-size', '16px');
    await expect(page.locator('[data-slot="card-content"]').first()).toHaveCSS('font-size', '14px');
    await expect(page.getByRole('tab', { name: 'Resumo', exact: true })).toHaveCSS('font-size', '15px');
    await expect(page.locator('[data-slot="table"]').first()).toHaveCSS('font-size', '14px');
    await expect(page.locator('html')).toHaveCSS('font-family', /^"?Ubuntu"?, -apple-system, BlinkMacSystemFont, system-ui, sans-serif$/);
    await expect(page.locator('html')).toHaveCSS('font-weight', '300');
    await expect(page.getByRole('heading', { name: 'Botões', exact: true })).toHaveCSS('font-weight', '500');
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

test('menus e filtros abrem soltos do botão, sem seta, como os dropdowns do Astrea', async ({ page }) => {
  await page.goto('/dev/styleguide');
  const divider = await themeColor(page, '--divider');
  const filter = page.locator('.page-toolbar').getByRole('button', { name: /Filtrar/ }).first();
  const menu = page.getByRole('button', { name: 'Menu', exact: true });
  for (const trigger of [filter, menu]) {
    // Botões que abrem menus também têm a caixa alta dos botões do Astrea, mesmo com o data-slot do gatilho do Radix.
    await expect(trigger).toHaveCSS('text-transform', 'uppercase');
    await trigger.click();
    const panel = page.locator(trigger === menu ? '[data-slot="dropdown-menu-content"][data-state="open"]' : '[data-slot="popover-content"][data-state="open"]');
    // Borda fina, 8 px de raio e a sombra dos menus do Astrea, sem seta apontando para o botão.
    await expect(panel).toHaveCSS('border-radius', '2px');
    await expect(panel).toHaveCSS('border-top-color', divider);
    await expect(panel).toHaveCSS('box-shadow', /0px 6px 12px 1px/);
    await expect(panel).toHaveCSS('filter', 'none');
    await expect(page.locator('[data-slot="floating-panel-arrow"]')).toHaveCount(0);
    const box = (await trigger.boundingBox())!;
    const surface = (await panel.boundingBox())!;
    const gap = (await panel.getAttribute('data-side')) === 'top' ? box.y - surface.y - surface.height : surface.y - box.y - box.height;
    expect(Math.abs(gap - 4)).toBeLessThan(1.1);
    if (trigger === menu) {
      const item = panel.getByRole('menuitem').first();
      await expect(item).toHaveCSS('border-radius', '0px');
      await expect(item).toHaveCSS('padding-left', '16px');
      await expect(panel.getByRole('separator')).toHaveCSS('background-color', divider);
      // Hover das opções: o cinza claro com o texto no azul dos links.
      await item.hover();
      await expect(item).toHaveCSS('background-color', await themeColor(page, '--muted'));
      await expect(item).toHaveCSS('color', await themeColor(page, '--primary-text'));
    }
    await page.keyboard.press('Escape');
    await expect(panel).not.toBeVisible();
  }
});

for (const side of ['bottom', 'top'] as const) {
  test(`o calendário em ${side} abre solto do campo, como os demais dropdowns`, async ({ page }) => {
    await page.goto('/dev/styleguide');
    const field = page.locator('[data-calendar-field]').filter({ has: page.getByRole('textbox', { name: 'Data', exact: true }) });
    // Reproduz o campo mais estreito que o calendário junto a cada borda da janela.
    const outer = side === 'bottom' ? 'top' : 'bottom';
    await field.evaluate((node, edge) => {
      Object.assign(node.style, { position: 'fixed', left: '32px', [edge]: '8px', width: '160px', zIndex: '40' });
    }, outer);
    const frame = field.locator('[data-field-frame]');
    const panelRadius = await frame.evaluate(node => getComputedStyle(node).getPropertyValue('--identity-radius-floating').trim());
    await expect(frame).toHaveCSS('border-radius', '8px');
    await field.getByRole('textbox').fill('');
    await field.getByRole('button', { name: 'Abrir calendário' }).click();
    const panel = page.getByRole('dialog', { name: 'Escolher data', exact: true });
    await expect(panel.locator('button[aria-current="date"]')).toHaveCSS('background-color', await themeColor(page, '--identity-navy'));
    await expect(panel).toHaveAttribute('data-side', side);
    // Como os demais dropdowns: borda fina, sombra suave, raio nos quatro cantos e 4 px de distância do campo.
    await expect(panel).toHaveCSS('border-top-width', '1px');
    for (const end of ['left', 'right']) {
      await expect(frame).toHaveCSS(`border-${side}-${end}-radius`, '8px');
      await expect(panel).toHaveCSS(`border-${side}-${end}-radius`, panelRadius);
      await expect(panel).toHaveCSS(`border-${outer}-${end}-radius`, panelRadius);
    }
    const trigger = (await frame.boundingBox())!;
    const popup = (await panel.boundingBox())!;
    const gap = side === 'top' ? trigger.y - popup.y - popup.height : popup.y - trigger.y - trigger.height;
    expect(Math.abs(gap - 4)).toBeLessThan(1.1);
    await page.keyboard.press('Escape');
    await expect(panel).not.toBeVisible();
    await expect(frame).toHaveCSS('border-radius', '8px');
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
  await expect(panel).toHaveCSS('border-top-width', '1px');
  await expect(panel).toHaveCSS('border-top-color', await themeColor(page, '--divider'));
  await expect(option).toHaveCSS('height', '32px');
  await expect(option).toHaveCSS('text-align', 'left');
  await expect(option).toHaveCSS('border-bottom-width', '0px');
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

test('texto no centro da altura de botões e badges, com as métricas da fonte iguais em todos os sistemas', async ({ page }) => {
  await page.goto('/dev/styleguide');
  await expect(page.getByRole('heading', { name: 'Styleguide Orvya' })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  // Centro das maiúsculas (pela linha de base e pela altura do "H" na fonte em uso) menos o centro do componente.
  const offsets = await page.evaluate(() => {
    const canvas = document.createElement('canvas').getContext('2d')!;
    const offset = (element: Element) => {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT, { acceptNode: (node) => (node.textContent?.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT) });
      const text = walker.nextNode() as Text | null;
      if (!text?.parentElement) return null;
      const style = getComputedStyle(text.parentElement);
      canvas.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const metrics = canvas.measureText('H');
      const range = document.createRange();
      range.selectNodeContents(text);
      const line = range.getClientRects()[0];
      const box = element.getBoundingClientRect();
      return line.top + metrics.fontBoundingBoxAscent - metrics.actualBoundingBoxAscent / 2 - (box.top + box.height / 2);
    };
    const visible = (selector: string) => [...document.querySelectorAll(selector)].filter((element) => element.getBoundingClientRect().height > 0);
    return {
      buttons: visible('[data-slot="button"][data-variant="default"], [data-slot="button"][data-variant="outline"]').slice(0, 4).map(offset),
      badges: visible('[data-slot="badge"]').slice(0, 6).map(offset),
    };
  });
  for (const value of [...offsets.buttons, ...offsets.badges]) expect(Math.abs(value ?? 99)).toBeLessThanOrEqual(1);
  // Badges com 18 px de altura, com ou sem o X de remover.
  await expect(page.locator('[data-slot="badge"]').first()).toHaveCSS('min-height', '18px');
});
