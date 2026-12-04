import { expect, test } from '@playwright/test';
import { themeColor } from './helpers';

// Dados fictícios: estes cenários medem o CSS das páginas sem acessar a API real.
const session = {
  sessionKind: 'APP',
  user: { id: 'ui-user', name: 'Interface', email: 'ui@example.test', hasPhoto: false, platformRole: 'NONE', platformAreas: [] },
  tenant: { id: 'ui-office', name: 'Escritório', status: 'ACTIVE', readOnly: false, subscriptionStatus: 'ACTIVE', trialEndsAt: null, trialDaysLeft: null },
  membership: { userId: 'ui-user', profile: 'COORDINATOR', isAdmin: true, canAccessFinancial: true, canAccessHonoraries: true, teamIds: [] },
  memberships: [], impersonation: null, plan: null, features: {},
  preferences: { timezone: 'America/Sao_Paulo', notificationPrefs: {}, widgetsConfig: {}, icalToken: '' },
};
const now = '2026-11-07T12:00:00Z';
const result = (row: object) => ({ items: [row], total: 1, totalAll: 1, nextCursor: null, offset: 0, limit: 30 });

test('a tabela em cartões mantém seleção da página visível e só uma ordenação alcançável', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/dev/styleguide');
  const list = page.getByRole('region', { name: 'Contatos de exemplo' });
  const sort = list.getByRole('combobox', { name: 'Ordenar por' });
  await expect(sort).toBeVisible();
  await expect(list.locator('[data-table-sort]')).toBeHidden();
  await sort.selectOption('name: asc');
  await expect(list.locator('tbody tr').first()).toContainText('Construtora Horizonte');
  const all = list.getByRole('checkbox', { name: 'Selecionar todos desta página' });
  await sort.focus();
  await sort.press('Tab');
  await expect(all).toBeFocused();
  await expect(all).toBeInViewport();
  await expect(list.getByText('Selecionar todos desta página', { exact: true })).toBeVisible();
  await all.press('Space');
  await expect(list.getByRole('checkbox', { name: 'Selecionar Maria Souza' })).toBeChecked();
  await expect(list.getByRole('checkbox', { name: 'Selecionar Construtora Horizonte' })).toBeChecked();
});

for (const width of [390, 1366]) {
  for (const dark of [false, true]) {
    test(`filtros, hover e recuos compartilhados: ${width}px, tema ${dark ? 'escuro' : 'claro'}`, async ({ page }, info) => {
      await page.setViewportSize({ width, height: 900 });
      const errors: string[] = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.route('**/api/v1/**', route => {
        const path = new URL(route.request().url()).pathname.replace('/api/v1', '');
        const json = path === '/auth/me' ? session
          : path === '/calculations' ? result({ id: 'calc', description: 'Cálculo de exemplo', status: 'DRAFT', updateDate: now, grandTotalDisplay: null, matter: null, contact: null })
          : path === '/documents' ? result({ id: 'doc', kind: 'LINK', description: 'Documento de exemplo', url: 'https://example.test', matter: null, consultation: null, contact: null, responsibleId: 'ui-user', updatedAt: now, createdAt: now, canEdit: true })
          : path === '/contacts' ? result({ id: 'contact', kind: 'PERSON', isClient: true, name: 'Contato de exemplo', nickname: null, phones: [], emails: [], documents: {}, createdAt: now, notificationsCount: 0 })
          : path === '/honoraries' ? result({ id: 'hon', kind: 'FIXED', description: 'Honorário de exemplo', status: 'TO_BILL', dueDate: now, value: '100', responsibleId: 'ui-user', client: null, matter: null, consultation: null })
          : path === '/billing/summary' ? { honoraries: { count: 1, gross: '100', billedReceivedNet: '0', toBillNet: '100', toBillGross: '100' }, expenses: { count: 0, reimbursed: '0', toReimburse: '0' }, advances: { count: 0, advanced: '0', used: '0', balance: '0' } }
          : path === '/alerts/counts' ? { unread: 0 }
          : [];
        return route.fulfill({ json });
      });
      // Contatos usa a lista em cartões (padrão do Chatwoot), fora do contrato das tabelas.
      for (const route of ['/app/calculos', '/app/documents', '/app/financial/honoraries']) {
        await page.goto(route);
        await expect(page.locator('tbody tr td').first()).toBeVisible();
        await page.evaluate(value => document.documentElement.classList.toggle('dark', value), dark);
        const filters = page.locator('[data-variant="filter"], .page-toolbar [data-slot="native-select"]');
        expect(await filters.count()).toBeGreaterThan(0);
        for (const filter of await filters.all()) {
          await expect(filter).toHaveCSS('background-color', await themeColor(page, '--filter-background'));
        }
        const row = page.locator('tbody tr').first();
        const cells = row.locator('td');
        await expect(cells.first()).toHaveCSS('padding-left', '16px');
        await expect(cells.last()).toHaveCSS('padding-right', '16px');
        await row.hover();
        await expect(row).toHaveCSS('background-color', await themeColor(page, '--list-row-hover'));
        if (width > 1024) {
          await expect(page.locator('thead th').first()).toHaveCSS('padding-left', '16px');
          await expect(page.locator('thead th').last()).toHaveCSS('padding-right', '16px');
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
        await page.screenshot({ path: info.outputPath(`${route.split('/').at(-1)}.png`), fullPage: true });
      }
      expect(errors).toEqual([]);
    });
  }
}
