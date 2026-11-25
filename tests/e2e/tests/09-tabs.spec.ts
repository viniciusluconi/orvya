import { expect, test } from '@playwright/test';
import { themeColor } from './helpers';

test('badges e contadores seguem o formato das notícias', async ({ page }) => {
  await page.goto('/dev/styleguide');
  await page.evaluate(() => document.fonts.ready);
  const section = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Abas, chips e badges', exact: true }) });
  const counterGroup = section.locator('[data-slot="counter"]');
  await expect(counterGroup).toHaveCount(4);
  const counters = await counterGroup.all();
  const widths: number[] = [];
  for (const badge of [section.getByText('Ativo', { exact: true }), ...counters]) {
    await expect(badge).toHaveCSS('font-size', '9px');
    await expect(badge).toHaveCSS('text-transform', 'uppercase');
    await expect(badge).toHaveCSS('border-radius', '4px');
    await expect(badge).toHaveCSS('outline-width', '1px');
    await expect(badge).toHaveCSS('outline-style', 'solid');
    await expect(badge).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  }
  for (const counter of counters) {
    widths.push((await counter.boundingBox())!.width);
    expect(await counter.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  }
  expect(widths[2]).toBeGreaterThan(widths[0]);
  expect(widths[3]).toBeGreaterThan(widths[2]);
  await expect(counterGroup.last()).toHaveAttribute('aria-label', '128');
});

for (const width of [320, 1366]) {
  test(`linha das abas permanece visível ao selecionar e rolar em ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/dev/styleguide');
    const first = page.getByRole('tab', { name: 'Resumo', exact: true });
    const last = page.getByRole('tab', { name: 'Histórico', exact: true });
    const list = page.getByRole('tablist').filter({ has: first });
    const line = await themeColor(page, '--border');
    const muted = await themeColor(page, '--muted-foreground');
    const hover = await themeColor(page, '--foreground');
    const indicator = await themeColor(page, '--identity-primary-400');
    // Como no Astrea, a aba atual tem o texto na cor do texto e só a borda inferior no azul.
    const active = hover;
    const transparent = 'rgba(0, 0, 0, 0)';
    // Texto de 16 px em regular, sem contorno nem fundo: Grafite em repouso e, na aba atual, a cor do texto e a borda
    // inferior de 4 px no azul 400, logo acima da linha de 1 px da barra.
    await expect(list).toHaveCSS('border-bottom-width', '1px');
    await expect(list).toHaveCSS('border-bottom-color', line);
    await expect(first).toHaveAttribute('aria-selected', 'true');
    for (const tab of [first, last]) {
      await expect(tab).toHaveCSS('border-top-width', '0px');
      await expect(tab).toHaveCSS('border-left-width', '0px');
      await expect(tab).toHaveCSS('border-right-width', '0px');
      await expect(tab).toHaveCSS('border-bottom-width', '4px');
      await expect(tab).toHaveCSS('background-color', transparent);
      await expect(tab).toHaveCSS('font-weight', '400');
      await expect(tab).toHaveCSS('font-size', '15px');
      await expect(tab).toHaveCSS('height', '44px');
    }
    await expect(first).toHaveCSS('color', active);
    await expect(first).toHaveCSS('border-bottom-color', indicator);
    await expect(last).toHaveCSS('color', muted);
    await expect(last).toHaveCSS('border-bottom-color', transparent);
    await last.hover();
    await expect(last).toHaveCSS('background-color', transparent);
    await expect(last).toHaveCSS('color', hover);
    await last.click();
    await expect(last).toHaveAttribute('aria-selected', 'true');
    await expect(last).toHaveCSS('color', active);
    await expect(last).toHaveCSS('border-bottom-color', indicator);
    await expect(last).toHaveCSS('background-color', transparent);
    await expect(first).toHaveCSS('color', muted);
    await expect(first).toHaveCSS('border-bottom-color', transparent);
    expect(await last.evaluate(element => {
      const list = element.closest('[role="tablist"]')!;
      const bounds = list.getBoundingClientRect();
      const tab = element.getBoundingClientRect();
      // A aba termina logo acima da linha de 1 px da barra, sem cobri-la.
      return tab.left >= bounds.left && tab.right <= bounds.right + 1 &&
        Math.abs(tab.bottom - (bounds.bottom - 1)) <= 0.5;
    })).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}
