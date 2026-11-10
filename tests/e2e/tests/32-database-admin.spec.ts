import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

// Dados fictícios e API inteiramente interceptada: não altera a instalação visitada.
const session = {
  sessionKind: 'APP', user: { id: 'review-admin', name: 'Administrador', email: 'admin@example.test', hasPhoto: false, platformRole: 'SUPER_ADMIN', platformAreas: ['CLIENTS', 'BILLING', 'PLATFORM', 'OPERATIONS'], isPrimarySuperAdmin: true },
  tenant: null, membership: null, memberships: [], impersonation: null, plan: null, features: {},
  preferences: { timezone: 'America/Sao_Paulo', notificationPrefs: {}, widgetsConfig: {}, helpTipsSeen: [], onboardingState: {}, icalToken: '' },
};
const database = {
  current: { name: 'Produção principal', host: 'orvya-principal.example.sa-east-1.rds.amazonaws.com', port: 5432, database: 'orvya', engine: 'RDS_POSTGRES', sslMode: 'require', connectionId: null },
  connections: [{ id: 'destination', name: 'Novo banco em São Paulo', engine: 'RDS_POSTGRES', host: 'orvya-novo.example.sa-east-1.rds.amazonaws.com', port: 5432, database: 'orvya', sslMode: 'verify-full', appUser: 'orvya_app', adminUser: 'orvya_admin', ownerUser: 'owner', hasAppPassword: true, hasAdminPassword: true, hasOwnerPassword: true, hasCaCertificate: true, active: false, updatedAt: '2026-11-01T12:00:00Z', lastTest: null }],
  operation: null, capabilities: { persistentControl: true, canTransfer: true, canCopy: true, reason: null },
};

for (const width of [1366, 390]) {
  test(`Banco de dados: navegação, confirmação e acessibilidade em ${width}px`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.setViewportSize({ width, height: 900 });
    await page.route('**/api/v1/**', route => route.fulfill({ json: route.request().url().includes('/auth/me') ? session : database }));
    await page.goto('/superadmin/database');
    await expect(page.getByRole('heading', { name: 'Banco de dados', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Banco em uso', exact: true })).toBeVisible();
    const primaryBackground = await page.getByRole('button', { name: 'Adicionar conexão' }).evaluate(button => getComputedStyle(button).backgroundColor);
    expect(primaryBackground).not.toBe('rgba(0, 0, 0, 0)');
    expect(primaryBackground).not.toBe('transparent');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: `../.dev/database-review/database-${width}.png`, fullPage: true });
    const accessibility = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
    expect(accessibility.violations).toEqual([]);
    if (width < 1024) await page.getByRole('button', { name: 'Abrir menu' }).click();
    const nav = page.getByRole('navigation', { name: 'Menu do Super Admin' });
    await nav.getByRole('textbox', { name: 'Encontrar opção no painel' }).fill('RDS');
    await expect(nav.getByRole('link', { name: 'Banco de dados', exact: true })).toBeVisible();
    await expect(nav.getByText('Operação técnica', { exact: true })).toBeVisible();
    if (width < 1024) await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Migrar ou usar este banco' }).click();
    const dialog = page.getByRole('dialog');
    const confirm = dialog.getByRole('button', { name: 'Iniciar transferência' });
    await expect(confirm).toBeDisabled();
    await dialog.getByRole('textbox', { name: 'Digite Novo banco em São Paulo para confirmar o destino' }).fill('Novo banco em São Paulo');
    await expect(confirm).toBeDisabled();
    await dialog.getByRole('checkbox').check();
    await expect(confirm).toBeEnabled();
    // A análise de contraste só vale depois que o botão termina a transição de habilitado.
    await expect(confirm).toHaveCSS('opacity', '1');
    const dialogAccessibility = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
    expect(dialogAccessibility.violations).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect(errors).toEqual([]);
  });
}
