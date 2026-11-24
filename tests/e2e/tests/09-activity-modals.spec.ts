import { expect, test, type Locator } from '@playwright/test';
import { login } from './ui-helpers';

test.skip(process.env.ORVYA_DEV_E2E !== '1', 'Auditoria explícita contra os dados fictícios.');

async function fits(dialog: Locator) {
  const state = await dialog.evaluate((element) => {
    const bounds = element.getBoundingClientRect();
    const controls = [...element.querySelectorAll('input, textarea, select, [role="combobox"]')].filter(
      (control) => {
        const rect = control.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      },
    );
    return {
      horizontal: element.scrollWidth > element.clientWidth + 1,
      vertical: element.scrollHeight > element.clientHeight + 1,
      // Campos abaixo da dobra são válidos quando ficam no corpo rolável do Modal (overflow-y por contrato);
      // nenhum campo pode vazar na horizontal nem ficar abaixo do diálogo fora de uma área rolável.
      controlsOutside: controls
        .filter((control) => {
          const rect = control.getBoundingClientRect();
          const scroller = control.closest('[data-slot="modal-body"]');
          const reachable = !!scroller && element.contains(scroller) && scroller.scrollHeight > scroller.clientHeight;
          return (
            rect.left < bounds.left - 1 || rect.right > bounds.right + 1 || (rect.bottom > bounds.bottom + 1 && !reachable)
          );
        })
        .map((control) => control.getAttribute('aria-label') ?? control.tagName),
    };
  });
  expect(state).toEqual({ horizontal: false, vertical: false, controlsOutside: [] });
}

for (const width of [1366, 768, 390]) {
  test(`atividades: abas, comentários extensos e edição cabem no modal em ${width}px`, async ({
    page,
  }, info) => {
    test.setTimeout(180_000);
    await login(page);
    await page.setViewportSize({ width, height: 900 });
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    for (const type of ['TASK', 'EVENT', 'DEADLINE', 'HEARING']) {
      const list = await (await page.request.get(`/api/v1/activities?types=${type}&limit=1`)).json();
      expect(list.items.length, type).toBeGreaterThan(0);
      const id = list.items[0].id as string;
      const detail = await (await page.request.get(`/api/v1/activities/${id}`)).json();
      const sample = {
        id: 'audit-comment',
        activityId: id,
        authorId: null,
        authorName: 'Pessoa' + 'NomeComprido'.repeat(20),
        kind: 'MANUAL',
        text: 'https://exemplo.test/' + 'texto-sem-espacos'.repeat(100),
        createdAt: new Date().toISOString(),
        mentions: [],
      };
      await page.route(`**/api/v1/activities/${id}`, (route) =>
        route.fulfill({
          json: {
            ...detail,
            title: detail.title + ' ' + 'titulo'.repeat(30),
            description: 'descricao'.repeat(100),
          },
        }),
      );
      await page.route(`**/api/v1/activities/${id}/comments`, (route) =>
        route.fulfill({ json: Array.from({ length: 8 }, (_, i) => ({ ...sample, id: `comment-${i}` })) }),
      );
      await page.route(`**/api/v1/activities/${id}/history`, (route) =>
        route.fulfill({ json: [{ ...sample, id: 'history-1' }] }),
      );
      await page.goto(`/app/workspace?activity=${id}`);
      const dialog = page
        .getByRole('dialog')
        .filter({ has: page.getByRole('tablist', { name: 'Seções da atividade' }) });
      await expect(dialog).toBeVisible();
      const sections = dialog.getByRole('tablist', { name: 'Seções da atividade' });
      // Segmentado compacto: 24 px com mouse (36 px só nas telas de toque).
      await expect(sections).toHaveCSS('height', '24px');
      await expect(sections).toHaveCSS('border-bottom-width', '0px');
      const documents = sections.getByRole('tab', { name: /^Documentos/ });
      const activities = sections.getByRole('tab', { name: /^Atividades/ });
      await documents.press('ArrowRight');
      await expect(activities).toBeFocused();
      await activities.press('Enter');
      await expect(activities).toHaveAttribute('aria-selected', 'true');
      for (const tab of [/^Atividades/, /^Checklists/, /^Comentários/, /^Histórico de alterações/]) {
        await dialog.getByRole('tab', { name: tab }).click();
        if (tab.source.includes('Histórico')) {
          await page.getByRole('button', { name: 'Descartar alterações', exact: true }).click();
        }
        if (tab.source.includes('Comentários')) {
          await expect(dialog.getByText(sample.authorName).first()).toBeVisible();
          await dialog
            .getByRole('textbox', { name: 'Comentário', exact: true })
            .fill('comentario'.repeat(500));
          await dialog.getByRole('textbox', { name: 'Comentário', exact: true }).scrollIntoViewIfNeeded();
          if (type === 'TASK') await page.screenshot({ path: info.outputPath(`comentarios-${width}.png`) });
        }
        await fits(dialog);
      }
      await dialog.getByRole('toolbar', { name: 'Ações da atividade' }).getByRole('button', { name: 'Editar', exact: true }).click();
      const edit = page.getByRole('dialog', { name: /^Editar (tarefa|evento|prazo|audiência)$/i });
      await expect(edit).toBeVisible();
      await fits(edit);
      await edit.getByRole('button', { name: 'Fechar', exact: true }).click();
      await expect(dialog).toBeVisible();
      await dialog.getByRole('button', { name: 'Fechar', exact: true }).click();
      await expect(dialog).not.toBeVisible();
    }
    expect(errors).toEqual([]);
  });
}

