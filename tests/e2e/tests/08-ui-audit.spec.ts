import { openPageSearch } from './search-helpers';
import { login } from './ui-helpers';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { writeFileSync } from 'node:fs';

test.describe.configure({ mode: 'parallel' });

test.skip(process.env.ORVYA_DEV_E2E !== '1', 'Auditoria explícita da instalação de desenvolvimento.');

const office = [
  'workspace',
  'workspace/lists',
  'calendar',
  'crm',
  'workflows',
  'workflows/new',
  'contacts',
  'contacts/new',
  'matters',
  'matters/new',
  'matters/history',
  'consultations',
  'documents',
  'documents/templates',
  'publications',
  'publications/settings',
  'financial/entries',
  'financial/cash-flow',
  'financial/bills',
  'financial/settings',
  'billing/honoraries',
  'billing/expenses',
  'dashboards/overview',
  'dashboards/strategic',
  'dashboards/personal',
  'dashboards/activities',
  'alerts',
  'profile/identification',
  'profile/notifications',
  'profile/calendar',
  'profile/security',
  'admin/access',
  'admin/office',
  'admin/teams',
  'admin/tables',
  'admin/security',
  'plan',
  'lawsuit-search/new',
  'lawsuit-search/results',
  'search?q=Silva',
  'integrations',
  'support',
].map((path) => `/app/${path}`);
// Painel reorganizado: as onze áreas do menu, as abas (`?tab=`) e as gavetas de criação (`?new=`/`?edit=`). Os detalhes
// de escritório, usuário, plano e fatura entram a partir dos primeiros registros da API.
const admin = [
  '',
  'accounts',
  'accounts?tab=users',
  'accounts?new=office',
  'support',
  'plans',
  'plans?tab=coupons',
  'plans?tab=addons',
  'plans?edit=new',
  'billing',
  'billing?tab=subscriptions',
  'billing?tab=dunning',
  'billing?tab=reconciliation',
  'billing?tab=reconciliation&section=items',
  'billing?tab=reconciliation&section=webhooks',
  'billing?tab=rules',
  'billing?tab=results',
  'features',
  'reviews',
  'reviews?tab=history',
  'reviews?tab=repository',
  'integrations',
  ...['asaas', 'office-charges', 'smtp', 'storage', 'google', 'anthropic', 'github', 'indices', 'whatsapp', 'whatsapp?tab=connection', 'whatsapp?tab=templates'].map((key) => `integrations/${key}`),
  ...['', '/cobertura', '/jusbr', '/datajud', '/djen', '/lista-diaria', '/2captcha', '/credenciais', '/tribunais/tjsp'].map((sub) => `integrations/courts${sub}`),
  'team',
  'activity',
  ...['general', 'communication', 'security', 'maintenance'].map((tab) => `settings?tab=${tab}`),
  'profile',
].map((path) => `/superadmin/${path}`);
const portal = ['/portal', '/portal/payments', '/portal/news', '/portal/profile'];

