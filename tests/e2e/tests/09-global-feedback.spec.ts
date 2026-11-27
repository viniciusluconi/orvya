import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { activityTitle, api, spDate } from './10-helpers';

test.skip(
  process.env.ORVYA_DEV_E2E !== '1',
  'Verificação do Design System na instalação de desenvolvimento.',
);

for (const width of [390, 1366]) {
  test(`feedback global: tooltips, quatro toasts e contraste em ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/dev/styleguide');
    const trigger = page.getByRole('button', { name: 'Tooltip', exact: true });
    await trigger.scrollIntoViewIfNeeded();
    await trigger.hover();
    const tooltip = page.getByRole('tooltip');
    await expect(tooltip).toBeVisible();
    // Aparência do TooltipContent do shadcn: fundo da dica (--tooltip, Marinho no tema claro) e texto background.
    await expect(tooltip).toHaveAttribute('data-slot', 'tooltip-content');
    await expect(tooltip).toHaveCSS('font-weight', '300');
    const colors = await tooltip.evaluate((element) => {
      const style = getComputedStyle(element);
      return [style.backgroundColor, style.color];
    });
    expect(colors[0]).not.toMatch(/,\s*0\)$/);
    expect(colors[0]).not.toBe(colors[1]);
    const bounds = await tooltip.boundingBox();
    expect(bounds).toBeTruthy();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
    await tooltip.hover();
    await expect(tooltip).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(tooltip).not.toBeVisible();
    await trigger.focus();
    await expect(tooltip).toBeVisible();
    await expect(trigger).toHaveAttribute('aria-describedby', (await tooltip.getAttribute('id')) ?? '');
    await page.keyboard.press('Escape');

    // Sonner (D-23) anuncia pela região "Notificações" (aria-live) e não atribui papel a cada item.
    await expect(page.getByRole('region', { name: /Notificações/ })).toHaveAttribute('aria-live', 'polite');
    const types = { sucesso: 'success', erro: 'error', alerta: 'warning', info: 'info' } as const;
    for (const tone of ['sucesso', 'erro', 'alerta', 'info'] as const) {
      await page.getByRole('button', { name: `Toast ${tone}`, exact: true }).click();
      const toast = page.locator(`[data-sonner-toast][data-type="${types[tone]}"]`)
        .filter({ has: page.getByRole('button', { name: 'Fechar aviso' }) });
      await expect(toast).toBeVisible();
      await toast.hover();
      // Cada tom tem ícone próprio.
      await expect(toast.locator('svg').first()).toBeVisible();
      const centers = await toast.evaluate((element) =>
        // O botão Fechar do Sonner fica no canto do toast (padrão do preset); ícone e texto devem alinhar.
        [...element.children].filter((child) => !child.hasAttribute('data-close-button')).map((child) => {
          const bounds = child.getBoundingClientRect();
          return bounds.top + bounds.height / 2;
        }),
      );
      expect(Math.max(...centers) - Math.min(...centers)).toBeLessThanOrEqual(1);
      const audit = await new AxeBuilder({ page })
        .include('[data-sonner-toast]')
        .withTags(['wcag2aa'])
        .analyze();
      expect(audit.violations).toEqual([]);
      const close = toast.getByRole('button', { name: 'Fechar aviso' });
      await close.click();
      await expect(toast).not.toBeVisible();
    }
  });
}

test('workspace: toast no canto inferior direito do preset e Concluídas sem caixa alta', async ({ page }) => {
  const { login } = await import('./ui-helpers');
  await login(page);
  const ctx = page.context();
  // Lista própria com uma tarefa concluída e outra aberta: o grupo Concluídas não depende da primeira página da base.
  const me = await api(ctx, 'GET', '/auth/me');
  const stamp = Date.now();
  const taskListId = (await api(ctx, 'POST', '/task-lists', { name: `Feedback ${stamp}` })).id as string;
  const createTask = async (title: string) => (await api(ctx, 'POST', '/activities', { ...(await activityTitle(ctx, 'TASK', title)), responsibleId: me.user.id, priority: 0, dueDate: spDate(0), taskListId })).id as string;
  const doneId = await createTask(`Feedback concluída ${stamp}`);
  const openId = await createTask(`Feedback aberta ${stamp}`);
  await api(ctx, 'POST', `/activities/${doneId}/complete`, {});
  await page.route('**/api/v1/activities/*/complete', (route) => route.fulfill({ json: {} }));
  await page.goto(`/app/workspace?list=${taskListId}`);
  // Largura da Sidebar do shadcn (SIDEBAR_WIDTH = 16rem); os 220 px eram da camada anterior ao preset (D-23).
  await expect(page.locator('#main-navigation')).toHaveCSS('width', '255px');
  await expect(page.locator('body')).toHaveCSS('font-weight', '300');
  expect(await page.evaluate(() => [...document.querySelectorAll('body *')].filter((element) => element.getClientRects().length && !['400', '600'].includes(getComputedStyle(element).fontWeight)).map((element) => `${element.tagName.toLowerCase()}:${getComputedStyle(element).fontWeight}`))).toEqual([]);
  const done = page.getByRole('button', { name: /^Concluídas/ }).first();
  await expect(done).toHaveCSS('text-transform', 'none');
  const complete = page.getByRole('button', { name: 'Concluir tarefa', exact: true }).first();
  await complete.locator('xpath=ancestor::li').hover();
  await complete.click();
  await page.getByRole('dialog', { name: 'Concluir tarefa', exact: true }).getByRole('button', { name: 'Concluir', exact: true }).click();
  const toast = page.locator('[data-sonner-toast]').filter({ has: page.getByRole('button', { name: 'Fechar aviso' }) });
  await expect(toast).toBeVisible();
  await toast.hover();
  // Posição padrão do Toaster do preset (D-23 removeu o deslocamento "abaixo do cabeçalho"): canto inferior direito,
  // sem cobrir o cabeçalho nem extrapolar a tela.
  const geometry = await toast.evaluate((element) => {
    const bounds = element.getBoundingClientRect();
    const header = document.querySelector('header')!.getBoundingClientRect();
    return { belowHeader: bounds.top >= header.bottom, inside: bounds.left >= 0 && bounds.right <= innerWidth && bounds.bottom <= innerHeight,
      y: element.getAttribute('data-y-position'), x: element.getAttribute('data-x-position') };
  });
  expect(geometry).toEqual({ belowHeader: true, inside: true, y: 'bottom', x: 'right' });
  const toastElement = await toast.elementHandle();
  await toast.getByRole('button', { name: 'Fechar aviso' }).click();
  await expect.poll(() => toastElement!.evaluate((element) => element.closest('[data-sonner-toast]')?.getAttribute('data-removed') ?? 'true')).toBe('true');
  await expect.poll(() => toastElement!.evaluate((element) => element.isConnected)).toBe(false);
  for (const id of [doneId, openId]) await api(ctx, 'DELETE', `/activities/${id}`);
  await api(ctx, 'DELETE', `/task-lists/${taskListId}`);
});
