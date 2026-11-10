import { login } from './ui-helpers';
import { expect, test } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

test.skip(
  process.env.ORVYA_UI_HMR_E2E !== '1',
  'Regressão de Fast Refresh: execute isoladamente contra pnpm dev.',
);

test('atualização de componente compartilhado preserva autenticação, feedback e adição rápida', async ({
  page,
}) => {
  test.setTimeout(90_000);
  expect((await page.request.get('/__orvya_dev')).ok()).toBe(true);
  await login(page);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/app/workspace');
  const heading = page.getByRole('heading', { name: /^(Bom dia|Boa tarde|Boa noite), /, level: 1 });
  await expect(heading).toBeVisible();
  const file = resolve(__dirname, '../../packages/ui/src/components/Button.tsx');
  const original = readFileSync(file, 'utf8');
  try {
    writeFileSync(file, `${original}\n// UI HMR regression ${Date.now()}\n`);
    await page.waitForTimeout(2000);
    await expect(heading).toBeVisible();
    await page.getByRole('button', { name: 'Adicionar', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Tarefa', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Adicionar tarefa' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Fechar', exact: true }).click();
    await page.goto('/app/contacts');
    await expect(page.getByRole('heading', { name: 'Contatos', exact: true })).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    writeFileSync(file, original);
  }
});
