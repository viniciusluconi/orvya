import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

// Somente o website estático; não autentica nem altera dados do aplicativo.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('orvya.website.privacy.v1', JSON.stringify({ version: 1, acknowledgedAt: Date.now() })));
});
test('central: categorias, busca sem acentos, URL compartilhável e recuperação da busca vazia', async ({ page }) => {
  await page.goto('/ajuda');
  await expect(page.locator('.help-category')).toHaveCount(8);
  const search = page.getByRole('searchbox', { name: 'Pesquisar tutoriais' });
  await search.fill('publicacoes');
  await expect(page.locator('[data-help-result]:visible').first()).toContainText('publicações');
  await expect(page).toHaveURL(/q=publicacoes/);
  await page.reload();
  await expect(search).toHaveValue('publicacoes');
  await expect(page.locator('#help-results')).toBeVisible();
  await search.fill('nenhuma-funcao-com-este-nome');
  await expect(page.getByRole('heading', { name: 'Nenhum tutorial encontrado' })).toBeVisible();
  await expect(page.locator('#help-collections')).toBeVisible();
  await page.getByRole('button', { name: 'Ver todos os tutoriais' }).click();
  await expect(search).toBeFocused();
  await expect(page.locator('#help-overview')).toBeVisible();
  await expect(page).toHaveURL(/\/ajuda$/);
});

test('busca trata a consulta como texto e combina palavras', async ({ page }) => {
  await page.goto('/ajuda?q=%3Cimg%20src%3Dx%20onerror%3Dalert(1)%3E');
  await expect(page.getByRole('heading', { name: 'Nenhum tutorial encontrado' })).toBeVisible();
  expect(await page.locator('#help-search-status img').count()).toBe(0);
  await page.getByRole('searchbox', { name: 'Pesquisar tutoriais' }).fill('tarefa responsável');
  await expect(page.locator('[data-help-result]:visible').filter({ hasText: 'Criar uma tarefa e definir o responsável' })).toBeVisible();
});

test('todos os tutoriais têm passos, imagem real servida como imagem e links relacionados', async ({ page, request }) => {
  test.setTimeout(180_000);
  const routes = await (await request.get('/routes.json')).json() as { path: string }[];
  const tutorials = routes.filter(route => route.path.startsWith('/ajuda/'));
  expect(tutorials.length).toBe(24);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  for (const route of tutorials) {
    await page.goto(route.path);
    await expect(page.locator('h1')).toHaveCount(1);
    expect(await page.locator('.help-steps li').count()).toBeGreaterThanOrEqual(5);
    expect(await page.locator('.help-stage').count()).toBeGreaterThanOrEqual(2);
    await expect(page.locator('.help-questions details')).toHaveCount(2);
    const numbers = await page.locator('.help-steps').evaluateAll(lists => lists.map(list => Number(list.getAttribute('start'))));
    expect(numbers[0]).toBe(1);
    await expect(page.locator('.help-sidebar a[aria-current="page"]')).toHaveCount(1);
    await expect(page.locator('.help-related .help-article-row').first()).toBeVisible();
    const images = page.locator('.help-screenshot img');
    for (const image of await images.all()) {
      await image.scrollIntoViewIfNeeded();
      await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBe(1440);
      const response = await request.get((await image.getAttribute('src'))!);
      expect(response.headers()['content-type']).toBe('image/webp');
    }
  }
  expect(errors).toEqual([]);
});

test('imagem amplia pelo teclado e devolve o foco ao fechar', async ({ page }) => {
  await page.goto('/ajuda/criar-tarefa');
  const trigger = page.locator('[data-help-image]').first();
  await trigger.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Tela do aplicativo ampliada' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Fechar imagem ampliada' })).toBeFocused();
  await expect(dialog.locator('[data-help-image-position]')).toHaveText('Tela 1 de 2');
  const first = await dialog.locator('img').getAttribute('src');
  await page.keyboard.press('ArrowRight');
  await expect(dialog.locator('[data-help-image-position]')).toHaveText('Tela 2 de 2');
  expect(await dialog.locator('img').getAttribute('src')).not.toBe(first);
  await dialog.getByRole('button', { name: 'Tela anterior' }).click();
  await expect(dialog.locator('[data-help-image-position]')).toHaveText('Tela 1 de 2');
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(trigger).toBeFocused();
});

for (const width of [320, 390, 768, 1440]) {
  test(`leitura e pesquisa sem rolagem horizontal em ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    for (const path of ['/ajuda', '/ajuda/criar-tarefa']) {
      await page.goto(path);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      const violations = (await new AxeBuilder({ page }).include('.help-center').analyze()).violations;
      expect(violations.map(item => ({ id: item.id, nodes: item.nodes.map(node => node.target) }))).toEqual([]);
      await page.screenshot({ path: info.outputPath(`${path === '/ajuda' ? 'central' : 'tutorial'}-${width}.png`), fullPage: true });
    }
    if (width < 768) {
      await page.getByRole('button', { name: 'Abrir menu', exact: true }).click();
      await expect(page.getByRole('dialog', { name: 'Menu principal', exact: true }).getByRole('link', { name: /Central de ajuda/ })).toBeVisible();
    }
  });
}


test('caminhos de aprendizado e busca nas soluções das dúvidas', async ({ page }) => {
  await page.goto('/ajuda');
  await expect(page.locator('.help-journey')).toHaveCount(3);
  await page.getByRole('searchbox', { name: 'Pesquisar tutoriais' }).fill('rejeitados');
  await expect(page.locator('[data-help-result]:visible').filter({ hasText: 'Importar contatos por planilha' })).toBeVisible();
  await page.goto('/ajuda/importar-contatos');
  const question = page.locator('.help-questions details').last();
  await question.locator('summary').click();
  await expect(question.locator('.faq-answer')).toContainText('reimporte somente');
});
