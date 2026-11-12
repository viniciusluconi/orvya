import { expect, type Page } from '@playwright/test';

/** Localiza o campo de busca da página (sempre visível, com 240 px) sem alterar o termo ou o filtro aplicado. */
export async function openPageSearch(page: Page, label: string) {
  const input = page.locator('[data-slot="search-box"]').locator(`input[aria-label=${JSON.stringify(label)}]`);
  await expect(input).toBeVisible();
  return input;
}
