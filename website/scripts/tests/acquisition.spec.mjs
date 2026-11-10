import { test, expect } from '../../../../e2e/node_modules/@playwright/test/index.mjs';

async function acquisitionApi(page, initial = null) {
  const api = { state: initial, choices: [], fail: false };
  await page.route('**/api/v1/public/acquisition**', route => {
    if (route.request().url().endsWith('/csrf')) return route.fulfill({ json: { csrfToken: 'test-token' } });
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON();
      if (api.fail) return route.fulfill({ status: 503, json: {} });
      api.choices.push(body);
      api.state = { consent: body.consent, decided: body.decided ?? true };
    }
    return route.fulfill({ json: api.state });
  });
  await page.route('**/planos.json', route => route.fulfill({ json: [] }));
  return api;
}

async function appFixture(page) {
  await page.route('**/privacy-app-test', route => route.fulfill({ contentType: 'text/html', body: `<!doctype html><html lang="pt-BR"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Privacidade</title><link rel="stylesheet" href="/acquisition.css"><style>:root{--identity-primary-foreground:white;--identity-primary-950:#002336;--identity-primary-700:#005682;--identity-primary-text:#006599;--identity-font-family:system-ui}body{margin:0}</style><main><h1>Aplicativo</h1></main><script type="module">import { initializeAcquisition } from '/acquisition.js'; initializeAcquisition({surface:'app'});</script></html>` }));
  await page.goto('/privacy-app-test');
}

for (const choice of ['Recusar opcionais', 'Aceitar opcionais']) {
  test(`aplicativo: ${choice} remove o aviso e não deixa controle flutuante, inclusive ao recarregar`, async ({ page }) => {
    const api = await acquisitionApi(page);
    await appFixture(page);
    const panel = page.locator('#orvya-consent');
    await expect(panel).toBeVisible();
    await expect(panel.getByRole('switch')).toHaveCount(0);
    expect((await panel.boundingBox()).width).toBeLessThanOrEqual(360);
    await panel.getByRole('button', { name: choice, exact: true }).click();
    await expect(panel).toBeHidden();
    await expect(page.locator('.orvya-privacy-open')).toHaveCount(0);
    const allowed = choice === 'Aceitar opcionais';
    expect(api.state.consent).toEqual({ analytics: allowed, marketing: allowed });
    await page.reload();
    await expect.poll(() => api.choices.length).toBe(2);
    await expect(panel).toBeHidden();
    await expect(page.locator('.orvya-privacy-open')).toHaveCount(0);
  });
}

test('aplicativo: preferências independentes e reabertura por controle montado após a navegação', async ({ page }) => {
  const api = await acquisitionApi(page);
  await appFixture(page);
  const panel = page.locator('#orvya-consent');
  await panel.getByRole('button', { name: 'Personalizar', exact: true }).click();
  const analytics = panel.getByRole('switch', { name: /Análise do percurso/ });
  const marketing = panel.getByRole('switch', { name: /Marketing/ });
  await expect(analytics).not.toBeChecked();
  await expect(marketing).not.toBeChecked();
  await analytics.check();
  await panel.getByRole('button', { name: 'Salvar escolhas', exact: true }).click();
  await expect(panel).toBeHidden();
  expect(api.state.consent).toEqual({ analytics: true, marketing: false });
  await page.evaluate(() => {
    const trigger = document.createElement('button');
    trigger.dataset.cookieSettings = '';
    trigger.textContent = 'Preferências de privacidade';
    document.querySelector('main').append(trigger);
  });
  const trigger = page.getByRole('button', { name: 'Preferências de privacidade', exact: true });
  await trigger.click();
  await expect(analytics).toBeChecked();
  await expect(marketing).not.toBeChecked();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await panel.getByRole('button', { name: 'Recusar opcionais' }).click();
  await expect(panel).toBeHidden();
  expect(api.state.consent).toEqual({ analytics: false, marketing: false });
  await expect(trigger).toBeFocused();
});

test('falha ao salvar mantém o aviso aberto e permite nova tentativa', async ({ page }) => {
  const api = await acquisitionApi(page);
  api.fail = true;
  await appFixture(page);
  const panel = page.locator('#orvya-consent');
  await panel.getByRole('button', { name: 'Recusar opcionais' }).click();
  await expect(panel.getByRole('status')).toContainText('Tente novamente');
  await expect(panel).toBeVisible();
  expect(api.state).toBeNull();
  api.fail = false;
  await panel.getByRole('button', { name: 'Recusar opcionais' }).click();
  await expect(panel).toBeHidden();
});

test('website: banner tradicional e reabertura pelo rodapé', async ({ page }) => {
  const api = await acquisitionApi(page);
  await page.goto('/');
  const panel = page.locator('#orvya-consent');
  await expect(panel).toHaveAttribute('data-surface', 'website');
  await expect(panel).toBeVisible();
  expect((await panel.boundingBox()).width).toBeGreaterThan(1000);
  await panel.getByRole('button', { name: 'Recusar opcionais' }).click();
  await expect(panel).toBeHidden();
  await expect(page.locator('.orvya-privacy-open')).toBeVisible();
  await page.locator('footer [data-cookie-settings]').click();
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('switch', { name: /Marketing/ })).not.toBeChecked();
  await panel.getByRole('switch', { name: /Marketing/ }).check();
  await panel.getByRole('button', { name: 'Salvar escolhas' }).click();
  expect(api.state.consent).toEqual({ analytics: false, marketing: true });
});

test('aplicativo: consentimento existente não mostra aviso ou botão flutuante', async ({ page }) => {
  const api = await acquisitionApi(page, { consent: { analytics: true, marketing: false }, decided: true });
  await appFixture(page);
  await expect.poll(() => api.choices.length).toBe(1);
  await expect(page.locator('#orvya-consent')).toBeHidden();
  await expect(page.locator('.orvya-privacy-open')).toHaveCount(0);
});

for (const surface of ['app', 'website']) {
  test(`${surface}: cabe em telas pequenas sem rolagem horizontal`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await acquisitionApi(page);
    if (surface === 'app') await appFixture(page);
    else await page.goto('/');
    const panel = page.locator('#orvya-consent');
    await expect(panel).toBeVisible();
    expect((await panel.boundingBox()).height).toBeLessThan(260);
    await panel.getByRole('button', { name: 'Personalizar', exact: true }).click();
    const bounds = await panel.boundingBox();
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(320);
    expect(bounds.y).toBeGreaterThanOrEqual(0);
    expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await panel.getByRole('button', { name: 'Salvar escolhas' }).click();
    await expect(panel).toBeHidden();
  });
}
