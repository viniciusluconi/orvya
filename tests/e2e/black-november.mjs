// Verificação independente, com relógio e APIs controlados; não altera dados do aplicativo.
// BN_WEBSITE_URL=http://127.0.0.1:4175 BN_APP_URL=http://127.0.0.1:5175 node e2e/black-november.mjs
import { chromium, expect } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
const site = process.env.BN_WEBSITE_URL || 'http://127.0.0.1:4175';
const app = process.env.BN_APP_URL || 'http://127.0.0.1:5175';
const output = '/tmp/orvya-black-november';
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.clock.install({ time: new Date('2026-11-04T12:00:00-03:00') });
  await page.goto(site);
  await page.getByRole('button', { name: 'Entendi', exact: true }).first().click();
  for (const width of [320, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    await expect(page.locator('.bn-hero')).toBeVisible();
    await expect(page.locator('h1:visible')).toHaveCount(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(await page.locator('.bn-portrait').evaluate(img => img.complete && img.naturalWidth > 0)).toBe(true);
  }
  expect((await page.locator('.bn-strip').boundingBox()).height).toBe(60);
  await page.getByRole('button', { name: 'Pausar animações' }).click();
  expect(await page.locator('.bn-orbit').first().evaluate(el => getComputedStyle(el).animationPlayState)).toBe('paused');
  await page.screenshot({ path: `${output}/website-desktop.png` });
  await page.getByRole('button', { name: 'Fechar promoção Black November' }).click();
  await page.reload();
  await expect(page.locator('.bn-strip')).toBeHidden();
  await expect(page.locator('.bn-hero')).toBeVisible();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(await page.locator('.bn-orbit').first().evaluate(el => getComputedStyle(el).animationName)).toBe('none');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: `${output}/website-mobile.png`, fullPage: false });
  await page.clock.setSystemTime(new Date('2026-12-01T02:59:59Z'));
  await page.clock.runFor(1000);
  await expect(page.locator('.bn-hero')).toBeHidden();
  await expect(page.locator('[data-bn-fallback]')).toBeVisible();
  await expect(page.locator('h1:visible')).toHaveCount(1);
  await page.reload();
  await expect(page.locator('.bn-hero')).toBeHidden();

  await page.route('**/api/v1/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/auth/me')) return route.fulfill({ status: 401, json: { error: { code: 'UNAUTHORIZED', message: 'Entre para continuar' } } });
    return route.fulfill({ json: path.endsWith('/install/status') ? { completed: true } : { signupEnabled: true, googleLoginEnabled: false } });
  });
  await page.clock.setSystemTime(new Date('2026-11-04T12:00:00-03:00'));
  await page.goto(`${app}/login`);
  for (const width of [320, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.locator('#email')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await expect(page.locator(width < 1024 ? '.bn-login-mobile' : '.bn-login')).toBeVisible();
  }
  await page.screenshot({ path: `${output}/login-desktop.png` });
  await page.clock.setSystemTime(new Date('2026-12-01T03:00:00Z'));
  await page.clock.runFor(1000);
  await expect(page.locator('.bn-login')).toHaveCount(0);
  await expect(page.locator('#email')).toBeVisible();
  expect(errors).toEqual([]);
  console.log('Black November: responsividade, imagem, fechamento, animações, acessibilidade de movimento e expiração verificados.');
} finally { await browser.close(); }
