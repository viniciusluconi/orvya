import { openPageSearch } from './search-helpers';
import { expect, test } from '@playwright/test';
import { login } from './ui-helpers';

test.skip(process.env.ORVYA_DEV_E2E !== '1', 'Auditoria explícita contra dados fictícios.');
for (const width of [1366, 768, 390]) {
  test(`processos: busca, filtros e alinhamento em ${width}px`, async ({ page }, info) => {
    await login(page);
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/app/matters');
    const search = page.getByRole('search', { name: 'Pesquisar processos', exact: true });
    const input = await openPageSearch(page, 'Pesquisar processos');
    await expect(input).toBeVisible();
    expect(await search.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    expect(
      await search.getByRole('button').evaluateAll((buttons) =>
        buttons.every((button) => {
          const style = getComputedStyle(button);
          return style.alignItems === 'center';
        }),
      ),
    ).toBe(true);
    await input.fill('auditoria-sem-processo-encontrado');
    await expect(page.getByRole('heading', { name: /Nenhum processo/ })).toBeVisible();
    await search.getByRole('button', { name: 'Limpar busca', exact: true }).click();
    await expect(input).toHaveValue('');
    const advanced = search.getByRole('button', { name: 'Filtros avançados', exact: true });
    const inputBox = await input.boundingBox();
    const filterBox = await advanced.boundingBox();
    expect(inputBox).not.toBeNull();
    expect(filterBox).not.toBeNull();
    expect(
      // Os filtros ficam antes da busca (ou em outra linha, no celular), sem sobrepor o campo.
      filterBox!.x + filterBox!.width <= inputBox!.x || filterBox!.y + filterBox!.height <= inputBox!.y || filterBox!.y >= inputBox!.y + inputBox!.height,
    ).toBe(true);
    await advanced.click();
    await expect(advanced).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Escape');
    await expect(advanced).toHaveAttribute('aria-expanded', 'false');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    await page.screenshot({ path: info.outputPath(`pesquisa-processos-${width}.png`) });
  });
}
