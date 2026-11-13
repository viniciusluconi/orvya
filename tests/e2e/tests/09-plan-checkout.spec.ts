import { expect, test } from '@playwright/test';
import { as, pageTab, U, type Api } from './30-helpers';
import { auditA11y } from './a11y';

test.skip(
  process.env.ORVYA_DEV_E2E !== '1',
  'Executar somente em uma instalação de desenvolvimento com pagamentos simulados.',
);

const brl = (value: number) => value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\s/u, ' ');

/** Preço anual vigente do Profissional no catálogo: a promoção cadastrada vale até `promoEndsAt`, então o valor não é fixo. */
async function profissionalYearly(api: Api) {
  const plans: { code: string; prices: Record<string, { value: string; promoValue: string | null; promoEndsAt: string | null }> }[] = await api.json('/plans');
  const price = plans.find((plan) => plan.code === 'PROFISSIONAL')!.prices.YEARLY;
  const list = Number(price.value);
  const promo = price.promoValue != null && (!price.promoEndsAt || Date.parse(price.promoEndsAt) > Date.now()) ? Number(price.promoValue) : list;
  return { total: brl(promo), savings: brl(list - promo), promotion: promo < list };
}

test('planos e checkout responsivos, com valores reais do catálogo e sem overflow', async ({
  browser,
}, info) => {
  const owner = await as(browser, U.oliveira);
  try {
    const subscription = await owner.api.json('/subscription');
    expect(subscription.mode).toBe('SIMULATED');
    const yearly = await profissionalYearly(owner.api);
    for (const width of [1366, 768, 375]) {
      await owner.page.setViewportSize({ width, height: 900 });
      await owner.page.goto('/app/plan');
      const profissional = owner.page.getByRole('article', { name: 'Plano Profissional', exact: true });
      await expect(profissional).toBeVisible();
      await owner.page.getByRole('button', { name: /^Anual/ }).click();
      await expect(profissional.getByText(`${yearly.total} cobrados por ano`)).toBeVisible();
      if (yearly.promotion) await expect(profissional.getByText(`${yearly.savings} de economia por ano`)).toBeVisible();
      expect(await owner.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await owner.page.evaluate(() => document.fonts.ready);
      await owner.page.screenshot({ path: info.outputPath(`planos-${width}.png`) });
      await profissional.getByRole('link', { name: 'Contratar', exact: true }).click();
      await expect(owner.page).toHaveURL(/\/app\/plan\/checkout\?plan=PROFISSIONAL&cycle=YEARLY/);
      await expect(owner.page.getByRole('button', { name: /^Pagar R\$/ })).toBeEnabled();
      await expect(
        owner.page.getByLabel('Resumo do pedido').getByText(yearly.total, { exact: true }).first(),
      ).toBeVisible();
      await expect(owner.page.getByRole('dialog')).toHaveCount(0);
      expect(await owner.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await owner.page.evaluate(() => window.scrollTo(0, 0));
      await owner.page.screenshot({ path: info.outputPath(`checkout-${width}.png`), fullPage: true });
      const a11y = await auditA11y(owner.page, info, `checkout-${width}`);
      expect(a11y.unexpected).toEqual([]);
    }
  } finally {
    await owner.ctx.close();
  }
});

test('validação, cartão digitado no Orvya e proteção dos dados ao sair do checkout', async ({ browser }) => {
  const owner = await as(browser, U.oliveira);
  const page = owner.page;
  let submissions = 0;
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/v1/subscription/checkout') submissions++;
  });
  try {
    await page.goto('/app/plan/checkout?plan=PROFISSIONAL&cycle=MONTHLY');
    const pay = page.getByRole('button', { name: /^Pagar R\$/ });
    await expect(pay).toBeEnabled();
    // Dados de cobrança completos aparecem resumidos; "Alterar" abre os campos.
    const edit = page.getByRole('button', { name: 'Alterar', exact: true });
    if (await edit.isVisible()) await edit.click();
    await page.locator('#co-doc').fill('11111111111');
    await pay.click();
    await expect(page.locator('#co-doc')).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByText('CPF/CNPJ inválido.', { exact: true })).toBeVisible();
    expect(submissions).toBe(0);
    // O cartão é digitado aqui (sem página externa) e segue direto para o Asaas.
    await page.getByRole('radio', { name: 'Cartão de crédito', exact: true }).check();
    const number = page.locator('input[autocomplete="cc-number"]');
    await expect(number).toHaveCount(1);
    await expect(page.getByText(/Os dados do cartão seguem por conexão segura direto para o Asaas/)).toBeVisible();
    await expect(page.getByRole('list', { name: 'Bandeiras aceitas', exact: true })).toBeVisible();
    await number.fill('4539656048392220');
    await expect(number).toHaveValue('4539 6560 4839 2220');
    await page.getByRole('link', { name: 'Voltar aos planos', exact: true }).click();
    const dialog = page
      .getByRole('alertdialog')
      .or(page.getByRole('dialog'))
      .filter({ hasText: 'Descartar alterações?' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Continuar editando', exact: true }).click();
    await expect(page).toHaveURL(/\/plan\/checkout/);
    await expect(page.getByRole('radio', { name: 'Cartão de crédito', exact: true })).toBeChecked();
    expect(submissions).toBe(0);
  } finally {
    await owner.ctx.close();
  }
});

test('falha na prévia bloqueia a contratação e permite recuperar os valores', async ({ browser }) => {
  const owner = await as(browser, U.oliveira);
  try {
    await owner.page.route('**/api/v1/subscription/checkout/preview', (route) =>
      route.fulfill({
        status: 503,
        json: { error: { code: 'UPSTREAM_ERROR', message: 'Provedor temporariamente indisponível.' } },
      }),
    );
    await owner.page.goto('/app/plan/checkout?plan=PROFISSIONAL&cycle=MONTHLY');
    await expect(owner.page.getByText('Não foi possível confirmar os valores.')).toBeVisible();
    await expect(owner.page.getByRole('button', { name: /^Pagar/ })).toBeDisabled();
    await owner.page.unroute('**/api/v1/subscription/checkout/preview');
    await owner.page.getByRole('button', { name: 'Tentar novamente', exact: true }).click();
    await expect(owner.page.getByRole('button', { name: /^Pagar R\$/ })).toBeEnabled();
  } finally {
    await owner.ctx.close();
  }
});

test('contratação sem fatura imediata permanece pendente e impede envio duplicado', async ({ browser }) => {
  const owner = await as(browser, U.oliveira);
  let submissions = 0;
  try {
    const view = await owner.api.json('/subscription');
    expect(view.mode).toBe('SIMULATED');
    await owner.page.route('**/api/v1/subscription/checkout', async (route) => {
      submissions++;
      await new Promise((resolve) => setTimeout(resolve, 250));
      await route.fulfill({
        json: {
          subscription: { ...view.subscription, status: 'PENDING_PAYMENT', value: '439.00' },
          invoice: null,
          simulated: true,
        },
      });
    });
    await owner.page.goto('/app/plan/checkout?plan=PROFISSIONAL&cycle=MONTHLY');
    const edit = owner.page.getByRole('button', { name: 'Alterar', exact: true });
    if (await edit.isVisible()) await edit.click();
    await owner.page.locator('#co-name').fill('Escritório de teste');
    await owner.page.locator('#co-doc').fill('52998224725');
    await owner.page.locator('#co-email').fill('financeiro@exemplo.test');
    await owner.page.getByRole('radio', { name: 'Pix', exact: true }).check();
    const confirm = owner.page.getByRole('button', { name: /^Pagar R\$.* com Pix$/ });
    await expect(confirm).toBeEnabled();
    await confirm.evaluate((button: HTMLButtonElement) => {
      button.click();
      button.click();
    });
    await expect(owner.page.getByText(/A primeira fatura ainda está sendo preparada/)).toBeVisible();
    await expect(owner.page.getByRole('heading', { name: /^Pagamento (aprovado|confirmado)$/ })).toHaveCount(0);
    expect(submissions).toBe(1);
    expect(owner.page.url()).not.toContain('customer.');
  } finally {
    await owner.ctx.close();
  }
});

test('planos, assinaturas e faturas no painel administrativo usam os componentes compartilhados', async ({ browser }, info) => {
  const admin = await as(browser, U.sa);
  try {
    await admin.page.goto('/superadmin/plans');
    await admin.page.getByRole('button', { name: 'Ver página de planos', exact: true }).click();
    const preview = admin.page.getByRole('dialog', { name: 'Pré-visualização — Escolha o seu plano', exact: true });
    await expect(preview.getByRole('article', { name: 'Plano Profissional', exact: true })).toBeVisible();
    await preview.getByRole('button', { name: /^Anual/ }).click();
    await expect(preview.getByText(`${(await profissionalYearly(admin.api)).total} cobrados por ano`)).toBeVisible();
    await admin.page.screenshot({ path: info.outputPath('admin-planos.png') });
    await preview.getByRole('button', { name: 'Fechar', exact: true }).click();
    // Assinaturas e faturas são abas da página Cobranças (`?tab=`).
    for (const [route, label] of [['subscriptions', /^Assinaturas/], ['invoices', /^Faturas/]] as const) {
      await admin.page.goto(`/superadmin/billing?tab=${route}`);
      await expect(admin.page.getByRole('heading', { level: 1, name: 'Cobranças', exact: true })).toBeVisible();
      await expect(pageTab(admin.page, 'Cobranças', label)).toHaveAttribute('aria-selected', 'true');
      await expect(admin.page.getByRole('table').first()).toBeVisible();
      await admin.page.screenshot({ path: info.outputPath(`admin-${route}.png`) });
      await admin.page.setViewportSize({ width: 375, height: 900 });
      expect(await admin.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await admin.page.screenshot({ path: info.outputPath(`admin-${route}-375.png`) });
      await admin.page.setViewportSize({ width: 1366, height: 900 });
    }
  } finally { await admin.ctx.close(); }
});
