import { expect, test } from '@playwright/test';

test('contadores mantêm altura e fonte, ampliando a largura conforme os dígitos', async ({ page }) => {
  await page.goto('/dev/styleguide');
  await page.evaluate(() => document.fonts.ready);
  const counters = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Abas, chips e badges', exact: true }) }).locator('[data-slot="counter"]');
  await expect(counters).toHaveCount(4);
  const widths: number[] = [];
  for (const counter of await counters.all()) {
    await expect(counter).toHaveCSS('height', '16px');
    await expect(counter).toHaveCSS('font-size', '11px');
    widths.push((await counter.boundingBox())!.width);
    expect(await counter.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  }
  expect(widths[0]).toBe(16);
  expect(widths[2]).toBeGreaterThan(widths[0]);
  expect(widths[3]).toBeGreaterThan(widths[2]);
  await expect(counters.last()).toHaveAttribute('aria-label', '128');
});

for (const width of [320, 1366]) {
  test(`linha das abas permanece visível ao selecionar e rolar em ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/dev/styleguide');
    const first = page.getByRole('tab', { name: 'Resumo', exact: true });
    const last = page.getByRole('tab', { name: 'Histórico', exact: true });
    const lineIsVisible = (tab: typeof first) => tab.evaluate((element) => {
      const line = getComputedStyle(element, '::after');
      const tabBox = element.getBoundingClientRect();
      const listBox = element.closest('[data-slot="tabs-list"]')!.getBoundingClientRect();
      const bottom = tabBox.bottom - parseFloat(line.bottom);
      return line.opacity === '1' && parseFloat(line.height) === 4 &&
        bottom <= listBox.bottom && bottom - 4 >= listBox.top;
    });
    await expect(first).toHaveAttribute('aria-selected', 'true');
    await expect.poll(() => lineIsVisible(first)).toBe(true);
    await last.click();
    await expect(last).toHaveAttribute('aria-selected', 'true');
    await expect.poll(() => lineIsVisible(last)).toBe(true);
    await expect.poll(() => first.evaluate((element) => getComputedStyle(element, '::after').opacity)).toBe('0');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}
