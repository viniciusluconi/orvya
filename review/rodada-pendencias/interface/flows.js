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
async function login(page, email) {
  await page.goto(BASE + '/login'); await page.fill('#email', email);
  await page.getByRole('button', { name: 'Acessar com senha' }).click();
  await page.fill('#password', 'Orvya-Dev-2026!'); await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
}
const api = (page, method, path, body) => page.evaluate(async ([method, path, body]) => {
  const csrf = decodeURIComponent((document.cookie.match(/orvya_csrf=([^;]+)/) || [])[1] || '');
  const r = await fetch('/api/v1' + path, { method, credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
}, [method, path, body]);

(async () => {
  const step = process.argv[2] || 'all';
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' });
  const page = await ctx.newPage(); watch(page, 'silva');
  await login(page, 'coordenador@silva.demo');
  const me = (await api(page, 'GET', '/auth/me')).body;
  const userId = me.user.id;
  const tag = 'REV-' + Date.now().toString(36);

  // 1. Atividade com três anexos enviados de uma vez pela tela.
  const lists = (await api(page, 'GET', '/task-lists')).body;
  const listId = (Array.isArray(lists) ? lists : lists.items || []).find((l) => l.isDefault)?.id ?? (Array.isArray(lists) ? lists : lists.items)[0].id;
  const titles = (await api(page, 'GET', '/activity-title-items/TASK')).body;
  const titleItem = (Array.isArray(titles) ? titles : titles.items)[0];
  const act = await api(page, 'POST', '/activities', { type: 'TASK', titleItemId: titleItem.id, title: titleItem.title || titleItem.name, description: `${tag} anexos múltiplos`, dueDate: '2026-11-20', responsibleId: userId, taskListId: listId });
  console.log('atividade', act.status, act.body?.id || JSON.stringify(act.body));
  await page.goto(`${BASE}/app/workspace?activity=${act.body.id}`);
  await page.waitForLoadState('networkidle');
  const input = page.locator('input[type=file]').first();
  await input.waitFor({ state: 'attached', timeout: 15000 });
  const files = [1, 2, 3].map((n) => ({ name: `${tag}-anexo-${n}.txt`, mimeType: 'text/plain', buffer: Buffer.from(`conteúdo ${n} ${tag}`) }));
  const up = page.waitForResponse((r) => r.url().includes(`/activities/${act.body.id}/attachments`) && r.request().method() === 'POST');
  await input.setInputFiles(files);
  const upRes = await up;
  console.log('upload', upRes.status(), (upRes.request().postData() || '').match(/name="files(\[\])?"/g));
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${OUT}/anexos.png` });
  const listed = await api(page, 'GET', `/activities/${act.body.id}`);
  console.log('anexos gravados', (listed.body.attachments || []).map((a) => a.fileName));

  // 2. Comentário com menção pela API (fluxo do painel) e contato pela tela.
  await page.goto(`${BASE}/app/contacts/new`); await page.waitForLoadState('networkidle');
  await page.getByLabel(/^Nome/).first().fill(`${tag} Contato pela tela`);
  await page.screenshot({ path: `${OUT}/contato-form.png` });
  const save = page.waitForResponse((r) => r.url().endsWith('/api/v1/contacts') && r.request().method() === 'POST');
  await page.getByRole('button', { name: /^Salvar/ }).first().click();
  const saved = await save; console.log('contato', saved.status());
  await page.waitForTimeout(1000);
  await page.screenshot({ path: `${OUT}/contato-salvo.png` });

  fs.writeFileSync(`${OUT}/flows-errs.json`, JSON.stringify(errs, null, 1));
  console.log('ERROS', errs.length ? '\n  ' + [...new Set(errs)].join('\n  ') : 'nenhum');
  await browser.close();
})().catch((e) => { console.error('FALHOU', e); process.exit(1); });
