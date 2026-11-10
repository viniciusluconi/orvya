// Varredura de telas: login pela tela, visita cada rota e registra erros de console, exceções e respostas >= 400.
const { chromium } = require('playwright');
const fs = require('fs');
const BASE = 'http://localhost:8088';
const PASS = 'Orvya-Dev-2026!';
const OUT = __dirname + '/out';
fs.mkdirSync(OUT, { recursive: true });

const APP = ['workspace','workspace/lists','crm','kanban','calendar','workflows','workflows/new','contacts','contacts/new','contacts/merge','consultations','matters','matters/new','matters/history','lawsuit-search','lawsuit-search/new','lawsuit-search/results','publications','publications/settings','calculos','calculos/novo','reports','financial','financial/charges','charges','billing','documents','documents/new','documents/generate','documents/templates','assinaturas','assinaturas/nova','dashboards','dashboards/activities','alerts','support','config','admin','profile','plan','search?q=silva','integrations','integrations/whatsapp'];
const SA = ['tenants','tenants/new','users','admins','plans','plans/new','coupons','subscriptions','invoices','dunning','billing/reconciliation','billing/webhooks','billing/metrics','integrations/assinatura-digital','integrations/indices','api-buscas','api-buscas/tribunais','api-buscas/2captcha','api-buscas/credenciais','api-buscas/cobertura','api-buscas/referencia','integrations','settings','notices','feature-flags','limits','audit','system','database','profile','ops','ops/servers','ops/docker','ops/alerts','ops/cli'];
const PORTAL = ['', 'matters', 'payments', 'news', 'profile'];

async function login(page, email) {
  await page.goto(BASE + '/login');
  await page.fill('#email', email);
  await page.getByRole('button', { name: 'Acessar com senha' }).click();
  await page.fill('#password', PASS);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 20000 });
}

async function ids(page) {
  return page.evaluate(async () => {
    const get = async (p) => { try { const r = await fetch('/api/v1' + p, { credentials: 'include' }); return r.ok ? r.json() : null; } catch { return null; } };
    const first = (j) => j && (j.items?.[0]?.id ?? j.data?.[0]?.id ?? (Array.isArray(j) ? j[0]?.id : undefined));
    return {
      contact: first(await get('/contacts?limit=1')), matter: await (async () => { const csrf = (document.cookie.match(/orvya_csrf=([^;]+)/) || [])[1]; const r = await fetch('/api/v1/matters/search', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': decodeURIComponent(csrf || '') }, body: '{"limit":1}' }); return r.ok ? first(await r.json()) : null; })(),
      consultation: first(await get('/consultations?limit=1')), workflow: first(await get('/workflows')),
      envelope: first(await get('/signatures?limit=1')), calc: first(await get('/calculations?limit=1')),
      list: first(await get('/task-lists')),
    };
  });
}

async function visit(page, url, log) {
  const errs = [];
  const onConsole = (m) => { if (m.type() === 'error') errs.push('console: ' + m.text().slice(0, 300)); };
  const onPageErr = (e) => errs.push('pageerror: ' + String(e).slice(0, 300));
  const onResp = (r) => { if (r.url().includes('/api/') && r.status() >= 400) errs.push(`HTTP ${r.status()} ${r.request().method()} ${r.url().replace(BASE, '')}`); };
  page.on('console', onConsole); page.on('pageerror', onPageErr); page.on('response', onResp);
  try {
    await page.goto(BASE + url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => errs.push('networkidle timeout'));
    await page.waitForTimeout(400);
    const text = await page.evaluate(() => document.body.innerText.slice(0, 4000));
    if (/Algo deu errado|Página não encontrada|Erro inesperado|Não foi possível carregar/i.test(text)) errs.push('tela: ' + (text.match(/(Algo deu errado|Página não encontrada|Erro inesperado|Não foi possível carregar)[^\n]*/i) || [''])[0]);
  } catch (e) { errs.push('nav: ' + String(e).slice(0, 200)); }
  page.off('console', onConsole); page.off('pageerror', onPageErr); page.off('response', onResp);
  log.push({ url, errs });
  console.log((errs.length ? 'ERR ' : 'ok  ') + url + (errs.length ? '\n     ' + [...new Set(errs)].join('\n     ') : ''));
}

(async () => {
  const who = process.argv[2]; const area = process.argv[3];
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' });
  const page = await ctx.newPage();
  const log = [];
  await login(page, who);
  console.log('login ok -> ' + new URL(page.url()).pathname);
  let urls = [];
  if (area === 'app') {
    const i = await ids(page);
    urls = APP.map((p) => '/app/' + p);
    if (i.contact) urls.push(`/app/contacts/${i.contact}`, `/app/contacts/${i.contact}/edit`);
    if (i.matter) urls.push(`/app/matters/${i.matter}`, `/app/matters/${i.matter}/edit`, `/app/matters/${i.matter}/values`);
    if (i.consultation) urls.push(`/app/consultations/${i.consultation}`);
    if (i.workflow) urls.push(`/app/workflows/${i.workflow}`);
    if (i.envelope) urls.push(`/app/assinaturas/${i.envelope}`);
    if (i.calc) urls.push(`/app/calculos/${i.calc}`, `/app/calculos/${i.calc}/memoria`);
    if (i.list) urls.push(`/app/workspace/lists/${i.list}`);
  } else if (area === 'superadmin') urls = SA.map((p) => '/superadmin/' + p);
  else if (area === 'portal') urls = PORTAL.map((p) => '/portal/' + p);
  for (const u of urls) { const p = await ctx.newPage(); await visit(p, u, log); await p.close(); }
  fs.writeFileSync(`${OUT}/${who}-${area}.json`, JSON.stringify(log, null, 1));
  console.log(`RESUMO ${who} ${area}: ${log.filter((l) => l.errs.length).length}/${log.length} com erro`);
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
