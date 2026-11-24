import { activityTitle } from './10-helpers';
import { expect, test, type BrowserContext } from '@playwright/test';
import { api, apiLogin, authedContext, BASE, coordinator, deactivate, freshUser, PASSWORD, stamp, toast, waitForMail, type FreshUser } from './10-helpers';

// F-16 Alertas · F-19 Meu perfil
test.describe.configure({ mode: 'serial' });
test.setTimeout(240_000);

let admin: BrowserContext;
const created: FreshUser[] = [];

test.beforeAll(async ({ browser }) => {
  admin = await authedContext(browser, coordinator);
});
test.afterAll(async () => {
  for (const u of created) await deactivate(admin, u);
  await admin?.close();
});

async function delegate(to: FreshUser, title: string) {
  const list = (await api(admin, 'GET', '/task-lists'))[0].id;
  return api(admin, 'POST', '/activities', { ...(await activityTitle(admin, 'TASK', title)), responsibleId: to.userId, priority: 0, taskListId: list });
}

test('F-16 tarefa delegada gera alerta para o outro usuário; contador; marcar todos como lidos; vazio positivo', async ({ browser }) => {
  const { user, ctx } = await freshUser(browser, admin, { prefix: 'alert' });
  created.push(user);
  const page = await ctx.newPage();
  await page.goto('/app/alerts');
  await page.getByRole('tab', { name: /^Todas/ }).click();
  await expect(page.getByRole('heading', { name: 'Nenhuma notificação nesta categoria' })).toBeVisible();
  // Notificações ficam no cabeçalho, com contador de não lidas; o menu lateral não tem mais o item.
  await expect(page.getByRole('navigation', { name: 'Menu principal', exact: true }).getByRole('link', { name: /^Notificações/ })).toHaveCount(0);
  const navAlerts = page.getByRole('banner').getByRole('button', { name: /^Notificações/ });
  await expect(navAlerts).toHaveAccessibleName('Notificações');
  const markAll = page.getByRole('button', { name: 'Marcar todas as notificações como lidas' });
  await expect(markAll).toBeDisabled();

  const title = `Delegada para alerta ${stamp()}`;
  await delegate(user, title);
  // Alerta chega (tempo real/SSE ou recarga) e o contador do cabeçalho atualiza
  await expect(async () => {
    await page.reload();
    await page.getByRole('tab', { name: /^Todas/ }).click();
    await expect(page.getByText(title, { exact: true })).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 30_000 });
  await expect(navAlerts).toHaveAccessibleName('Notificações 1 não lida');
  await expect(navAlerts.locator('[data-slot="counter"]')).toHaveText('1');
  // As abas não mostram contador: a contagem por categoria fica na API e o total, no cabeçalho.
  await expect(page.getByRole('tab', { name: 'Tarefas', exact: true }).locator('[data-slot="counter"]')).toHaveCount(0);
  const counts = await api(ctx, 'GET', '/alerts/counts');
  expect(counts.unread).toBe(1);
  expect(counts.byCategory.TASK).toBe(1);
  // E-mail do alerta (preferência padrão: e-mail + alertas)
  // O e-mail só avisa e leva à central: o conteúdo da atividade fica dentro do sistema.
  const mail = await waitForMail(user.email, /Atualização de tarefa/, 30_000);
  expect(mail.text + mail.html).toContain('/app/alerts');
  expect(mail.text + mail.html).not.toContain(title);

  // Segundo alerta em tempo real e "marcar todos como lidos"
  await delegate(user, `${title} (2)`);
  await expect(async () => {
    await page.reload();
    await expect(navAlerts).toHaveAccessibleName('Notificações 2 não lidas', { timeout: 3000 });
  }).toPass({ timeout: 30_000 });
  await page.getByRole('tab', { name: /^Todas/ }).click();
  await markAll.click();
  await expect(navAlerts).toHaveAccessibleName('Notificações');
  await expect(navAlerts.locator('[data-slot="counter"]')).toHaveCount(0);
  await expect(markAll).toBeDisabled();
  expect((await api(ctx, 'GET', '/alerts/counts')).unread).toBe(0);
  await expect(page.getByLabel('Não lida', { exact: true })).toHaveCount(0);
  await ctx.close();
});