for (const [area, email, paths] of [
  ['escritório', 'coordenador@silva.demo', office],
  ['plataforma', 'superadmin@orvya.demo', admin],
  ['portal', 'cliente@silva.demo', portal],
] as const) {
  for (const width of [1366, 768, 390]) {
    test(`${area}: páginas e responsividade em ${width}px`, async ({ page }, info) => {
      test.setTimeout(600_000);
      const token = await login(page, email);
      await page.setViewportSize({ width, height: 900 });
      const errors: string[] = [];
      const results: { path: string; overflow: unknown; violations: unknown; typography: unknown[] }[] = [];
      page.on('pageerror', (error) => errors.push(`${page.url()}: ${error.message}`));
      const routes: string[] = [...paths];
      const firstId = async (endpoint: string) => {
        const response =
          endpoint === '/matters/search'
            ? await page.request.post('/api/v1/matters/search', {
                headers: { 'X-CSRF-Token': token },
                data: { limit: 1 },
              })
            : await page.request.get(`/api/v1${endpoint}`);
        expect(response.ok(), endpoint).toBe(true);
        const data = (await response.json()) as
          { items?: { id: string }[]; data?: { id: string }[] } | { id: string }[];
        return (Array.isArray(data) ? data : (data.items ?? data.data))?.[0]?.id;
      };
      if (area === 'escritório') {
        const contact = await firstId('/contacts?limit=1');
        const matter = await firstId('/matters/search');
        const consultation = await firstId('/consultations?limit=1');
        const workflow = await firstId('/workflows');
        expect(contact).toBeTruthy();
        expect(matter).toBeTruthy();
        expect(consultation).toBeTruthy();
        if (contact)
          routes.push(
            ...[
              'data',
              'documents',
              'consultations',
              'matters',
              'expenses',
              'honoraries',
              'notifications',
            ].map((tab) => `/app/contacts/${contact}/${tab}`),
            `/app/contacts/${contact}/edit`,
          );
        if (matter)
          routes.push(
            ...['summary', 'activities', 'history'].map((tab) => `/app/matters/${matter}?tab=${tab}`),
            `/app/matters/${matter}/values`,
            `/app/matters/${matter}/edit`,
          );
        if (consultation) routes.push(`/app/consultations/${consultation}`);
        if (workflow) routes.push(`/app/workflows/${workflow}`);
      } else if (area === 'plataforma') {
        const tenant = await firstId('/superadmin/tenants?pageSize=1');
        const user = await firstId('/superadmin/users?pageSize=1');
        const plan = await firstId('/superadmin/plans');
        const invoice = await firstId('/superadmin/invoices?pageSize=1');
        if (tenant)
          routes.push(
            ...['overview', 'members', 'plan', 'billing', 'integrations', 'activity', 'exports'].map(
              (tab) => `/superadmin/accounts/offices/${tenant}?tab=${tab}`,
            ),
          );
        if (user) routes.push(...['tenants', 'sessions', 'audit'].map((tab) => `/superadmin/accounts/users/${user}?tab=${tab}`));
        if (plan) routes.push(`/superadmin/plans?edit=${plan}`);
        if (invoice) routes.push(`/superadmin/billing/invoices/${invoice}`);
      } else {
        const matter = await firstId('/portal/matters');
        if (matter) routes.push(`/portal/matters/${matter}`);
      }
      for (const path of routes) {
        await page.goto(path, { waitUntil: 'domcontentloaded' });
        await expect(page.locator('main')).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        await expect(page.locator('main h1').first(), path).toBeVisible();
        await expect(page.locator('main h1').first(), path).not.toHaveText(/Página não encontrada/);
        // Aguarda apenas a leitura inicial; SSE e polling não impedem o teste.
        await page.waitForTimeout(400);
        const overflow = await page.evaluate(() => {
          if (document.documentElement.scrollWidth <= innerWidth + 1) return [];
          return [...document.querySelectorAll('main *')]
            .filter((el) => {
              const rect = el.getBoundingClientRect();
              return (
                rect.width > 0 && rect.right > innerWidth + 1 && !el.closest('pre, [data-horizontal-scroll]')
              );
            })
            .slice(0, 8)
            .map((el) => ({ tag: el.tagName, class: el.className, right: el.getBoundingClientRect().right }));
        });
        // Uma largura por área cobre contraste, semântica e nomes acessíveis em todas as páginas.
        const violations =
          width === 390
            ? (
                await new AxeBuilder({ page })
                  .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
                  .analyze()
              ).violations
                .filter((v) => v.impact === 'critical' || v.impact === 'serious')
                .map((v) => ({
                  id: v.id,
                  nodes: v.nodes.map((n) => ({ target: n.target, summary: n.failureSummary })),
                }))
            : [];
        const typography = await page.evaluate(() =>
          [...document.querySelectorAll('#root *')].flatMap((element) => {
            const style = getComputedStyle(element);
            // A vitrine da campanha (`bn-*`) tem tipografia própria, definida em packages/ui/promotions.
            const campaign = !!element.closest('[class*="bn-"]');
            const spaced = !campaign && !['normal', '0px'].includes(style.letterSpacing);
            const listHeading = !!element.closest('th, [role="columnheader"], [data-list-heading]');
            const invalidButton =
              !campaign &&
              element.matches('button, [role="button"], input[type="submit"], input[type="button"]') &&
              ((!listHeading && style.textTransform !== 'none') || !['400', '600'].includes(style.fontWeight));
            return spaced || invalidButton
              ? [
                  {
                    tag: element.tagName,
                    class: element.className,
                    letterSpacing: style.letterSpacing,
                    textTransform: style.textTransform,
                    fontWeight: style.fontWeight,
                  },
                ]
              : [];
          }),
        );
        results.push({ path, overflow, violations, typography });
        writeFileSync(info.outputPath('audit.json'), JSON.stringify({ errors, results }, null, 2));
        if (
          ['/app/workspace', '/app/matters', '/app/financial/entries', '/superadmin/', '/portal'].includes(
            path,
          )
        )
          await page.screenshot({
            path: info.outputPath(path.replace(/[^a-z0-9]+/gi, '-') + '.png'),
            fullPage: false,
          });
      }
      await info.attach(`auditoria-${area}-${width}.json`, {
        body: JSON.stringify({ errors, results }, null, 2),
        contentType: 'application/json',
      });
      expect.soft(errors).toEqual([]);
      expect
        .soft(
          results.filter((r) => r.typography.length),
          'tipografia dos botões e espaçamento entre letras',
        )
        .toEqual([]);
      expect
        .soft(
          results.filter((r) => (r.overflow as unknown[]).length),
          'overflow horizontal',
        )
        .toEqual([]);
      expect
        .soft(
          results.filter((r) => (r.violations as unknown[]).length),
          'acessibilidade',
        )
        .toEqual([]);
    });
  }
}

