import { expect, test, type BrowserContext } from '@playwright/test';
import { api, authedContext, BASE, coordinator, deactivate, freshUser, linkFrom, PASSWORD, rawLogin, stamp, toast, uiLogin, waitForMail, type FreshUser, dismissWelcome } from './10-helpers';

// F-01 Login, sessão e logout · F-02 Recuperação de senha e convite
test.describe.configure({ mode: 'serial' });
// O login tem limite por IP (10/5 min) compartilhado com as outras suítes: os helpers esperam e repetem.
test.setTimeout(300_000);

let admin: BrowserContext;
const created: FreshUser[] = [];

test.beforeAll(async ({ browser }) => {
  admin = await authedContext(browser, coordinator);
});
test.afterAll(async () => {
  for (const u of created) await deactivate(admin, u);
  await admin?.close();
});

test.describe('F-01 login, sessão e logout', () => {
  test('senha inválida mostra mensagem genérica; login correto vai à Área de trabalho sem 2FA', async ({ browser, page }) => {
    const { user, ctx } = await freshUser(browser, admin, { prefix: 'login' });
    created.push(user);
    await ctx.close();

    dismissWelcome(page);
    await page.goto('/login');
    await expect(page.getByRole('button', { name: /entrar/i })).toBeVisible();
    // E-mail inexistente e senha errada de e-mail existente → mesma mensagem genérica
    for (const email of [`naoexiste.${stamp()}@orvya.test`, user.email]) {
      expect(await uiLogin(page, email, 'senha-errada-123')).toBe(401);
      await expect(page.getByText('E-mail ou senha inválidos')).toBeVisible();
      await expect(page).toHaveURL(/\/login/);
    }

    expect(await uiLogin(page, user.email, user.password)).toBe(200);
    await expect(page).toHaveURL(/\/app\/workspace/);
    await expect(page.getByRole('heading', { name: /^(Bom dia|Boa tarde|Boa noite), /, level: 1 })).toBeVisible();
    // Sem etapa de 2FA/OTP em nenhum caminho
    await expect(page.getByText(/código de verificação|autenticação em dois fatores|2FA|OTP/i)).toHaveCount(0);

    const cookies = await page.context().cookies();
    const sid = cookies.find((c) => c.name === 'orvya_sid');
    expect(sid?.httpOnly).toBe(true);
    expect(sid?.secure).toBe(new URL(BASE).protocol === 'https:');
    expect(cookies.find((c) => c.name === 'orvya_csrf')).toBeTruthy();

    const me = await (await page.request.get('/api/v1/auth/me')).json();
    expect(me.user.email).toBe(user.email);
    expect(me.tenant?.name).toBe('Silva & Associados');
    expect(me.membership?.profile).toBe('AUTONOMOUS_LAWYER');
    // Não há rotas de 2FA
    for (const p of ['/api/v1/auth/2fa', '/api/v1/auth/otp']) expect((await page.request.post(p)).status()).not.toBe(200);
  });

  test('5 senhas erradas bloqueiam a conta (mensagem genérica até o bloqueio)', async ({ browser, playwright }) => {
    const { user, ctx } = await freshUser(browser, admin, { prefix: 'lock' });
    created.push(user);
    await ctx.close();
    const req = await playwright.request.newContext({ baseURL: BASE });
    const login = (password: string) => rawLogin(req, user.email, password);
    for (let i = 0; i < 5; i++) {
      const r = await login(`errada-${i}-xxxxxxxx`);
      expect(r.status()).toBe(401);
      expect((await r.json()).error.message).toBe('E-mail ou senha inválidos');
    }
    // Bloqueado: nem a senha correta entra durante o bloqueio
    const locked = await login(user.password);
    expect(locked.status()).toBe(429);
    expect((await locked.json()).error.code).toBe('ACCOUNT_LOCKED');
    await req.dispose();
  });

  test('logout em uma aba faz a outra voltar ao login com aviso de sessão expirada', async ({ browser }) => {
    const { user, ctx } = await freshUser(browser, admin, { prefix: 'tabs' });
    created.push(user);
    const tabA = await ctx.newPage();
    const tabB = await ctx.newPage();
    await tabA.goto('/app/workspace');
    await tabB.goto('/app/workspace');
    await expect(tabA.getByRole('heading', { name: /^(Bom dia|Boa tarde|Boa noite), /, level: 1 })).toBeVisible();
    await expect(tabB.getByRole('heading', { name: /^(Bom dia|Boa tarde|Boa noite), /, level: 1 })).toBeVisible();

    // Logout pelo menu do usuário na aba A
    await tabA.getByRole('button', { name: new RegExp(user.name) }).click();
    await tabA.getByRole('menuitem', { name: 'Sair' }).click();
    await expect(tabA).toHaveURL(/\/login(\?next=[^&]*)?$/);
    await expect(tabA.getByText('Sua sessão expirou')).toHaveCount(0);

    // A aba B é avisada pelo armazenamento compartilhado, confere a sessão → 401 → login com aviso
    await expect(tabB).toHaveURL(/\/login\?.*expired=1/);
    await expect(tabB.getByText('Sua sessão expirou. Entre novamente.')).toBeVisible();
    expect((await tabB.request.get('/api/v1/auth/me')).status()).toBe(401);

    // Entrar de novo leva de volta à página em que a aba estava
    expect(await uiLogin(tabB, user.email, user.password)).toBe(200);
    await expect(tabB).toHaveURL(/\/app\/workspace/);
    await ctx.close();
  });
});

