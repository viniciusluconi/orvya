// Inventário gerado a partir do código-fonte do Orvya original (somente leitura).
// Uso: node inventory.mjs <orvya-main> <saida>
import fs from 'node:fs';
import path from 'node:path';

const [src, out] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });

const walk = (dir, acc = []) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'dist') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, acc); else acc.push(p);
  }
  return acc;
};

const api = path.join(src, 'apps/api/src');
const isImpl = (f) => f.endsWith('.ts') && !/\.(spec|test)\.ts$/.test(f);
const files = walk(api).filter(isImpl);
const rel = (f) => path.relative(src, f).replaceAll('\\', '/');

// ------- Rotas -------
const HTTP = { Get: 'GET', Post: 'POST', Put: 'PUT', Patch: 'PATCH', Delete: 'DELETE', All: 'ALL', Sse: 'SSE' };
const FLAG = { Public: 'public', NoTenant: 'noTenant', DuringInstall: 'duringInstall', SkipCsrf: 'skipCsrf', AllowReadOnly: 'allowReadOnly', AllowImpersonationWrite: 'allowImpersonationWrite', PortalRoute: 'portal', AnySession: 'anySession' };

// Lê decorators (inclusive multilinha) balanceando parênteses.
function readDecorators(text, start) {
  const out = [];
  let i = start;
  for (;;) {
    while (i < text.length && /\s/.test(text[i])) i++;
    // comentários entre decorators
    if (text.startsWith('//', i)) { i = text.indexOf('\n', i); if (i < 0) return { list: out, end: text.length }; continue; }
    if (text.startsWith('/*', i)) { i = text.indexOf('*/', i) + 2; continue; }
    if (text[i] !== '@') break;
    const m = /^@(\w+)/.exec(text.slice(i));
    if (!m) break;
    let j = i + m[0].length;
    let args = '';
    if (text[j] === '(') {
      let d = 0, k = j, q = null;
      for (; k < text.length; k++) {
        const c = text[k];
        if (q) { if (c === '\\') k++; else if (c === q) q = null; continue; }
        if (c === "'" || c === '"' || c === '`') { q = c; continue; }
        if (c === '(') d++;
        if (c === ')') { d--; if (d === 0) break; }
      }
      args = text.slice(j + 1, k);
      j = k + 1;
    }
    out.push({ name: m[1], args });
    i = j;
  }
  return { list: out, end: i };
}

