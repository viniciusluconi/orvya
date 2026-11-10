import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { test, expect, api, createContact, createMatter, sessionFile, U, uid } from './20-helpers';

async function scan(page: Page, name: string) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const violations = r.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious');
  const fmt = (vs: typeof r.violations) => vs.map((v) => `${v.id} (${v.nodes.length}): ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`).join('\n');
  expect(violations, `${name} — violações críticas ou sérias:\n${fmt(violations)}`).toEqual([]);
}

// Acessibilidade (axe): 0 violações "critical" ou "serious" nas telas principais do grupo.
test.describe('Acessibilidade (axe)', () => {
  test.describe.configure({ timeout: 120_000 });
  test.use({ storageState: async ({}, use) => use(await sessionFile(U.coord)) });

  test('lista de processos', async ({ page }) => {
    await page.goto('/app/matters');
    await expect(page.getByRole('heading', { name: 'Processos' })).toBeVisible();
    // O contador só aparece com busca ou filtro ativos; a análise espera as linhas carregarem.
    await expect(page.locator('tbody tr').first()).toBeVisible();
    await scan(page, 'Processos (lista)');
  });

  test('detalhe do processo', async ({ page }) => {
    const sfx = uid();
    const a = api(page);
    const c = await createContact(a, `Cliente A11y ${sfx}`);
    const m = await createMatter(a, `Processo A11y ${sfx}`, c.id);
    await page.goto(`/app/matters/${m.id}`);
    // O título do processo vem do cliente principal.
    await expect(page.getByRole('heading', { level: 1, name: `Cliente A11y ${sfx}` })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Dados processuais' })).toBeVisible();
    await scan(page, 'Processo (detalhe)');
  });

  test('lista de contatos', async ({ page }) => {
    await page.goto('/app/contacts');
    await expect(page.getByRole('heading', { name: 'Contatos' })).toBeVisible();
    await expect(page.locator('tbody tr').first()).toBeVisible();
    await scan(page, 'Contatos (lista)');
  });

  test('financeiro — lançamentos', async ({ page }) => {
    await page.goto('/app/financial/entries');
    await expect(page.getByRole('heading', { name: 'Financeiro' })).toBeVisible();
    await expect(page.getByLabel('Buscar lançamentos')).toBeVisible();
    await expect(page.locator('tbody tr').first()).toBeVisible();
    await scan(page, 'Financeiro (lançamentos)');
  });
});
