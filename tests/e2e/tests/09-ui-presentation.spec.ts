import { expect, test } from '@playwright/test';
import { themeColor } from './helpers';
import { login } from './ui-helpers';

test.skip(process.env.ORVYA_DEV_E2E !== '1', 'Auditoria explícita contra dados fictícios.');

test('cabeçalho, indicador de alertas e seletor compacto', async ({ page }, info) => {
  await login(page);
  await page.route('**/api/v1/alerts/counts', (route) => route.fulfill({ json: { unread: 7 } }));
  await page.goto('/app/matters/new?type=LAWSUIT');
  const banner = page.getByRole('banner');
  const add = banner.getByRole('button', { name: /^adicionar$/i });
  // Adicionar é o botão primário das páginas, com o texto sem caixa alta e a seta do menu: 38 px de altura, 8 px de raio.
  await expect(add).toHaveText('Adicionar');
  await expect(add).toHaveCSS('text-transform', 'none');
  await expect(add.locator('[data-slot="button-label"]')).toHaveCSS('transform', 'none');
  await expect(add.locator('[data-symbol="angle-down"]')).toBeVisible();
  await expect(add).toHaveCSS('height', '38px');
  await expect(add).toHaveCSS('border-radius', '8px');
  await expect(add).toHaveCSS('background-color', await themeColor(page, '--button-primary'));
  // Pesquisa do cabeçalho com o raio padrão dos campos.
  const searchFrame = banner.getByRole('search', { name: 'Pesquisa global' }).locator('[data-field-frame]');
  await expect(searchFrame).toHaveCSS('border-radius', '8px');
  // Sem recuo próprio no quadro (desde 28/11/2026): a lupa fica a 12 px da borda, como nas buscas das páginas.
  for (const edge of ['padding-left', 'padding-right']) await expect(searchFrame).toHaveCSS(edge, '0px');
  await expect(searchFrame.locator('[data-slot="input-group-addon"]').first()).toHaveCSS('padding-left', '12px');
  await expect(banner.getByRole('button', { name: 'Resultados de buscas', exact: true })).toHaveCSS('border-radius', /^(9999|3\.3\d+e\+07)px$/);
  for (const name of ['Business intelligence', 'Administração', 'Configurações']) {
    await expect(banner.getByRole('button', { name, exact: true })).toHaveCount(0);
  }
  await expect(banner.getByRole('button', { name: 'Comentários', exact: true })).toHaveCount(0);
  await expect(banner.getByRole('button', { name: /^Alertas/ })).toHaveCount(0);
  // O contador dos dias do calendário fica sobre o sino, e o total também aparece no nome acessível.
  const alerts = banner.getByRole('button', { name: /^Notificações/ });
  await expect(alerts).toHaveAccessibleName('Notificações 7 não lidas');
  const indicator = alerts.locator('[data-slot="notifications-dot"]');
  await expect(indicator).toBeVisible();
  await expect(indicator.locator('[data-slot="counter"]')).toHaveText('7');
  await expect(indicator.locator('[data-slot="counter"]')).toHaveCSS('background-color', await themeColor(page, '--identity-danger'));
  await page.goto('/app/contacts');
  await page.screenshot({ path: info.outputPath('padroes-interface.png') });
});
