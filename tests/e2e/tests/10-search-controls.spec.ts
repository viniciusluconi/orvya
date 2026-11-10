import { expect, test } from '@playwright/test';

const me = {
  sessionKind: 'APP', user: { id: 'user', name: 'Maria Silva', email: 'search@example.test', hasPhoto: false, platformRole: 'NONE', platformAreas: [] },
  tenant: { id: 'tenant', name: 'Escritório', status: 'ACTIVE', readOnly: false, subscriptionStatus: 'ACTIVE', trialEndsAt: null, trialDaysLeft: null },
  membership: { userId: 'user', profile: 'COORDINATOR', isAdmin: true, canAccessFinancial: true, canAccessHonoraries: true, teamIds: [] },
  memberships: [], impersonation: null, plan: null, features: { lawsuitSearch: true },
  preferences: { timezone: 'America/Sao_Paulo', notificationPrefs: {}, widgetsConfig: {}, helpTipsSeen: [], onboardingState: {}, icalToken: '' },
};

for (const width of [390, 1366]) {
  test(`buscas: pausar, retomar e remover em todos os tipos em ${width}px`, async ({ page }, info) => {
    let records = [
      { id: 'cnj', mode: 'CNJ', cnjNumber: '00378425620258160021', cnjFormatted: '0037842-56.2025.8.16.0021', oabNumber: null, oabUf: null, sourceLabel: 'Automática pelo número' },
      { id: 'source', mode: 'MODALITY', cnjNumber: '00070822720258160021', cnjFormatted: '0007082-27.2025.8.16.0021', oabNumber: null, oabUf: null, sourceLabel: 'Tribunal escolhido' },
      { id: 'oab', mode: 'OAB_BATCH', cnjNumber: null, cnjFormatted: null, oabNumber: '123456', oabUf: 'PR', sourceLabel: 'DJEN · Todos os tribunais' },
    ].map((row) => ({ ...row, status: 'RUNNING', pausedAt: null as string | null, canManage: true, canPause: true, canResume: false,
      autoImport: false, autoImportPending: false, importedCount: 0, importableCount: 1, resultCount: 1, createdAt: '2026-11-04T12:00:00Z',
      court: null, matterId: null, matterTitle: null, resultNextCursor: null,
      result: [{ resultIndex: 0, cnjNumber: '00378425620258160021', cnjFormatted: '0037842-56.2025.8.16.0021', title: 'Resultado parcial preservado', importedMatterId: null }],
    }));
    const requests: string[] = [];
    await page.route('**/api/v1/**', (route) => {
      const url = new URL(route.request().url()), path = url.pathname.replace('/api/v1', ''), method = route.request().method();
      if (path === '/events/stream') return route.fulfill({ contentType: 'text/event-stream', body: '' });
      if (path === '/auth/csrf') return route.fulfill({ json: { csrfToken: 'synthetic-search' }, headers: { 'set-cookie': 'orvya_csrf=synthetic-search; Path=/; SameSite=Lax' } });
      if (path.startsWith('/lawsuit-monitors/')) {
        const [, , id, action] = path.split('/');
        if (method === 'POST') {
          requests.push(`${id}/${action}`);
          records = records.map((row) => row.id !== id ? row : { ...row, status: action === 'pause' ? 'PAUSED' : 'QUEUED', pausedAt: action === 'pause' ? '2026-11-04T12:30:00Z' : null, canPause: action !== 'pause', canResume: action === 'pause' });
        }
        if (method === 'DELETE') { requests.push(`${id}/remove`); records = records.filter((row) => row.id !== id); }
        if (path === '/lawsuit-monitors/welcome-oab') return route.fulfill({ json: { search: null } });
        return route.fulfill({ json: records.find((row) => row.id === id) ?? {} });
      }
      if (path === '/lawsuit-monitors') {
        const items = records.filter((row) => (url.searchParams.get('mode') === 'BATCH') === (row.mode === 'OAB_BATCH'));
        return route.fulfill({ json: { items, total: items.length, nextCursor: null } });
      }
      return route.fulfill({ json: path === '/auth/me' ? me : path === '/alerts/counts' ? { unread: 0, important: 0, byCategory: {} } : [] });
    });
    await page.setViewportSize({ width, height: 900 });
    for (const [id, tab] of [['cnj', 'individual'], ['source', 'individual'], ['oab', 'batch']]) {
      await page.goto(`/app/lawsuit-search/results?tab=${tab}&search=${id}`);
      const details = page.getByRole('dialog').filter({ has: page.getByRole('button', { name: 'Pausar busca', exact: true }) });
      await details.getByRole('button', { name: 'Pausar busca', exact: true }).click();
      const paused = page.getByRole('dialog').filter({ has: page.getByRole('button', { name: 'Retomar busca', exact: true }) });
      await expect(paused.getByText('Resultado parcial preservado', { exact: true })).toBeVisible();
      await expect(paused.getByText('Pausada', { exact: true })).toBeVisible();
      await expect(paused.getByRole('button', { name: 'Importar processo', exact: true })).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
      if (id === 'cnj') await page.screenshot({ path: info.outputPath(`paused-search-${width}.png`), fullPage: true });
      await paused.getByRole('button', { name: 'Retomar busca', exact: true }).click();
      const resumed = page.getByRole('dialog').filter({ has: page.getByRole('button', { name: 'Pausar busca', exact: true }) });
      await expect(resumed.getByText('Busca em andamento', { exact: true })).toBeVisible();
      await resumed.getByRole('button', { name: 'Remover busca', exact: true }).click();
      const confirmation = page.getByRole('dialog', { name: 'Remover busca?', exact: true });
      await expect(confirmation.getByText(/Processos já importados continuam cadastrados e monitorados/)).toBeVisible();
      await confirmation.getByRole('button', { name: 'Remover', exact: true }).click();
      await expect(page).not.toHaveURL(/search=/);
      expect(requests).toEqual(expect.arrayContaining([`${id}/pause`, `${id}/resume`, `${id}/remove`]));
    }
  });
}
