import { test, expect, api, createContact, expectToastText, sessionFile, U, uid, pickIn } from './20-helpers';
import { registerTitle } from './activity-titles';

// F-10 Atendimentos.
test.describe('F-10 Atendimentos', () => {
  test.describe.configure({ timeout: 150_000 });
  test.use({ storageState: async ({}, use) => use(await sessionFile(U.coord)) });

  test('criar com cliente/assunto/1º registro, adicionar registros, tarefa, encerrar e transformar em processo', async ({ page }) => {
    const sfx = uid();
    const a = api(page);
    const client = await createContact(a, `Cliente Atend ${sfx}`);
    await page.goto('/app/consultations');
    await page.getByRole('button', { name: 'Adicionar atendimento' }).first().click();
    const dlg = page.getByRole('dialog', { name: 'Adicionar atendimento' });
    // obrigatórios
    await dlg.getByRole('button', { name: 'Salvar' }).click();
    await expectToastText(page, 'Revise os campos indicados');
    await pickIn(page, dlg.getByPlaceholder('Digite o nome do cliente'), `Cliente Atend ${sfx}`);
    await expect(dlg.getByText(`Cliente Atend ${sfx}`)).toBeVisible();
    await dlg.locator('#c-subject').fill(`Consulta trabalhista ${sfx}`);
    await dlg.getByRole('textbox', { name: '1º registro do atendimento' }).fill(`Primeiro contato ${sfx}`);
    await dlg.getByRole('button', { name: 'Salvar' }).click();
    await expectToastText(page, 'O atendimento foi adicionado.');
    await expect(page).toHaveURL(/\/app\/consultations\/[^/]+$/);
    const id = page.url().split('/').at(-1)!;
    await expect(page.getByRole('heading', { level: 1, name: `Consulta trabalhista ${sfx}` })).toBeVisible();
    await expect(page.getByText(`Primeiro contato ${sfx}`)).toBeVisible();

    // novo registro
    await page.getByRole('textbox', { name: 'Novo registro' }).fill(`Segundo registro ${sfx}`);
    // Uma falha de rede preserva o rascunho para nova tentativa.
    await page.route(`**/api/v1/consultations/${id}/notes`, (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'UNAVAILABLE', message: 'Serviço indisponível. Tente novamente.' } }) }), { times: 1 });
    await page.getByRole('button', { name: 'Adicionar registro' }).click();
    await expectToastText(page, 'Serviço indisponível. Tente novamente.');
    await expect(page.getByRole('textbox', { name: 'Novo registro' })).toHaveText(`Segundo registro ${sfx}`);
    await page.getByRole('button', { name: 'Adicionar registro' }).click();
    await expect(page.getByRole('textbox', { name: 'Novo registro' })).toBeEmpty();
    await expect(page.getByText(`Segundo registro ${sfx}`)).toBeVisible();
    expect((await a.get(`/consultations/${id}`)).notes).toHaveLength(2);

    // tarefa a partir do atendimento (vinculada)
    await page.locator('main').getByRole('button', { name: 'Adicionar ao atendimento', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Tarefa', exact: true }).click();
    const task = page.getByRole('dialog', { name: 'Adicionar tarefa' });
    await expect.poll(() => task.locator('input').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value))).toContain(`Consulta trabalhista ${sfx}`);
    await registerTitle(page, task.getByLabel('Título da tarefa'), `Tarefa do atendimento ${sfx}`);
    await task.getByRole('button', { name: 'Salvar' }).click();
    await expectToastText(page, 'Tarefa adicionada.');
    const acts = await a.get(`/activities?consultationId=${id}`);
    expect(JSON.stringify(acts)).toContain(`Tarefa do atendimento ${sfx}`);

    // aparece na lista e na aba do contato
    await page.goto('/app/consultations');
    await page.getByPlaceholder(/pesquis|procure/i).first().fill(`Consulta trabalhista ${sfx}`);
    await expect(page.getByRole('row').filter({ hasText: `Consulta trabalhista ${sfx}` })).toBeVisible();
    await page.goto(`/app/contacts/${client.id}/consultations`);
    await expect(page.getByText(`Consulta trabalhista ${sfx}`)).toBeVisible();

    // encerrar
    await page.goto(`/app/consultations/${id}`);
    await page.getByRole('button', { name: 'Mais ações' }).click();
    await page.getByRole('menuitem', { name: 'Encerrar' }).click();
    await expectToastText(page, 'O atendimento foi encerrado.');
    await expect(page.getByText('Encerrado', { exact: true })).toBeVisible();

    // transformar em processo → formulário pré-preenchido
    await page.getByRole('button', { name: 'Mais ações' }).click();
    await page.getByRole('menuitem', { name: 'Transformar em processo' }).click();
    await page.getByRole('button', { name: 'Revisar novo processo', exact: true }).click();
    await expect(page).toHaveURL(/\/app\/matters\/new\?type=LAWSUIT&fromConsultation=/);
    await expect(page.getByRole('heading', { name: 'Adicionar processo' })).toBeVisible();
    // O cliente do atendimento entra no polo ativo, já marcado como cliente.
    await expect(page.getByRole('combobox', { name: 'Parte 1 do polo ativo' })).toHaveValue(`Cliente Atend ${sfx}`);
    await expect(page.getByRole('checkbox', { name: 'Parte 1 do polo ativo é cliente' })).toBeChecked();
    const q = page.getByRole('combobox', { name: 'Qualificação da parte 1 do polo ativo' });
    await q.click();
    await q.fill('Reclamante');
    await page.getByRole('listbox').getByRole('option', { name: /^Reclamante/ }).first().click();
    await expect(page.getByRole('combobox', { name: 'Qualificação da parte 1 do polo passivo' })).toHaveValue('Reclamado');
    const env = page.getByRole('combobox', { name: 'Parte 1 do polo passivo' });
    await env.click();
    await env.fill(`Empresa Reclamada ${sfx}`);
    await page.getByRole('listbox').getByRole('option', { name: `Adicionar Empresa Reclamada ${sfx}` }).click();
    await page.getByRole('button', { name: 'Salvar' }).click();
    await expectToastText(page, 'O processo foi adicionado.');
    const matterId = new URL(page.url()).pathname.split('/').at(-1)!;
    expect((await a.get(`/matters/${matterId}`)).title).toBe(`Cliente Atend ${sfx} x Empresa Reclamada ${sfx}`);
    const c = await a.get(`/consultations/${id}`);
    expect(c.matter?.id).toBe(matterId);
    await page.goto(`/app/consultations/${id}`);
    await expect(page.getByRole('link', { name: `Cliente Atend ${sfx} x Empresa Reclamada ${sfx}` })).toBeVisible();
  });
});