test('lembrete fica no cabeçalho e as ações de edição e conclusão ficam no rodapé', async ({ page }, info) => {
  await login(page);
  const list = await (await page.request.get('/api/v1/activities?types=TASK&limit=1')).json();
  const id = list.items[0].id as string;
  const original = await (await page.request.get(`/api/v1/activities/${id}`)).json();
  let activity = { ...original, status: 'OPEN', permissions: { canEdit: true, canDelete: true, canComplete: true } };
  await page.route(`**/api/v1/activities/${id}`, (route) => route.fulfill({ json: activity }));
  await page.route(`**/api/v1/activities/${id}/complete`, (route) => {
    activity = { ...activity, status: 'DONE' };
    return route.fulfill({ json: activity });
  });
  await page.goto(`/app/workspace?activity=${id}`);
  const dialog = page.getByRole('dialog', { name: `Tarefa: ${original.title}`, exact: true });
  const toolbar = dialog.getByRole('toolbar', { name: 'Ações da atividade' });
  await expect(toolbar).toBeVisible();
  await expect(toolbar).toHaveCSS('position', 'static');
  // O rodapé fixo termina com a ação principal de conclusão.
  await expect(toolbar.locator('xpath=..')).toHaveAttribute('data-slot', 'dialog-footer');
  await expect(toolbar.getByRole('button').last()).toHaveText('Concluir');
  await expect(dialog.getByRole('button', { name: 'Concluir atividade', exact: true })).toHaveCount(0);
  for (const name of ['Concluir', 'Editar', 'Excluir', 'Cancelar tarefa']) await expect(toolbar.getByRole('button', { name, exact: true })).toBeVisible();
  const reminder = dialog.locator('[data-slot="modal-header-actions"]').getByRole('button', { name: 'Lembrar', exact: true });
  await expect(reminder).toBeVisible();
  await page.evaluate(() => {
    (window as any).__reminderUrls = [];
    window.open = (url) => { (window as any).__reminderUrls.push(String(url)); return null; };
  });
  for (const [name, protocol] of [['WhatsApp Web', 'https:'], ['WhatsApp App (Windows)', 'whatsapp:']]) {
    await reminder.click();
    await expect(page.getByRole('menuitem', { name: 'WhatsApp Web', exact: true })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'WhatsApp App (Windows)', exact: true })).toBeVisible();
    await page.getByRole('menuitem', { name, exact: true }).click();
    const url = new URL(await page.evaluate(() => (window as any).__reminderUrls.at(-1)));
    expect(url.protocol).toBe(protocol);
    expect(url.searchParams.get('text')).toContain(`*Lembrete*\n\nTarefa: ${original.title}`);
  }
  await toolbar.getByRole('button', { name: 'Concluir', exact: true }).click();
  await page.getByRole('dialog', { name: 'Concluir tarefa' }).getByRole('button', { name: 'Concluir', exact: true }).click();
  // Concluir fecha o detalhe; a atividade reabre com a ação de reabrir.
  await expect(dialog).toBeHidden();
  await page.goto(`/app/workspace?activity=${id}`);
  await expect(toolbar.getByRole('button', { name: 'Reabrir', exact: true })).toBeVisible();
  await toolbar.getByRole('button', { name: 'Editar', exact: true }).click();
  const edit = page.getByRole('dialog', { name: 'Editar tarefa', exact: true });
  const save = edit.getByRole('button', { name: 'Salvar', exact: true });
  const footer = save.locator('..');
  await expect(footer).toHaveCSS('position', 'static');
  await expect(footer).toHaveCSS('justify-content', 'flex-end');
  await expect(footer.getByRole('button', { name: 'Cancelar', exact: true })).toBeVisible();
  await expect(save).toBeVisible();
  await page.screenshot({ path: info.outputPath('activity-edit-footer.png') });
  await footer.getByRole('button', { name: 'Cancelar', exact: true }).click();
  await expect(edit).not.toBeVisible();
  await page.screenshot({ path: info.outputPath('activity-toolbar.png') });
});

test('observações editáveis no lugar: salvam com Ctrl+Enter, persistem e entram no histórico', async ({ page }) => {
  await login(page);
  const list = await (await page.request.get('/api/v1/activities?types=TASK&limit=1')).json();
  const id = list.items[0].id as string;
  const original = await (await page.request.get(`/api/v1/activities/${id}`)).json();
  const text = `Observação inline ${Date.now()}\nSegunda linha`;
  try {
    await page.goto(`/app/workspace?activity=${id}`);
    const dialog = page.getByRole('dialog').filter({ has: page.getByRole('tablist', { name: 'Seções da atividade' }) });
    await dialog.getByRole('button', { name: /^(Editar|Adicionar) observações$/ }).click();
    const field = dialog.getByRole('textbox', { name: 'Observações', exact: true });
    await field.fill('descartado');
    await field.press('Escape');
    // Esc cancela só a edição, sem fechar o modal.
    await expect(dialog).toBeVisible();
    await expect(field).toHaveCount(0);
    await dialog.getByRole('button', { name: /^(Editar|Adicionar) observações$/ }).click();
    await field.clear();
    await field.fill(text);
    await field.press('Control+Enter');
    await expect(page.getByText('Atividade atualizada.')).toBeVisible();
    await page.reload();
    await expect(dialog.getByRole('button', { name: 'Editar observações', exact: true })).toHaveText(`Observações${text}`);
    await dialog.getByRole('tab', { name: /^Histórico de alterações/ }).click();
    await expect(dialog.getByText(/alterou as observações/).first()).toBeVisible();
  } finally {
    const current = await (await page.request.get(`/api/v1/activities/${id}`)).json();
    await page.request.put(`/api/v1/activities/${id}?scope=this`, { data: { description: original.description }, headers: { 'If-Match': String(current.version) } });
  }
});
