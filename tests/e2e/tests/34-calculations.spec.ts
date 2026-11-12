import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { test, expect, sessionFile, U, uid } from './20-helpers';
const fixture = process.env.CALCULATIONS_E2E_FIXTURE
  ? (JSON.parse(readFileSync(process.env.CALCULATIONS_E2E_FIXTURE, 'utf8')) as {
      owner: typeof U.coord;
      admin: typeof U.sa;
    })
  : { owner: U.coord, admin: U.sa };

test.describe('Módulo completo de cálculos', () => {
  test.use({ storageState: async ({}, use) => use(await sessionFile(fixture.owner)) });
  test('cria, calcula, exporta, duplica e edita', async ({ page }) => {
    const name = `Cálculo E2E ${uid()}`;
    await page.goto('/app/calculos/novo');
    await expect(page.getByRole('heading', { name: 'Novo cálculo', exact: true })).toBeVisible();
    await page.getByLabel('Descrição', { exact: true }).fill(name);
    await page.getByLabel('Atualizar até', { exact: true }).fill('01/10/2026');
    await page.locator('#calc-index').selectOption('NONE');
    await page.locator('#calc-interest').selectOption('COUNTING');
    await page.getByLabel('Taxa', { exact: true }).fill('1,00');
    await page.getByLabel('Data da parcela 1', { exact: true }).fill('01/01/2026');
    await page.getByLabel('Valor da parcela 1', { exact: true }).fill('1.000,00');
    await page.getByRole('button', { name: 'Salvar e calcular', exact: true }).click();
    await expect(page).toHaveURL(/\/app\/calculos\/[^/]+\/memoria$/);
    await expect(page.getByRole('heading', { name: 'Memória de cálculo', exact: true })).toBeVisible();
    await expect(page.getByText('R$ 1.091,00', { exact: true }).last()).toBeVisible();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Baixar PDF', exact: true }).click(),
    ]);
    expect(download.suggestedFilename()).toContain('.pdf');
    await page.getByRole('button', { name: 'Editar cálculo', exact: true }).click();
    await page.getByRole('button', { name: 'Duplicar', exact: true }).click();
    await expect(page.getByLabel('Descrição', { exact: true })).toHaveValue(`${name} (cópia)`);
    await page.getByLabel('Descrição', { exact: true }).fill(`${name} editado`);
    await page.getByRole('button', { name: 'Salvar rascunho', exact: true }).click();
    await page.reload();
    await expect(page.getByLabel('Descrição', { exact: true })).toHaveValue(`${name} editado`);
  });
  test('layout móvel e acessibilidade do formulário', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/app/calculos/novo');
    await expect(page.getByRole('heading', { name: 'Novo cálculo', exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const results = await new AxeBuilder({ page })
      .include('.calc-module')
      .withTags(['wcag2a', 'wcag2aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });
});
test.describe('Índices no painel', () => {
  test.use({ storageState: async ({}, use) => use(await sessionFile(fixture.admin)) });
  test('mostra séries, cobertura e histórico', async ({ page }) => {
    await page.goto('/superadmin/integrations/indices');
    await expect(page.getByRole('heading', { name: 'Índices dos cálculos', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Atualizar todas', exact: true })).toBeVisible();
    await expect(page.getByRole('cell', { name: 'Taxa Legal', exact: true })).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Histórico de sincronizações', exact: true }),
    ).toBeVisible();
  });
});
