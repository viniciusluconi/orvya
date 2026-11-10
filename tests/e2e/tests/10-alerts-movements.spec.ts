import { expect, test } from '@playwright/test';

// Somente respostas sintéticas: a verificação da interface não altera a instalação.
const me = {
  sessionKind: 'APP',
  user: { id: 'user', name: 'Maria Silva', email: 'alerts@example.test', hasPhoto: false, platformRole: 'NONE', platformAreas: [] },
  tenant: { id: 'tenant', name: 'Escritório', status: 'ACTIVE', readOnly: false, subscriptionStatus: 'ACTIVE', trialEndsAt: null, trialDaysLeft: null },
  membership: { userId: 'user', profile: 'COORDINATOR', isAdmin: true, canAccessFinancial: true, canAccessHonoraries: true, teamIds: [] },
  memberships: [], impersonation: null, plan: null, features: {},
  preferences: { timezone: 'America/Sao_Paulo', notificationPrefs: {}, widgetsConfig: {}, helpTipsSeen: [], onboardingState: {}, icalToken: '' },
};
const fullText = `Audiência agendada para 20/12/2026 às 14h30.\n${'Detalhes do andamento recebido pelo monitoramento. '.repeat(60)}\nÚltima linha do texto integral.`;

for (const width of [390, 1366]) {
  test(`notificações: processos separados e audiência com texto integral em ${width}px`, async ({ page }, info) => {
    let items = [
      { id: 'ordinary', title: '3 novos andamentos recebidos', body: 'Conclusos para despacho.', matter: { id: 'first', title: 'Processo de Maria', cnjNumber: '0000001-00.2026.8.16.0001' }, hearingSuggestions: [] },
      { id: 'hearing', title: 'Novo andamento recebido', body: fullText, matter: { id: 'first', title: 'Processo de Maria', cnjNumber: '0000001-00.2026.8.16.0001' }, hearingSuggestions: [{ event: 'SCHEDULED', action: 'CREATE', title: 'Audiência', movementId: 'hearing-movement', date: '2026-12-20', time: '14:30', previousDate: null, modality: null, location: null, courthouse: null, courtRoom: null, meetingUrl: null, activities: [], canApply: true }] },
      { id: 'second', title: '2 novos andamentos recebidos', body: 'Juntada de documento.', matter: { id: 'second', title: 'Processo de João', cnjNumber: null }, hearingSuggestions: [] },
    ].map((row) => ({ ...row, category: 'MOVEMENT', important: false, readAt: null as string | null, link: null, createdAt: '2026-11-04T12:00:00Z' }));
    await page.route('**/api/v1/**', (route) => {
      const path = new URL(route.request().url()).pathname.replace('/api/v1', '');
      if (path === '/events/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
      if (path === '/auth/csrf') return route.fulfill({ json: { csrfToken: 'synthetic-alerts' }, headers: { 'set-cookie': 'orvya_csrf=synthetic-alerts; Path=/; SameSite=Lax' } });
      if (path.startsWith('/alerts/') && route.request().method() === 'POST') {
        const [, , id, action] = path.split('/');
        items = items.map((row) => row.id === id ? { ...row, readAt: action === 'read' ? new Date().toISOString() : null } : row);
      }
      const unread = items.filter((row) => !row.readAt).length;
      return route.fulfill({ json: path === '/auth/me' ? me
        : path === '/alerts' ? { items, total: items.length, nextCursor: null }
        : path === '/alerts/counts' ? { unread, important: 0, byCategory: { MOVEMENT: unread } }
        : [] });
    });
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/app/alerts');
    const main = page.getByRole('main');
    const hearing = main.getByRole('listitem').filter({ hasText: 'Última linha do texto integral.' });
    await expect(hearing).toHaveCount(1);
    await expect(hearing.getByText(fullText, { exact: true })).toHaveText(fullText);
    await expect(hearing.getByRole('button', { name: /^Sugestão: Criar audiência/ })).toBeVisible();
    await expect(main.getByRole('listitem').filter({ hasText: '3 novos andamentos recebidos' })).toContainText('Processo de Maria');
    await expect(main.getByRole('listitem').filter({ hasText: '2 novos andamentos recebidos' })).toContainText('Processo de João');
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
    await hearing.hover({ position: { x: 120, y: 20 } });
    await hearing.getByRole('button', { name: 'Marcar como lida', exact: true }).click();
    await expect(hearing).not.toHaveAttribute('data-unread');
    await expect(main.locator('li[data-unread]')).toHaveCount(2);
    await page.screenshot({ path: info.outputPath(`movement-alerts-${width}.png`), fullPage: true });
  });
}
