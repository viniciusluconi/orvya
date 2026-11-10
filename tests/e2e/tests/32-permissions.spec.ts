import { test, expect, api, createContact, createMatter, sessionFile, U, uid } from './20-helpers';

test.use({ storageState: async ({}, use) => use(await sessionFile(U.colaborador)) });

test('sem acesso a honorários, menus de contato, processo e atendimento ocultam ações financeiras', async ({ page }) => {
  const a = api(page);
  const suffix = uid();
  const contact = await createContact(a, `Contato sem financeiro ${suffix}`);
  const matter = await createMatter(a, `Processo sem financeiro ${suffix}`, contact.id);
  const consultation = await a.post<{ id: string }>('/consultations', { subject: `Atendimento sem financeiro ${suffix}`, clientIds: [contact.id], noteHtml: '<p>Registro inicial</p>' });
  for (const path of [`/app/contacts/${contact.id}`, `/app/matters/${matter.id}`, `/app/consultations/${consultation.id}`]) {
    await page.goto(path);
    await page.locator('main').getByRole('button', { name: /^Adicionar ao (?:contato|processo|atendimento)$/ }).first().click();
    await expect(page.getByRole('menu')).toBeVisible();
    await expect(page.getByRole('menuitem', { name: /^(Honorário|Honorário com % no êxito|Despesa)$/ })).toHaveCount(0);
    await page.keyboard.press('Escape');
  }
});
