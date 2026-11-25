import { expect, test, type Locator } from '@playwright/test';
import { themeColor } from './helpers';

test.skip(process.env.ORVYA_DEV_E2E !== '1', 'Validação explícita das cores no navegador.');

async function contrast(element: Locator) {
  return element.evaluate((node) => {
    const ctx = document.createElement('canvas').getContext('2d')!;
    const rgba = (color: string) => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
      return Array.from(ctx.getImageData(0, 0, 1, 1).data);
    };
    const over = (top: number[], bottom: number[]) => top.slice(0, 3).map((channel, i) => channel * top[3] / 255 + bottom[i] * (1 - top[3] / 255));
    const ancestors: Element[] = [];
    for (let current: Element | null = node; current; current = current.parentElement) ancestors.unshift(current);
    let background = [255, 255, 255];
    for (const ancestor of ancestors) background = over(rgba(getComputedStyle(ancestor).backgroundColor), background);
    const foreground = over(rgba(getComputedStyle(node).color), background);
    const luminance = (channels: number[]) => channels.map((channel) => {
      const value = channel / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    }).reduce((sum, value, i) => sum + value * [0.2126, 0.7152, 0.0722][i], 0);
    const a = luminance(foreground), b = luminance(background);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  });
}

async function hover(element: Locator) {
  await element.hover();
  await element.evaluate(async (node) => {
    await Promise.all(node.getAnimations().map((animation) => animation.finished.catch(() => undefined)));
  });
}

for (const theme of ['light', 'dark']) {
  test(`primária e textos mantêm contraste no tema ${theme}`, async ({ page }) => {
    await page.goto('/dev/styleguide');
    await expect(page.getByRole('heading', { name: 'Styleguide Orvya', exact: true })).toBeVisible({ timeout: 30_000 });
    await page.evaluate((theme) => document.documentElement.classList.toggle('dark', theme === 'dark'), theme);
    const primary = page.getByRole('button', { name: 'Adicionar primeira tarefa', exact: true });
    await expect(primary).toHaveCSS('background-color', await themeColor(page, '--identity-navy'));
    await expect(primary).toHaveCSS('border-top-width', '1px');
    await expect(primary).toHaveCSS('border-top-color', await themeColor(page, '--button-primary'));
    await expect(primary).toHaveCSS('color', await themeColor(page, '--identity-primary-foreground'));
    expect(await contrast(primary)).toBeGreaterThanOrEqual(4.5);
    await hover(primary);
    // Hover do Astrea: o mesmo azul a 80% de opacidade, que ainda passa de 4,5:1 com o texto branco sobre o fundo claro.
    await expect(primary).toHaveCSS('border-top-color', await themeColor(page, '--button-primary'));
    await expect(primary).toHaveCSS('opacity', '0.8');
    expect(await contrast(primary)).toBeGreaterThanOrEqual(4.5);
    const link = page.getByRole('button', { name: 'Salvar', exact: true });
    expect(await contrast(link)).toBeGreaterThanOrEqual(4.5);
    await hover(link);
    expect(await contrast(link)).toBeGreaterThanOrEqual(4.5);
    for (const badge of await page.locator('[data-slot="badge"], [data-slot="counter"]').all()) {
      expect(await contrast(badge)).toBeGreaterThanOrEqual(4.5);
    }
    const selectedDay = page.locator('button[data-selected-single="true"]').first();
    expect(await contrast(selectedDay)).toBeGreaterThanOrEqual(4.5);
    await hover(selectedDay);
    expect(await contrast(selectedDay)).toBeGreaterThanOrEqual(4.5);
    for (const background of ['background', 'card', 'muted', 'accent', 'popover']) {
      const probe = page.locator('#contrast-probe');
      await page.evaluate((background) => {
        document.getElementById('contrast-probe')?.remove();
        const node = document.createElement('a');
        node.id = 'contrast-probe';
        node.textContent = 'Texto de destaque';
        node.style.cssText = `color: var(--primary-text); background: var(--${background});`;
        document.body.append(node);
      }, background);
      expect(await contrast(probe), `Texto primário sobre ${background}`).toBeGreaterThanOrEqual(4.5);
      await probe.evaluate((node) => { (node as HTMLElement).style.color = 'var(--primary-text-hover)'; });
      expect(await contrast(probe), `Hover do texto primário sobre ${background}`).toBeGreaterThanOrEqual(4.5);
    }
    await page.locator('#contrast-probe').evaluate((node) => node.remove());
  });
}