const str = (s) => { const m = /^\s*['"`]([^'"`]*)['"`]/.exec(s ?? ''); return m ? m[1] : null; };
const strs = (s) => [...(s ?? '').matchAll(/['"`]([^'"`]*)['"`]/g)].map((m) => m[1]);

const routes = [];
for (const f of files.filter((x) => /controller/.test(path.basename(x)))) {
  const text = fs.readFileSync(f, 'utf8');
  // Decorators apelidados no arquivo: const R = () => RequirePlatform('platform.read')
  // Constantes de texto usadas como argumento (const R = 'platform.ops.read' as const) e o spread de PLATFORM_AREAS
  const consts = {};
  for (const c of text.matchAll(/^const\s+(\w+)\s*=\s*(['"`][^'"`]+['"`])(?:\s+as\s+const)?\s*;/gm)) consts[c[1]] = c[2];
  const resolveArgs = (args) => args.replace(/^\s*\.\.\.PLATFORM_AREAS\s*$/, "'CLIENTS','BILLING','PLATFORM','OPERATIONS'").replace(/^\s*(\w+)\s*$/, (m, id) => consts[id] ?? m);
  const aliases = {};
  for (const a of text.matchAll(/const\s+(\w+)\s*=\s*\(\)\s*=>\s*(RequirePlatform|RequireOffice)\(\s*(['"`][^'"`]+['"`])\s*\)/g)) aliases[a[1]] = { name: a[2], args: a[3] };
  const re = /@Controller\(/g;
  let m;
  while ((m = re.exec(text))) {
    // volta até o início do bloco de decorators da classe
    let start = m.index;
    const before = text.slice(0, start);
    const decoStart = before.search(/(?:@\w+(?:\([^\n]*\))?\s*)+$/);
    if (decoStart >= 0) start = decoStart;
    const { list: cls, end } = readDecorators(text, start);
    const header = /export\s+class\s+(\w+)/.exec(text.slice(end));
    if (!header) continue;
    const className = header[1];
    const ctrl = cls.find((d) => d.name === 'Controller');
    const prefixes = /^\s*\[/.test(ctrl.args) ? strs(ctrl.args) : [str(ctrl.args) ?? ''];
    const classFlags = {};
    let classOffice = null, classPlatform = null, classAreas = null;
    for (const d0 of cls) {
      const d = { name: d0.name, args: resolveArgs(d0.args) };
      if (FLAG[d.name]) classFlags[FLAG[d.name]] = true;
      if (d.name === 'RequireOffice') classOffice = str(d.args);
      if (d.name === 'RequirePlatform') classPlatform = str(d.args);
      if (d.name === 'RequirePlatformAreas') classAreas = strs(d.args);
    }
    // limite da classe: próximo "export class" ou fim do arquivo
    const bodyStart = end + header.index;
    const nextClass = text.indexOf('export class', bodyStart + 12);
    const body = text.slice(bodyStart, nextClass < 0 ? text.length : nextClass);
    const dre = /@(?:Get|Post|Put|Patch|Delete|All|Sse)\(/g;
    let dm;
    const seen = new Set();
    while ((dm = dre.exec(body))) {
      // ignora comentários; o bloco começa no primeiro decorator imediatamente anterior (mesma linha ou acima)
      const lineStart = body.lastIndexOf('\n', dm.index) + 1;
      const lineText = body.slice(lineStart, dm.index).trim();
      if (lineText.startsWith('//') || lineText.startsWith('*') || lineText.startsWith('/*')) continue;
      let back = dm.index;
      for (;;) {
        let j = back - 1;
        for (;;) {
          while (j >= 0 && /\s/.test(body[j])) j--;
          if (body[j] === '/' && body[j - 1] === '*') { j = body.lastIndexOf('/*', j - 2) - 1; continue; }
          break;
        }
        if (body[j] !== ')') break;
        let depth = 0, k = j;
        for (; k >= 0; k--) {
          if (body[k] === ')') depth++;
          else if (body[k] === '(') { depth--; if (depth === 0) break; }
        }
        const name = /@(\w+)$/.exec(body.slice(Math.max(0, k - 80), k));
        if (!name) break;
        back = k - name[0].length;
      }
      if (seen.has(dm.index)) continue;
      seen.add(dm.index);
      const { list, end: e2 } = readDecorators(body, back);
      const sig = /^\s*(?:public\s+|private\s+)?(?:async\s+)?(\w+)\s*\(/.exec(body.slice(e2));
      // parâmetros da assinatura
      let params = '';
      if (sig) {
        let k = e2 + sig[0].length, d = 1, q = null, a = k;
        for (; k < body.length && d > 0; k++) {
          const c = body[k];
          if (q) { if (c === '\\') k++; else if (c === q) q = null; continue; }
          if (c === "'" || c === '"' || c === '`') { q = c; continue; }
          if (c === '(') d++;
          if (c === ')') d--;
        }
        params = body.slice(a, k - 1);
      }
      const flags = { ...classFlags };
      let office = classOffice, platform = classPlatform, areas = classAreas, code = null, upload = null, verb = null, sub = null;
      for (const d0 of list) {
        const d1 = aliases[d0.name] ?? d0;
        const d = { name: d1.name, args: resolveArgs(d1.args) };
        if (HTTP[d.name]) { verb = HTTP[d.name]; sub = /^\s*\[/.test(d.args) ? strs(d.args) : [str(d.args) ?? '']; }
        if (FLAG[d.name]) flags[FLAG[d.name]] = true;
        if (d.name === 'RequireOffice') office = str(d.args);
        if (d.name === 'RequirePlatform') platform = str(d.args);
        if (d.name === 'RequirePlatformAreas') areas = strs(d.args);
        if (d.name === 'HttpCode') code = Number(d.args.trim()) || d.args.trim();
        if (d.name === 'UseInterceptors') upload = d.args.replace(/\s+/g, ' ').trim();
      }
      const bodyS = /@Body\(\s*zp\(\s*([\w.]+)/.exec(params)?.[1] ?? (/@Body\(/.test(params) ? 'raw' : null);
      const queryS = /@Query\(\s*zp\(\s*([\w.]+)/.exec(params)?.[1] ?? (/@Query\(/.test(params) ? 'raw' : null);
      for (const prefix of prefixes) for (const s of sub) {
        const full = ('/' + [prefix, s].filter(Boolean).join('/')).replace(/\/+/g, '/').replace(/\/$/, '') || '/';
        routes.push({
          method: verb, path: full, controller: className, handler: sig?.[1] ?? null, file: rel(f),
          status: code, public: !!flags.public, noTenant: !!flags.noTenant, duringInstall: !!flags.duringInstall,
          skipCsrf: !!flags.skipCsrf, allowReadOnly: !!flags.allowReadOnly, allowImpersonationWrite: !!flags.allowImpersonationWrite,
          portal: !!flags.portal, anySession: !!flags.anySession, office, platform, platformAreas: areas,
          bodySchema: bodyS, querySchema: queryS, upload,
        });
      }
    }
  }
}
routes.sort((a, b) => a.file.localeCompare(b.file));
fs.writeFileSync(path.join(out, 'rotas.json'), JSON.stringify(routes, null, 1));

// ------- Jobs -------
const jobs = [];
for (const f of files) {
  const text = fs.readFileSync(f, 'utf8');
  for (const m of text.matchAll(/\.(register|cron)\(\s*['"`]([\w.:-]+)['"`](?:\s*,\s*['"`]([^'"`]+)['"`])?/g)) jobs.push({ kind: m[1], name: m[2], pattern: m[3] ?? null, file: rel(f) });
  for (const m of text.matchAll(/\.enqueue\(\s*['"`]([\w.:-]+)['"`]([^;]{0,400})/g)) jobs.push({ kind: 'enqueue', name: m[1], opts: /attempts|jobId|delay|priority|removeOn|backoff/.test(m[2]) ? m[2].replace(/\s+/g, ' ').slice(0, 300) : null, file: rel(f) });
}
fs.writeFileSync(path.join(out, 'jobs.json'), JSON.stringify(jobs, null, 1));

// ------- Models -------
const schema = fs.readFileSync(path.join(src, 'apps/api/prisma/schema.prisma'), 'utf8');
const models = [];
for (const m of schema.matchAll(/^model\s+(\w+)\s*\{([\s\S]*?)^\}/gm)) {
  const fields = [];
  for (const line of m[2].split('\n')) {
    const t = line.trim();
    if (!t || t.startsWith('//') || t.startsWith('@@')) continue;
    const fm = /^(\w+)\s+([\w]+)(\[\])?(\?)?\s*(.*)$/.exec(t);
    if (fm) fields.push({ name: fm[1], type: fm[2], list: !!fm[3], optional: !!fm[4], attrs: fm[5] });
  }
  models.push({ name: m[1], tenant: fields.some((f) => f.name === 'tenantId'), fields: fields.length });
}
fs.writeFileSync(path.join(out, 'models.json'), JSON.stringify(models, null, 1));

// ------- Telas (rotas do frontend) -------
const web = path.join(src, 'apps/web/src');
const screens = [];
for (const f of walk(web).filter((x) => /routes\.tsx$|router\.tsx$/.test(x))) {
  const text = fs.readFileSync(f, 'utf8');
  for (const m of text.matchAll(/path:\s*['"`]([^'"`]+)['"`]/g)) screens.push({ file: rel(f), path: m[1] });
}
fs.writeFileSync(path.join(out, 'telas.json'), JSON.stringify(screens, null, 1));

// ------- Resumo -------
const byModule = {};
for (const r of routes) {
  const k = r.file.split('/').slice(4, 5)[0] || r.file;
  (byModule[k] ??= 0); byModule[k]++;
}
console.log(JSON.stringify({
  rotas: routes.length,
  publicas: routes.filter((r) => r.public).length,
  plataforma: routes.filter((r) => r.platform).length,
  portal: routes.filter((r) => r.portal).length,
  semMetodoIdentificado: routes.filter((r) => !r.handler).length,
  porModulo: byModule,
  jobs: { register: jobs.filter((j) => j.kind === 'register').length, cron: jobs.filter((j) => j.kind === 'cron').length, enqueue: jobs.filter((j) => j.kind === 'enqueue').length },
  models: models.length, modelsTenant: models.filter((m) => m.tenant).length,
  telas: screens.length,
}, null, 1));
