import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { createButton } from './activity-titles';

// O Select do design system é o <select> nativo: a lista aberta é a do navegador, sem lista nem pesquisa próprias do
// app, e o cadastro (quando há `onCreate`) é um botão ao lado do campo.
for (const width of [390, 768, 1366]) {
  test(`Dropdown padronizado é o select nativo e preserva seleção e foco em ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/dev/styleguide');
    const select = page.getByRole('combobox', { name: 'Seleção', exact: true });
    await expect(select).toHaveAttribute('data-slot', 'native-select');
    expect(await select.evaluate((node) => node.tagName)).toBe('SELECT');
    await select.selectOption('2');
    await expect(select).toHaveValue('2');
    await select.selectOption({ label: 'Média' });
    await expect(select).toHaveValue('1');
    await expect(select.locator('option:checked')).toHaveText('Média');
    // As letras levam à opção, como em qualquer <select>.
    await select.press('b');
    await expect(select).toHaveValue('0');
    // O clique abre a lista do navegador, fora do DOM da página: nenhuma lista, pesquisa ou painel do app aparece.
    await select.click();
    await expect(select).toBeFocused();
    await expect(page.getByRole('listbox')).toHaveCount(0);
    await expect(page.locator('[data-field-panel], [data-slot="select-content"]')).toHaveCount(0);
    expect(await select.evaluate((node) => node.tagName)).toBe('SELECT');
    await select.press('Escape');
    await expect(select).toHaveValue('0');
    await select.press('Tab');
    await expect(select).not.toBeFocused();
    const audit = await new AxeBuilder({ page }).include('[data-slot="native-select-wrapper"]').withTags(['wcag2a', 'wcag2aa']).analyze();
    expect(audit.violations).toEqual([]);
  });
}

test('Dropdown padronizado usa a lista do navegador em dispositivos de toque', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  try {
    const page = await context.newPage();
    await page.goto('/dev/styleguide');
    const select = page.getByRole('combobox', { name: 'Seleção', exact: true });
    await expect(select).toHaveAttribute('data-slot', 'native-select');
    await select.tap();
    await expect(page.getByRole('listbox')).toHaveCount(0);
    await select.selectOption({ label: 'Média' });
    await expect(select).toHaveValue('1');
  } finally { await context.close(); }
});

test('Dropdown com cadastro traz o botão "Cadastrar novo" ao lado do campo, fora da lista', async ({ page }) => {
  await page.goto('/dev/styleguide');
  const select = page.getByRole('combobox', { name: 'Assunto', exact: true });
  await expect(select).toHaveAttribute('data-slot', 'native-select');
  const create = createButton(select);
  await expect(create).toBeVisible();
  await expect(create).toHaveAttribute('type', 'button');
  // A ação nunca é uma opção do <select> nem um valor enviado no formulário.
  await expect(select.getByRole('option', { name: 'Cadastrar novo' })).toHaveCount(0);
  // Na mesma linha, à direita do campo.
  const field = (await select.boundingBox())!;
  const button = (await create.boundingBox())!;
  expect(button.x).toBeGreaterThanOrEqual(field.x + field.width);
  const middle = button.y + button.height / 2;
  expect(middle).toBeGreaterThan(field.y);
  expect(middle).toBeLessThan(field.y + field.height);
  await create.click();
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await expect(select).toBeEnabled();
  expect(await select.evaluate((node) => node.tagName)).toBe('SELECT');
});

test('título da audiência abre o cadastro pelo botão ao lado e retorna ao formulário sem perder a seleção', async ({ page }) => {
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
  await expect(title.getByRole('option', { name: 'Cadastrar novo' })).toHaveCount(0);
  const register = createButton(title);
  await register.click();
  const create = page.getByRole('dialog', { name: 'Cadastrar item — Audiência', exact: true });
  await expect(create.locator('[data-slot="modal-body"]')).toBeFocused();
  await create.getByRole('button', { name: 'Cancelar', exact: true }).click();
  await expect(create).not.toBeVisible();
  await expect(title).toHaveValue(original);
  // O foco volta ao botão que abriu o cadastro, ao lado do seletor.
  await expect(register).toBeFocused();
  await expect(edit).toBeVisible();
  await edit.getByRole('button', { name: 'Cancelar', exact: true }).click();
});
