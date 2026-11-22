import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

for (const width of [390, 768, 1366]) {
  test(`Dropdown padronizado preserva seleção e foco em ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/dev/styleguide');
    const select = page.getByRole('combobox', { name: 'Seleção', exact: true });
    await expect(select).toHaveAttribute('data-slot', 'native-select');
    await select.selectOption('2');
    await expect(select).toHaveValue('2');
    await select.focus();
    await select.press('Home');
    await expect(select).toHaveValue('0');
    await select.press('ArrowDown');
    await expect(select).toHaveValue('1');
    await select.click();
    const list = page.getByRole('listbox');
    await expect(list).toBeVisible();
    const panel = page.locator('[data-field-panel]').filter({ has: list });
    await expect(panel).toHaveCSS('border-right-width', '2px');
    await expect(panel).toHaveCSS('border-bottom-color', await select.evaluate(node => getComputedStyle(node).borderColor));
    const above = (await page.locator('[data-slot="select-content"]').getAttribute('data-side')) === 'top';
    for (const end of ['left', 'right']) {
      await expect(select).toHaveCSS(`border-${above ? 'top' : 'bottom'}-${end}-radius`, '0px');
      await expect(panel).toHaveCSS(`border-${above ? 'bottom' : 'top'}-${end}-radius`, '0px');
    }
    await list.getByRole('option', { name: 'Alta', exact: true }).click();
    await expect(select).toHaveValue('2');
    await expect(list).not.toBeVisible();
    await select.press('Tab');
    await expect(select).not.toBeFocused();
    const audit = await new AxeBuilder({ page }).include('[data-slot="native-select-wrapper"]').withTags(['wcag2a', 'wcag2aa']).analyze();
    expect(audit.violations).toEqual([]);
  });
}

test('Dropdown padronizado usa a mesma lista em dispositivos de toque', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  try {
    const page = await context.newPage();
    await page.goto('/dev/styleguide');
    const select = page.getByRole('combobox', { name: 'Seleção', exact: true });
    await select.click();
    await page.getByRole('listbox').getByRole('option', { name: 'Média', exact: true }).click();
    await expect(select).toHaveValue('1');
  } finally { await context.close(); }
});

test('título da audiência abre o cadastro e retorna ao formulário sem perder a seleção', async ({ page }) => {
  test.skip(
    process.env.ORVYA_DEV_E2E !== '1',
    'Verificação explícita com os dados fictícios de desenvolvimento.',
  );
  const { login } = await import('./ui-helpers');
  await login(page);
  const response = await page.request.get('/api/v1/activities?types=HEARING&limit=1');
  expect(response.ok()).toBe(true);
  const { items } = await response.json();
  expect(items.length).toBeGreaterThan(0);
  await page.goto(`/app/workspace?activity=${items[0].id}`);
  const activity = page
    .getByRole('dialog')
    .filter({ has: page.getByRole('tablist', { name: 'Seções da atividade' }) });
  await activity
    .getByRole('toolbar', { name: 'Ações da atividade' })
    .getByRole('button', { name: 'Editar', exact: true })
    .click();
  const edit = page.getByRole('dialog', { name: 'Editar audiência', exact: true });
  const title = edit.getByRole('combobox', { name: 'Título da audiência', exact: true });
  await expect(title).toBeEnabled();
  const original = await title.inputValue();
  await title.click();
  await expect(page.getByRole('listbox').getByRole('option').last()).toHaveText('Cadastrar novo');
  await page.getByRole('option', { name: 'Cadastrar novo', exact: true }).click();
  const create = page.getByRole('dialog', { name: 'Cadastrar item — Audiência', exact: true });
  await expect(create.locator('[data-slot="modal-body"]')).toBeFocused();
  await create.getByRole('button', { name: 'Cancelar', exact: true }).click();
  await expect(create).not.toBeVisible();
  await expect(title).toHaveValue(original);
  await expect(title).toBeFocused();
  await expect(edit).toBeVisible();
  await edit.getByRole('button', { name: 'Cancelar', exact: true }).click();
});
