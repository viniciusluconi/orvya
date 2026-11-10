const { chromium } = require('playwright');
const fs = require('fs');
const BASE = 'http://localhost:8088';
const OUT = __dirname + '/out';
const errs = [];
function watch(page, tag) {
  page.on('console', (m) => { if (m.type() === 'error') errs.push(`${tag} console: ${m.text().slice(0, 200)}`); });
  page.on('pageerror', (e) => errs.push(`${tag} pageerror: ${String(e).slice(0, 200)}`));
  page.on('response', (r) => { if (r.url().includes('/api/') && r.status() >= 400) errs.push(`${tag} HTTP ${r.status()} ${r.request().method()} ${r.url().replace(BASE, '')}`); });
}
async function session(browser, email, tag) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' });
  const page = await ctx.newPage(); watch(page, tag);
  await page.goto(BASE + '/login'); await page.fill('#email', email);
  await page.getByRole('button', { name: 'Acessar com senha' }).click();
  await page.fill('#password', 'Orvya-Dev-2026!'); await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
  return page;
}
const api = (page, method, path, body) => page.evaluate(async ([method, path, body]) => {
  const csrf = decodeURIComponent((document.cookie.match(/orvya_csrf=([^;]+)/) || [])[1] || '');
  const r = await fetch('/api/v1' + path, { method, credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
}, [method, path, body]);
const list = (b) => (Array.isArray(b) ? b : b?.items ?? b?.data ?? []);

(async () => {
  const browser = await chromium.launch();
  const tag = 'REV-' + Date.now().toString(36);
  const page = await session(browser, 'coordenador@silva.demo', 'silva');
  const me = (await api(page, 'GET', '/auth/me')).body;
  const lists = list((await api(page, 'GET', '/task-lists')).body);
  const titleItem = list((await api(page, 'GET', '/activity-title-items/TASK')).body)[0];
  const act = await api(page, 'POST', '/activities', { type: 'TASK', titleItemId: titleItem.id, title: titleItem.title || titleItem.name, description: `${tag} conclusão com documentos`, dueDate: '2026-11-20', responsibleId: me.user.id, taskListId: lists[0].id });

  // Conclusão com resultado e dois documentos pela tela.
  await page.goto(`${BASE}/app/workspace?activity=${act.body.id}`); await page.waitForLoadState('networkidle');
  await page.getByRole('button', { name: 'Concluir', exact: true }).first().click();
  const dialog = page.getByRole('dialog').last();
  await dialog.locator('textarea').first().fill(`${tag} resultado`).catch(() => {});
  await dialog.locator('input[type=file]').first().setInputFiles([1, 2].map((n) => ({ name: `${tag}-conclusao-${n}.txt`, mimeType: 'text/plain', buffer: Buffer.from(`conclusão ${n}`) })));
  const done = page.waitForResponse((r) => r.url().includes(`/activities/${act.body.id}/`) && r.request().method() === 'POST' && /complete|conclu/.test(r.url()));
  await dialog.getByRole('button', { name: 'Concluir', exact: true }).click();
  const doneRes = await done; console.log('conclusão', doneRes.status(), doneRes.url().replace(BASE, ''));
  await page.waitForTimeout(1000);
  const after = (await api(page, 'GET', `/activities/${act.body.id}`)).body;
  console.log('status', after.status, 'anexos', (after.attachments || []).map((a) => a.fileName));
  await page.screenshot({ path: `${OUT}/conclusao.png` });

  // Lançamento financeiro com dois anexos pela tela.
  const entries = list((await api(page, 'GET', '/financial/entries?limit=1')).body);
  if (entries[0]) {
    console.log('lançamento existente', entries[0].id);
  }

  // Portal do cliente: lista, detalhe e pagamentos.
  const portal = await session(browser, 'cliente@silva.demo', 'portal');
  const pm = list((await api(portal, 'GET', '/portal/matters')).body);
  console.log('portal processos', pm.length);
  if (pm[0]) { await portal.goto(`${BASE}/portal/matters/${pm[0].id}`); await portal.waitForLoadState('networkidle'); await portal.screenshot({ path: `${OUT}/portal-processo.png` }); }

  // Super Admin: detalhe do escritório em cada aba, somente leitura.
  const sa = await session(browser, 'superadmin@orvya.demo', 'sa');
  const tenants = list((await api(sa, 'GET', '/superadmin/tenants?limit=1')).body);
  if (tenants[0]) {
    for (const tab of ['', 'users', 'subscription', 'usage', 'audit', 'invoices']) {
      await sa.goto(`${BASE}/superadmin/tenants/${tenants[0].id}${tab ? '/' + tab : ''}`); await sa.waitForLoadState('networkidle').catch(() => {});
    }
    await sa.screenshot({ path: `${OUT}/sa-tenant.png` });
  }
  const users = list((await api(sa, 'GET', '/superadmin/users?limit=1')).body);
  if (users[0]) { await sa.goto(`${BASE}/superadmin/users/${users[0].id}`); await sa.waitForLoadState('networkidle').catch(() => {}); }

  fs.writeFileSync(`${OUT}/flows2-errs.json`, JSON.stringify(errs, null, 1));
  console.log('ERROS', errs.length ? '\n  ' + [...new Set(errs)].join('\n  ') : 'nenhum');
  await browser.close();
})().catch((e) => { console.error('FALHOU', e); process.exit(1); });
