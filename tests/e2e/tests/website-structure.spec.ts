import { test, expect } from '@playwright/test';

// Estrutura do website: capa em slides, blocos ligados à rolagem e comportamento em cada largura.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('orvya.website.privacy.v1', JSON.stringify({ version: 1, acknowledgedAt: Date.now() })));
});

// Sem o catálogo a campanha não é confirmada: a capa começa no slide principal.
const withoutCampaign = (page: import('@playwright/test').Page) => page.route('**/planos.json', route => route.abort());

test('capa: uma h1 visível, pontos, pausa e troca sem foco em slide oculto', async ({ page }) => {
  await withoutCampaign(page);
  await page.goto('/');
  const dots = page.locator('[data-hero-dots] button');
  await expect(dots).toHaveCount(3);
  await expect(page.locator('h1:visible')).toHaveCount(1);
  await expect(page.locator('h1:visible')).toHaveText('Uma gestão jurídica à altura do seu escritório.');
  await dots.nth(1).click();
  await expect(dots.nth(1)).toHaveAttribute('aria-current', 'true');
  await expect(page.locator('.home-slide.is-active .hero-title')).toContainText('Uma rotina jurídica.');
  await expect(page.locator('.home-slide').first()).toHaveAttribute('inert', '');
  const toggle = page.locator('[data-hero-toggle]');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(toggle).toHaveAttribute('aria-label', 'Retomar troca automática');
});

test('capa: a campanha válida entra como primeiro slide', async ({ page }) => {
  const prices = { value: '100.00', promoValue: '50.00', promoEndsAt: '2026-12-01T03:00:00.000Z' };
  await page.route('**/planos.json', route => route.fulfill({ json: [{ code: 'A', name: 'A', prices: { YEARLY: prices, MONTHLY: { ...prices, promoValue: '80.00' } } }] }));
  await page.clock.setFixedTime(new Date('2026-11-10T12:00:00-03:00'));
  await page.goto('/');
  await expect(page.locator('.bn-hero')).toBeVisible();
  await expect(page.locator('[data-hero-dots] button')).toHaveCount(4);
  await expect(page.locator('[data-hero-dots] button').first()).toHaveAttribute('aria-current', 'true');
  await expect(page.locator('h1:visible')).toHaveCount(1);
});

test('cabeçalho: transparente no topo, sólido ao rolar e em duas linhas', async ({ page }) => {
  await withoutCampaign(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/plataforma');
  const header = page.locator('.site-header');
  await expect(header).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  const brand = await page.locator('.brand').boundingBox();
  const nav = await page.locator('.desktop-nav').boundingBox();
  expect(nav!.y).toBeGreaterThan(brand!.y);
  await page.evaluate(() => window.scrollTo({ top: 400, behavior: 'instant' }));
  await expect(header).toHaveClass(/is-scrolled/);
  await expect(header).toHaveCSS('background-color', 'rgb(0, 35, 54)');
});

test('etapas fixas e camadas acompanham a rolagem', async ({ page }) => {
  await withoutCampaign(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const section = page.locator('[data-pin]');
  const scrollTo = (ratio: number) => section.evaluate((element, value) => {
    const box = element.getBoundingClientRect();
    window.scrollTo({ top: scrollY + box.top + (box.height - innerHeight) * value, behavior: 'instant' });
  }, ratio);
  await scrollTo(.1);
  await expect(page.locator('[data-pin-block].is-active')).toContainText('Cada caso com todo o seu contexto.');
  await scrollTo(.5);
  await expect(page.locator('[data-pin-block].is-active')).toContainText('O trabalho segue.');
  await scrollTo(.95);
  await expect(page.locator('[data-pin-block].is-active')).toContainText('Uma visão mais clara para decidir.');
  const layers = page.locator('[data-layers]');
  await layers.evaluate(element => window.scrollTo({ top: scrollY + element.getBoundingClientRect().top + (element.getBoundingClientRect().height - innerHeight) * .9, behavior: 'instant' }));
  await expect(layers.locator('.word').last()).toHaveClass(/is-lit/);
});

test('sem movimento, as etapas viram conteúdo comum e a capa não troca sozinha', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await withoutCampaign(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await expect(page.locator('[data-pin-block]').nth(2)).toHaveCSS('opacity', '1');
  await expect(page.locator('[data-hero-toggle]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.word').last()).toHaveClass(/is-lit/);
});

test('azulejos viram com foco e a necessidade escolhida atualiza os cartões', async ({ page }) => {
  await withoutCampaign(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const tile = page.locator('a.flip-card').first();
  await tile.focus();
  await expect.poll(() => tile.locator('.flip-inner').evaluate(element => getComputedStyle(element).transform)).not.toBe('none');
  await page.locator('#need-select').selectOption('gestao');
  await expect(page.locator('#need-results .segment-card')).toHaveCount(2);
  await expect(page.locator('#need-results')).toContainText('Financeiro e honorários');
});

test('celular: menu em acordeão e barra fixa com o contato', async ({ page }) => {
  await withoutCampaign(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.locator('.mobile-cta-bar')).toBeVisible();
  await expect(page.locator('a.whatsapp-float')).toBeHidden();
  await page.getByRole('button', { name: 'Abrir menu', exact: true }).click();
  const menu = page.getByRole('dialog', { name: 'Menu principal', exact: true });
  const resources = menu.getByRole('button', { name: 'Recursos', exact: true });
  await resources.click();
  await expect(resources).toHaveAttribute('aria-expanded', 'true');
  await expect(menu.getByRole('link', { name: 'Agenda e atividades', exact: true })).toBeVisible();
  await menu.getByRole('button', { name: 'Soluções', exact: true }).click();
  await expect(resources).toHaveAttribute('aria-expanded', 'false');
  await expect(menu.getByRole('link', { name: 'Advocacia individual', exact: true })).toBeVisible();
});

test('rodapé sem o contato verde e sem o botão da plataforma', async ({ page }) => {
  await page.goto('/');
  const footer = page.locator('footer.footer');
  await expect(footer.getByRole('link', { name: 'Fale com a equipe' })).toHaveCount(0);
  await expect(footer.getByRole('link', { name: 'Conheça a plataforma' })).toHaveCount(0);
  await expect(footer.locator('.button')).toHaveCount(0);
  await expect(footer.getByRole('link', { name: 'Central de ajuda' })).toBeVisible();
});

test('contato leva à página de e-mail do suporte, sem chat', async ({ page }) => {
  await page.goto('/sobre');
  await page.locator('.page-hero a[href="/contato"]').first().click();
  await expect(page).toHaveURL(/\/contato$/);
  await expect(page.locator('a[href^="mailto:suporte@orvya.net"]').first()).toBeVisible();
  await expect(page.locator('[data-chat-open], #chat-panel, .chat-launcher')).toHaveCount(0);
});
