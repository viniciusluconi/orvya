import { expect, test } from '@playwright/test';
import { as, createTenant, deleteTenant, inTenant, U } from './30-helpers';

// F-20 (trial expirado): Super Admin encerra o trial → escritório fica somente leitura com banner e CTA de contratação.
test('F-20 trial expirado deixa o escritório somente leitura com banner de contratação', async ({ browser }) => {
  test.setTimeout(300_000);
  const sa = await as(browser, U.sa);
  const t = await createTenant(sa.api, browser, { prefix: 'E2E31 Trial', mode: 'TRIAL', trialDays: 10 });
  try {
    const owner = await inTenant(browser, t.users.owner.email, t.id);
    await owner.page.goto('/app/workspace');
    await expect(owner.page.getByText('restantes').first()).toBeVisible();

    const r = await sa.api.post(`/superadmin/tenants/${t.id}/trial-end`, { reason: 'teste E2E' });
    expect(r.status(), await r.text()).toBe(200);

    await owner.page.reload();
    await expect(owner.page.getByText('Escritório em modo somente leitura')).toBeVisible();
    await expect(owner.page.getByText(/período de teste terminou/i)).toBeVisible();
    const write = await owner.api.post('/contacts', { kind: 'PERSON', name: 'Não deve gravar' });
    expect(write.status()).toBe(403);
    expect((await write.json()).error.code).toBe('TENANT_READ_ONLY');
    await owner.page.getByRole('button', { name: 'Regularizar assinatura' }).click();
    await expect(owner.page).toHaveURL(/\/app\/plan/);
    await owner.ctx.close();
  } finally {
    await deleteTenant(sa.api, t).catch(() => undefined);
    await sa.ctx.close();
  }
});