test('F-19 nome, preferências de notificação (respeitadas), sessões e troca de senha', async ({ browser }) => {
  const { user, ctx } = await freshUser(browser, admin, { prefix: 'perfil' });
  created.push(user);
  const page = await ctx.newPage();

  // Nome (o apelido deixou de ser editável na tela)
  await page.goto('/app/profile');
  await expect(page).toHaveURL(/\/app\/profile\/identification/);
  const newName = `${user.name} Silva`;
  await page.locator('#p-name').fill(newName);
  await page.getByRole('button', { name: 'Salvar', exact: true }).click();
  await toast(page, 'Perfil atualizado.');
  await expect(page.getByRole('banner').getByRole('button', { name: newName, exact: true })).toBeVisible();
  await page.reload();
  await expect(page.locator('#p-name')).toHaveValue(newName);

  // Preferências: "Tarefas delegadas" → somente na área de notificações (sem e-mail)
  await page.goto('/app/profile/notifications');
  const opt = (label: string) => page.getByRole('radiogroup', { name: 'Tarefas delegadas', exact: true }).getByRole('radio', { name: label, exact: true });
  await expect(opt('Receber por email e na área de notificações')).toBeChecked();
  await opt('Receber apenas na área de notificações').check();
  await page.getByRole('button', { name: 'Salvar', exact: true }).click();
  await toast(page, 'Preferências de notificação salvas.');
  await page.reload();
  await expect(opt('Receber apenas na área de notificações')).toBeChecked();
  const prefs = await api(ctx, 'GET', '/me/preferences');
  expect(prefs.notificationPrefs.email.tasks).toBe(false);
  expect(prefs.notificationPrefs.inApp?.tasks).not.toBe(false);
  // Respeitada: alerta in-app sim, e-mail não
  const t = `Delegada sem e-mail ${stamp()}`;
  await delegate(user, t);
  await expect.poll(async () => (await api(ctx, 'GET', '/alerts')).items.some((a: { title: string; body: string | null }) => `${a.title} ${a.body}`.includes(t))).toBe(true);
  await expect(waitForMail(user.email, /Atualização de tarefa/, 6000)).rejects.toThrow(); // preferência desligada: nenhum e-mail de tarefa

  // Sessões: outra sessão aparece e pode ser encerrada
  const other = await browser.newContext({ baseURL: BASE });
  await apiLogin(other.request, user);
  await page.goto('/app/profile/security');
  const sessions = page.locator('div').filter({ hasText: /último acesso/ });
  await expect(page.getByText('Sessão atual')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Encerrar', exact: true })).toHaveCount(1);
  await page.getByRole('button', { name: 'Encerrar', exact: true }).click();
  await toast(page, 'Sessão encerrada.');
  await expect(page.getByRole('button', { name: 'Encerrar', exact: true })).toHaveCount(0);
  expect((await other.request.get('/api/v1/auth/me')).status()).toBe(401);
  expect(await sessions.count()).toBeGreaterThan(0);

  // Trocar senha (exige a atual) → outras sessões encerradas, a atual continua
  await apiLogin(other.request, user);
  expect((await other.request.get('/api/v1/auth/me')).status()).toBe(200);
  await page.getByRole('button', { name: 'Alterar senha atual' }).click();
  const m = page.getByRole('dialog', { name: 'Alterar senha atual' });
  const newPw = `Troca-Senha-${stamp()}`;
  await m.locator('#pw-cur').fill('senha-incorreta-123');
  await m.locator('#pw-new').fill(newPw);
  await m.locator('#pw-conf').fill(newPw);
  await m.getByRole('button', { name: 'Salvar' }).click();
  await expect(m.getByText('Senha atual incorreta.')).toBeVisible();
  await m.locator('#pw-cur').fill(PASSWORD);
  await m.getByRole('button', { name: 'Salvar' }).click();
  await toast(page, 'Senha alterada. As outras sessões foram encerradas e o link da agenda mudou: atualize a assinatura nos seus calendários.');
  expect((await other.request.get('/api/v1/auth/me')).status()).toBe(401);
  expect((await page.request.get('/api/v1/auth/me')).status()).toBe(200);
  await other.close();
  const fresh = await browser.newContext({ baseURL: BASE });
  await apiLogin(fresh.request, { email: user.email, password: newPw });
  expect((await fresh.request.get('/api/v1/auth/me')).status()).toBe(200);
  await fresh.close();
  await ctx.close();
});
