import { expect, type Locator, type Page } from '@playwright/test';

type TitleType = 'TASK' | 'EVENT' | 'DEADLINE' | 'HEARING';

export async function catalogTitle(client: { get: (path: string) => Promise<any>; post: (path: string, data?: unknown) => Promise<any> }, type: TitleType, title: string) {
  const path = `/activity-title-items/${type}`;
  const items = await client.get(path);
  const item = items.find((entry: { name: string }) => entry.name === title) ?? await client.post(path, { name: title });
  return { type, title, titleItemId: item.id as string };
}

/**
 * Botão de cadastro do `Select` com `onCreate`: o seletor é o `<select>` nativo, cuja lista não aceita ações, então o
 * cadastro fica no botão "+" ao lado dele, no mesmo grupo (`native-select-wrapper`), e nunca é uma opção.
 */
export function createButton(select: Locator, name = 'Cadastrar novo') {
  return select.locator('xpath=ancestor::*[@data-slot="native-select-wrapper"][1]').getByRole('button', { name, exact: true });
}

export async function registerTitle(page: Page, select: Locator, title: string) {
  await createButton(select).click();
  const modal = page.getByRole('dialog', { name: /^Cadastrar item —/ });
  await modal.getByRole('textbox', { name: 'Título', exact: true }).fill(title);
  await modal.getByRole('button', { name: 'Salvar' }).click();
  await expect(modal).toHaveCount(0);
  await expect(select.locator('option:checked')).toHaveText(title);
  await expect(select).not.toHaveValue('');
  return select.inputValue();
}
