import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { as, BASE, expectNoHScroll, U } from './30-helpers';

// Responsivo (375px e 768px) e acessibilidade (axe: nenhuma violação "critical") — login, Área de trabalho,
// administração do escritório e Painel do Super Admin.

const VIEWPORTS = [
  { width: 375, height: 812 },
  { width: 768, height: 1024 },
];

async function expectDrawer(page: Page, navName: string) {
  const nav = page.getByRole('navigation', { name: navName });
  const burger = page.getByRole('button', { name: 'Abrir menu' });
  await expect(burger).toBeVisible();
  await expect(nav).not.toBeInViewport({ ratio: 0.5 });
  await burger.click();
  await expect(nav).toBeInViewport({ ratio: 0.5 });
  await expectNoHScroll(page);
}

for (const vp of VIEWPORTS) {
  test.describe(`responsivo ${vp.width}px`, () => {
    test(`login sem rolagem horizontal (${vp.width}px)`, async ({ browser }) => {
      const ctx = await browser.newContext({ baseURL: BASE, viewport: vp, locale: 'pt-BR' });
      const page = await ctx.newPage();
      await page.goto('/login');
      await expect(page.getByLabel('E-mail')).toBeVisible();
      await expect(page.getByRole('button', { name: /entrar/i })).toBeInViewport();
      await expectNoHScroll(page);
      await ctx.close();
    });

    test(`Área de trabalho: sem rolagem horizontal e menu vira drawer (${vp.width}px)`, async ({ browser }) => {
      const s = await as(browser, U.silva, undefined, { viewport: vp });
      await s.page.goto('/app/workspace');
      await expect(s.page.getByRole('banner')).toBeVisible();
      await s.page.waitForLoadState('networkidle');
      await expectNoHScroll(s.page);
      await expectDrawer(s.page, 'Menu principal');
      await s.ctx.close();
    });

    test(`dashboard do Super Admin: sem rolagem horizontal e menu vira drawer (${vp.width}px)`, async ({ browser }) => {
      const s = await as(browser, U.sa, undefined, { viewport: vp });
      await s.page.goto('/superadmin');
      await expect(s.page.getByRole('heading', { level: 1, name: 'Painel' })).toBeVisible();
      await s.page.waitForLoadState('networkidle');
      await expectNoHScroll(s.page);
      await expectDrawer(s.page, 'Menu do Super Admin');
      await s.ctx.close();
    });
  });
}

async function axe(page: Page) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const critical = r.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious');
  const summary = critical.map((v) => `${v.id}: ${v.help} → ${v.nodes.map((n) => n.target.join(' ')).slice(0, 5).join(' | ')}`);
  expect(summary, 'violações serious/critical').toEqual([]);
}

test('a11y: login sem violações critical', async ({ browser }) => {
  const ctx = await browser.newContext({ baseURL: BASE, locale: 'pt-BR' });
  const page = await ctx.newPage();
  await page.goto('/login');
  await expect(page.getByLabel('E-mail')).toBeVisible();
  await axe(page);
  await ctx.close();
});

test('a11y: configurações do escritório sem violações critical', async ({ browser }) => {
  const s = await as(browser, U.silva);
  for (const tab of ['access', 'office']) {
    await s.page.goto(`/app/config/${tab}`);
    await expect(s.page.getByRole('heading', { name: 'Configurações' })).toBeVisible();
    await s.page.waitForLoadState('networkidle');
    await axe(s.page);
  }
  await s.ctx.close();
});

test('a11y: dashboard do Super Admin sem violações critical', async ({ browser }) => {
  const s = await as(browser, U.sa);
  await s.page.goto('/superadmin');
  await expect(s.page.getByRole('heading', { level: 1, name: 'Painel' })).toBeVisible();
  await s.page.waitForLoadState('networkidle');
  await axe(s.page);
  await s.ctx.close();
});
