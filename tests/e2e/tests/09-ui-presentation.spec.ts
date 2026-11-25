import { expect, test } from '@playwright/test';
import { themeColor } from './helpers';
import { login } from './ui-helpers';

test.skip(process.env.ORVYA_DEV_E2E !== '1', 'Auditoria explícita contra dados fictícios.');

test('apresentação CRM e compatibilidade de links anteriores', async ({ page }) => {
  await login(page);
  await page.goto('/app/kanban?board=default#quadro');
  await expect(page).toHaveURL(/\/app\/crm\?board=default#quadro$/);
  await expect(page.getByRole('heading', { name: 'CRM', exact: true, level: 1 })).toBeVisible();
  const board = page.getByRole('tablist', { name: 'Quadros CRM', exact: true }).getByRole('tab', { name: 'CRM padrão', exact: true });
  await expect(board).toBeVisible();
  expect(await page.locator('main').innerText()).not.toMatch(/kanban/i);
  await page.getByRole('button', { name: 'Novo quadro CRM', exact: true }).click();
  const modal = page.getByRole('dialog', { name: 'Novo quadro CRM', exact: true });
  // O foco inicial do modal fica no painel, não no primeiro campo.
  await expect(modal.locator('[data-slot="modal-body"]')).toBeFocused();
  await expect(modal.getByRole('textbox', { name: /Nome do quadro CRM/ })).toBeVisible();
  expect(await modal.innerText()).not.toMatch(/kanban/i);
  await modal.getByRole('button', { name: 'Cancelar', exact: true }).click();
  await expect(modal).not.toBeVisible();
});

test('cabeçalho, indicador de alertas e seletor compacto', async ({ page }, info) => {
  await login(page);
  await page.route('**/api/v1/alerts/counts', (route) => route.fulfill({ json: { unread: 7 } }));
  await page.goto('/app/matters/new?type=LAWSUIT');
  const banner = page.getByRole('banner');
  const add = banner.getByRole('button', { name: 'Adicionar', exact: true });
  await expect(add).toHaveCSS('background-color', await themeColor(page, '--identity-deep'));
  // Adicionar e pesquisa do cabeçalho com o mesmo raio dos botões e campos das páginas (8 px).
  await expect(add).toHaveCSS('border-radius', '8px');
  const searchFrame = banner.getByRole('search', { name: 'Pesquisa global' }).locator('[data-field-frame]');
  await expect(searchFrame).toHaveCSS('border-radius', '8px');
  for (const edge of ['padding-left', 'padding-right']) {
    await expect(add).toHaveCSS(edge, '20px');
    await expect(searchFrame).toHaveCSS(edge, '8px');
  }
  await expect(banner.getByRole('button', { name: 'Resultados de buscas', exact: true })).toHaveCSS('border-radius', /^(9999|3\.3\d+e\+07)px$/);
  for (const name of ['Business intelligence', 'Administração', 'Configurações']) {
    await expect(banner.getByRole('button', { name, exact: true })).toHaveCount(0);
  }
  await expect(banner.getByRole('button', { name: 'Comentários', exact: true })).toHaveCount(0);
  await expect(banner.getByRole('button', { name: /^Alertas/ })).toHaveCount(0);
  // O ponto fica sobre o sino e o total aparece no nome acessível.
  const alerts = banner.getByRole('button', { name: /^Notificações/ });
  await expect(alerts).toHaveAccessibleName('Notificações 7 não lidas');
  const indicator = alerts.locator('[data-slot="notifications-dot"]');
  await expect(indicator).toBeVisible();
  await expect(indicator).toHaveCSS('background-color', await themeColor(page, '--primary'));
  await page.goto('/app/contacts');
  await page.screenshot({ path: info.outputPath('padroes-interface.png') });
});
