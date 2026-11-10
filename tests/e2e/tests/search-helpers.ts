import { expect, type Page } from '@playwright/test';

/** Abre a pesquisa pelo hover sem alterar o termo ou o filtro aplicado. */
export async function openPageSearch(page: Page, label: string) {
  const search = page.locator('[data-slot="expandable-search"]').filter({
    has: page.locator(`input[aria-label=${JSON.stringify(label)}]`),
  });
  await search.hover();
  const input = search.locator('input');
  await expect(input).toBeVisible();
  return input;
}