test.describe('F-02 convite e recuperação de senha', () => {
  test('admin convida usuário → e-mail → /invite/:token → define senha → entra com o perfil escolhido', async ({ browser }) => {
    const page = await admin.newPage();
    const s = stamp();
    const email = `e2e10.convite.${s}@orvya.test`;
    const name = `E2E Convidado ${s}`;
    const before = (await api(admin, 'GET', '/auth/me')).plan.usage.users as number;

    await page.goto('/app/config/access');
    await page.getByRole('button', { name: 'Adicionar usuário' }).click();
    const modal = page.getByRole('dialog', { name: 'Adicionar usuário' });
    await modal.getByLabel('Nome').fill(name);
    await modal.getByLabel('Email').fill(email);
    await modal.getByRole('radio', { name: 'Advogado supervisionado' }).check();
    await modal.getByRole('button', { name: /^(Salvar|Enviar convite)$/i }).click();
    await toast(page, `Convite enviado para ${email}`);
    const members = await api(admin, 'GET', `/office/members?q=${encodeURIComponent(email)}`);
    const m = (members.items ?? members).find((x: { email?: string; user?: { email: string } }) => (x.email ?? x.user?.email) === email);
    expect(m).toBeTruthy();
    created.push({ email, password: PASSWORD, name, memberId: m.id, userId: '' });
    const after = (await api(admin, 'GET', '/auth/me')).plan.usage.users as number;
    expect(after).toBeGreaterThanOrEqual(before + 1);
    await page.close();

    const mail = await waitForMail(email, /Convite/);
    const link = linkFrom(mail, /\/invite\/[A-Za-z0-9_-]+/);
    const ctx = await browser.newContext({ baseURL: BASE });
    const inv = await ctx.newPage();
    await inv.goto(link);
    await expect(inv.getByRole('heading', { name: 'Bem-vindo(a) ao Silva & Associados' })).toBeVisible();
    await expect(inv.getByText(email)).toBeVisible();
    await inv.locator('#password').fill('curta');
    await inv.locator('#confirm').fill('curta');
    await inv.getByRole('button', { name: 'Aceitar convite' }).click();
    await expect(inv.getByText('A senha deve ter pelo menos 6 caracteres.')).toBeVisible();
    await inv.locator('#password').fill(PASSWORD);
    await inv.locator('#confirm').fill(PASSWORD);
    await inv.getByRole('checkbox', { name: 'Feminino', exact: true }).check();
    await inv.getByRole('button', { name: 'Aceitar convite' }).click();
    await expect(inv).toHaveURL(/\/app\/workspace/);
    const me = await (await inv.request.get('/api/v1/auth/me')).json();
    expect(me.tenant.name).toBe('Silva & Associados');
    expect(me.membership.profile).toBe('SUPERVISED_LAWYER');
    expect(me.user.gender).toBe('FEMALE');
    expect(me.membership.isAdmin).toBe(false);
    // Convite é de uso único
    expect((await inv.request.get(`/api/v1/auth${new URL(link, BASE).pathname}`)).status()).toBe(422);
    await ctx.close();
  });

  test('esqueci a senha → link do e-mail → nova senha → sessões revogadas → login', async ({ browser }) => {
    const { user, ctx: oldSession } = await freshUser(browser, admin, { prefix: 'reset' });
    created.push(user);
    expect((await oldSession.request.get('/api/v1/auth/me')).status()).toBe(200);

    const ctx = await browser.newContext({ baseURL: BASE });
    const page = await ctx.newPage();
    await page.goto('/login');
    await page.getByRole('link', { name: /esqueceu sua senha/i }).click();
    await expect(page).toHaveURL(/\/forgot-password/);
    await page.getByLabel('E-mail').fill(user.email);
    await page.getByRole('button', { name: 'Enviar link' }).click();
    await expect(page.getByText(/Se o e-mail estiver cadastrado/)).toBeVisible();

    const mail = await waitForMail(user.email, /Redefinição de senha/);
    const link = linkFrom(mail, /\/reset-password\/[A-Za-z0-9_-]+/);
    await page.goto(link);
    await expect(page.getByRole('heading', { name: 'Criar nova senha' })).toBeVisible();
    await page.getByLabel('Nova senha').fill('curta');
    await page.getByLabel('Confirmar senha').fill('curta');
    await page.getByRole('button', { name: 'Salvar senha' }).click();
    await expect(page.getByText('A senha deve ter pelo menos 6 caracteres.')).toBeVisible();
    const newPw = `Nova-Senha-${stamp()}`;
    await page.getByLabel('Nova senha').fill(newPw);
    await page.getByLabel('Confirmar senha').fill(newPw);
    await page.getByRole('button', { name: 'Salvar senha' }).click();
    await expect(page).toHaveURL(/\/login/);
    await toast(page, 'Senha redefinida');

    // Todas as sessões anteriores foram revogadas
    expect((await oldSession.request.get('/api/v1/auth/me')).status()).toBe(401);
    await oldSession.close();

    // Link de uso único
    const reuse = await api(ctx, 'POST', '/auth/reset-password', { token: link.split('/reset-password/')[1], password: `Outra-Senha-${stamp()}` }, { raw: true });
    expect((reuse as unknown as { status(): number }).status()).toBe(422);

    // Senha antiga não entra; a nova entra
    expect(await uiLogin(page, user.email, user.password)).toBe(401);
    await expect(page.getByText('E-mail ou senha inválidos')).toBeVisible();
    expect(await uiLogin(page, user.email, newPw)).toBe(200);
    await expect(page).toHaveURL(/\/app\/workspace/);
    await ctx.close();
  });
});