test('busca, filtro, erro recuperável e navegação móvel com teclado', async ({ page }) => {
  await login(page, 'coordenador@silva.demo');
  await page.goto('/app/contacts');
  await (await openPageSearch(page, 'Buscar contatos')).fill('sem-resultado-auditoria-ui');
  await expect(page.getByRole('heading', { name: /Nenhum contato/ })).toBeVisible();
  await page.getByRole('button', { name: 'Limpar filtros' }).click();
  await page.route('**/api/v1/contacts?**', (route) =>
    route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ message: 'Falha temporária', code: 'UNAVAILABLE' }),
    }),
  );
  await page.reload();
  await expect(page.getByRole('button', { name: 'Tentar novamente' })).toBeVisible({ timeout: 20_000 });
  await page.unroute('**/api/v1/contacts?**');
  await page.getByRole('button', { name: 'Tentar novamente' }).click();
  await expect(page.getByRole('table', { name: 'Contatos' })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  const menu = page.getByRole('button', { name: 'Abrir menu' });
  await menu.click();
  const close = page.getByRole('button', { name: 'Fechar menu' });
  await expect(close).toBeVisible();
  await expect.poll(() => page.getByRole('dialog').evaluate((drawer) => drawer.contains(document.activeElement))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(menu).toBeFocused();
  expect(await page.evaluate(() => document.body.style.overflow)).not.toBe('hidden');
});

test('contato: criar e editar pela interface, com limpeza do registro de teste', async ({ page }) => {
  const token = await login(page, 'coordenador@silva.demo');
  const name = `Auditoria UI ${Date.now()}`;
  let id: string | undefined;
  try {
    await page.goto('/app/contacts/new');
    await page.locator('#c-name').fill(name);
    await page.getByRole('button', { name: 'Salvar', exact: true }).click();
    await expect(page).toHaveURL(/\/app\/contacts\/[^/]+\/data$/);
    id = /\/contacts\/([^/]+)/.exec(new URL(page.url()).pathname)?.[1];
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
    await page.goto(`/app/contacts/${id}/edit`);
    await expect(page.locator('#c-name')).toHaveValue(name);
    await page.locator('#c-name').fill(`${name} atualizado`);
    await page.getByRole('button', { name: 'Salvar', exact: true }).click();
    await expect(page.getByRole('heading', { name: `${name} atualizado`, exact: true })).toBeVisible();
  } finally {
    if (id)
      expect(
        (await page.request.delete(`/api/v1/contacts/${id}`, { headers: { 'X-CSRF-Token': token } })).ok(),
      ).toBe(true);
  }
});

test('modais globais: foco, acessibilidade e fechamento sem gravação', async ({ page }) => {
  await login(page, 'coordenador@silva.demo');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/app/workspace');
  for (const item of ['Tarefa', 'Evento', 'Prazo', 'Audiência', 'Atendimento', 'Contato']) {
    await page.getByRole('banner').getByRole('button', { name: 'Adicionar', exact: true }).click();
    await page.getByRole('menuitem', { name: item, exact: true }).click();
    const dialog = page.getByRole('dialog').last();
    if (item === 'Contato') {
      await expect(page.locator('#c-name')).toBeVisible();
      await page.goto('/app/workspace');
      continue;
    }
    await expect(dialog).toBeVisible();
    const audit = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect
      .soft(
        audit.violations
          .filter((v) => v.impact === 'critical' || v.impact === 'serious')
          .map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) })),
        item,
      )
      .toEqual([]);
    expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
    await dialog.getByRole('button', { name: 'Fechar', exact: true }).click();
    await expect(dialog).not.toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  }
});

test('faturamento: formulários repetíveis cabem no celular', async ({ page }) => {
  test.setTimeout(120_000);
  await login(page, 'coordenador@silva.demo');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/app/billing/honoraries');
  for (const item of ['Honorário', 'Honorário com % no êxito', 'Despesa']) {
    await page.locator('main').getByRole('button', { name: 'Adicionar honorário', exact: true }).first().click();
    await page.getByRole('menuitem', { name: item, exact: true }).click();
    const dialog = page.getByRole('dialog').last();
    await expect(dialog).toBeVisible();
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), item).toBe(true);
    const audit = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect
      .soft(
        audit.violations
          .filter((v) => v.impact === 'critical' || v.impact === 'serious')
          .map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) })),
        item,
      )
      .toEqual([]);
    await dialog.getByRole('button', { name: 'Fechar', exact: true }).click();
  }
});
