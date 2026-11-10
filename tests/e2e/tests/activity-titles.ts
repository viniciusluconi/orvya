import { expect, type Locator, type Page } from '@playwright/test';

type TitleType = 'TASK' | 'EVENT' | 'DEADLINE' | 'HEARING';

export async function catalogTitle(client: { get: (path: string) => Promise<any>; post: (path: string, data?: unknown) => Promise<any> }, type: TitleType, title: string) {
  const path = `/activity-title-items/${type}`;
  const items = await client.get(path);
  const item = items.find((entry: { name: string }) => entry.name === title) ?? await client.post(path, { name: title });
  return { type, title, titleItemId: item.id as string };
}

export async function registerTitle(page: Page, select: Locator, title: string) {
  await select.click();
  const register = page.getByRole('option', { name: 'Cadastrar novo', exact: true });
  await expect(page.getByRole('listbox').getByRole('option').last()).toHaveText('Cadastrar novo');
  await register.click();
  const modal = page.getByRole('dialog', { name: /^Cadastrar item —/ });
  await modal.getByRole('textbox', { name: 'Título', exact: true }).fill(title);
  await modal.getByRole('button', { name: 'Salvar' }).click();
  await expect(modal).toHaveCount(0);
  await expect(select).toHaveValue(title);
  return select.locator('xpath=ancestor::*[@data-slot="searchable-select"]').locator('select').inputValue();
}
