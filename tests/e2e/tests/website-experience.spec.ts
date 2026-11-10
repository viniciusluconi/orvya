import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const rememberNotice = async (page: import('@playwright/test').Page) => page.addInitScript(() => {
  localStorage.setItem('orvya.website.privacy.v1', JSON.stringify({ version: 1, acknowledgedAt: Date.now() }));
});

test('pesquisa horizontal sem sugestões, com resultados e fechamento pelo teclado', async ({ page }) => {
  await rememberNotice(page);
  await page.goto('/');
  const trigger = page.getByRole('button', { name: 'Pesquisar no site', exact: true }).first();
  await trigger.click();
  const field = page.getByRole('searchbox', { name: 'Pesquisar no site' });
  await expect(field).toBeFocused();
  await expect(field).not.toHaveAttribute('placeholder');
  await expect(page.locator('#search-results')).toBeHidden();
  await expect(page.locator('.search-suggestions,.search-panel-head,.search-footer')).toHaveCount(0);
  const box = await page.locator('#menu-search').boundingBox();
  expect(box!.width).toBeGreaterThan(800);
  // A faixa da campanha, quando ativa, fica acima do cabeçalho.
  const strip = page.locator('[data-bn-strip]:visible');
  const stripHeight = (await strip.count()) ? (await strip.boundingBox())?.height ?? 0 : 0;
  expect(box!.y).toBeLessThan(stripHeight + 30);
  await field.fill('assinatura');
  await expect(page.locator('.search-result').first()).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.locator('.search-result').first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('#menu-search')).toBeHidden();
  await expect(trigger).toBeFocused();
  expect(await page.evaluate(() => getComputedStyle(document.body).fontFamily)).toContain('DM Sans Variable');
});

test('dropdowns abrem por teclado, alternam e fecham fora do menu', async ({ page }) => {
  await rememberNotice(page);
  await page.goto('/');
  const trigger = page.getByRole('button', { name: 'Recursos', exact: true }).first();
  await trigger.focus();
  await page.keyboard.press('ArrowDown');
  const panel = page.locator('#menu-recursos');
  await expect(panel).toBeVisible();
  await expect(panel.locator('a').first()).toBeFocused();
  await expect(panel.locator('small').first()).toBeVisible();
  await page.keyboard.press('End');
  await expect(panel.locator('a').last()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await page.mouse.click(20, 700);
  await expect(panel).toBeHidden();
});

test('documentos legais completos, índice e links entre documentos', async ({ page }) => {
  await rememberNotice(page);
  await page.goto('/privacidade');
  await expect(page.locator('h1')).toHaveText('Política de Privacidade da Orvya');
  await expect(page.locator('.legal-document')).toContainText('Versão 2026-11-03');
  await expect(page.locator('.legal-document')).toContainText('69.553.603/0001-17');
  expect(await page.locator('.legal-toc nav a').count()).toBeGreaterThan(10);
  await page.locator('.legal-toc').getByRole('link', { name: 'Cookies deste website' }).click();
  await expect(page).toHaveURL(/#cookies-do-website$/);
  await expect(page.locator('#cookies-do-website')).toContainText('180 dias');
  await page.locator('.legal-next').getByRole('link', { name: 'Leia os Termos de Uso' }).click();
  await expect(page.locator('h1')).toHaveText('Termos de Uso da Orvya');
  await expect(page.locator('.legal-document')).toContainText('condições');
  await expect(page.locator('.footer-policies a')).toHaveCount(2);
});

test('aviso de cookies persiste, permite revisão e trata armazenamento inválido', async ({ page }) => {
  await page.goto('/');
  const notice = page.locator('.cookie-notice');
  await expect(notice).toBeVisible();
  await notice.getByRole('button', { name: 'Ver detalhes' }).click();
  const dialog = page.getByRole('dialog', { name: 'Cookies e armazenamento', exact: true });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Publicidade e análise');
  await expect(dialog).toContainText('Não utilizados');
  await dialog.getByRole('button', { name: 'Entendi', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(notice).toBeHidden();
  await page.reload();
  await expect(notice).toBeHidden();
  await page.locator('.footer-policies').getByRole('button', { name: 'Cookies', exact: true }).click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await page.evaluate(() => localStorage.setItem('orvya.website.privacy.v1', 'invalid-json'));
  await page.reload();
  await expect(notice).toBeVisible();
});

for (const width of [320, 768, 1440]) {
  test(`website: telas reais, navegação e acessibilidade em ${width}px`, async ({ page }, info) => {
    test.setTimeout(180_000);
    await rememberNotice(page);
    await page.setViewportSize({ width, height: 1000 });
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    for (const path of ['/', '/plataforma', '/recursos/processos', '/solucoes', '/seguranca', '/privacidade', '/termos']) {
      await page.goto(path);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), path).toBe(true);
      await expect(page.locator('.concept-art,img[src*="orvya-workflow"],img[src*="orvya-growth"],img[src*="orvya-cases"]')).toHaveCount(0);
      const violations = (await new AxeBuilder({ page }).analyze()).violations;
      expect(violations.map(item => ({ id: item.id, nodes: item.nodes.map(node => node.target) })), path).toEqual([]);
    }
    await page.goto('/');
    if (width < 1101) {
      await page.getByRole('button', { name: 'Abrir menu', exact: true }).click();
      await page.getByRole('dialog', { name: 'Menu principal', exact: true }).getByRole('button', { name: 'Recursos', exact: true }).click();
      await expect(page.getByRole('dialog', { name: 'Menu principal', exact: true }).getByRole('link', { name: 'Processos e publicações', exact: true })).toBeVisible();
      await page.keyboard.press('Escape');
    }
    await page.getByRole('button', { name: 'Pesquisar no site', exact: true }).first().click();
    await expect(page.getByRole('searchbox', { name: 'Pesquisar no site' })).toBeFocused();
    await page.getByRole('searchbox', { name: 'Pesquisar no site' }).fill('agenda');
    await expect(page.locator('.search-result').first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath(`pesquisa-${width}.png`) });
    expect(errors).toEqual([]);
  });
}
