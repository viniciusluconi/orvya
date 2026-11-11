// Gera docs/MATRIZ_DE_COBERTURA.md comparando o inventário do código original com as rotas e jobs do Laravel.
// Uso (Docker em execução): node scripts/tools/coverage.mjs [arquivo.json com a saída de orvya:routes]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '../..');
const docs = path.join(root, 'docs');
const read = (name) => JSON.parse(fs.readFileSync(path.join(docs, 'inventario', name), 'utf8'));
const origin = read('rotas.json');
const originJobs = read('jobs.json');
const statusFile = path.join(docs, 'inventario', 'estados.json');
const manual = fs.existsSync(statusFile) ? JSON.parse(fs.readFileSync(statusFile, 'utf8')) : {};

const raw = process.argv[2]
  ? fs.readFileSync(process.argv[2], 'utf8')
  : execFileSync('docker', ['compose', '--project-directory', root, 'run', '--rm', '--no-deps', '-T', 'setup', 'php', 'artisan', 'orvya:routes'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 });
const current = JSON.parse(raw.slice(raw.indexOf('{"routes"')));

const norm = (p) => p.replace(/^\/?api\/v1/, '').replace(/^\/?/, '/').replace(/\/$/, '').replace(/:[A-Za-z0-9_]+/g, '{}').replace(/\{[^}]+\}/g, '{}') || '/';
const key = (method, p) => `${method} ${norm(p)}`;
const moduleOf = (file) => /modules\/([^/]+)\//.exec(file)?.[1] ?? 'core';
// Módulos removidos por decisão do responsável (estados.json) não entram nos totais nem nas listas de ausentes.
const excluded = (name) => /^(fora do escopo|removido)/.test(manual[name] ?? '');
const laravelByKey = new Map(current.routes.map((r) => [key(r.method, r.uri), r]));
// Rotas removidas dentro de módulos mantidos (estados.json, `$rotasRemovidas`, "MÉTODO /caminho" do original).
const removedRoutes = new Set((manual.$rotasRemovidas ?? []).map((r) => { const [m, ...p] = r.split(' '); return key(m, p.join(' ')); }));
const FLAGS = ['public', 'noTenant', 'duringInstall', 'skipCsrf', 'allowReadOnly', 'allowImpersonationWrite', 'portal', 'anySession', 'office', 'platform'];

const modules = new Map();
const missing = [];
const mismatched = [];
const seen = new Set();
for (const r of origin) {
  const method = r.method === 'SSE' ? 'GET' : r.method;
  const k = key(method, r.path);
  seen.add(k);
  const name = moduleOf(r.file);
  const m = modules.get(name) ?? { total: 0, done: 0, mismatch: 0 };
  modules.set(name, m);
  m.total++;
  const found = laravelByKey.get(k);
  if (!found && excluded(name)) continue;
  if (!found && removedRoutes.has(k)) {
    m.total--;
    m.removed = (m.removed ?? 0) + 1;
    continue;
  }
  if (!found) {
    missing.push(`${method} ${r.path} (${name})`);
    continue;
  }
  m.done++;
  const diffs = [];
  for (const flag of FLAGS) {
    const a = r[flag] ?? (typeof r[flag] === 'boolean' ? false : null);
    const b = found[flag] ?? null;
    if ((a || null) !== (b || null)) diffs.push(`${flag}: ${JSON.stringify(a)} → ${JSON.stringify(b)}`);
  }
  if (JSON.stringify(r.platformAreas ?? null) !== JSON.stringify(found.platformAreas ?? null)) diffs.push(`platformAreas: ${JSON.stringify(r.platformAreas)} → ${JSON.stringify(found.platformAreas)}`);
  if (r.status !== null && Number(r.status) !== found.status) diffs.push(`status: ${r.status} → ${found.status}`);
  if (diffs.length) {
    m.mismatch++;
    mismatched.push(`${method} ${r.path}: ${diffs.join('; ')}`);
  }
}
const extras = current.routes.filter((r) => !seen.has(key(r.method, r.uri))).map((r) => `${r.method} /${r.uri.replace(/^api\/v1\//, '')} → ${r.action.replace('App\\Modules\\', '')}`);

const handlers = new Set(current.handlers);
const crons = new Map(current.crons.map((c) => [c.name, c.pattern]));
const jobLines = [];
// Jobs removidos com o recurso (estados.json, `$jobsRemovidos`), como as rotas avulsas.
const removedJobs = new Set(manual.$jobsRemovidos ?? []);
const declared = originJobs.filter((j) => j.kind !== 'enqueue' && !excluded(moduleOf(j.file)) && !removedJobs.has(j.name));
const missingJobs = [];
for (const j of declared) {
  const ok = handlers.has(j.name) && (j.kind !== 'cron' || crons.get(j.name) === j.pattern);
  if (!ok) missingJobs.push(`${j.name}${j.pattern ? ` (${j.pattern})` : ''}`);
}

const originModels = read('models.json').map((m) => m.name);
const removedModels = new Set(manual.$modelosRemovidos ?? []);
const modelsInScope = originModels.filter((n) => !removedModels.has(n));
const missingModels = modelsInScope.filter((n) => !fs.existsSync(path.join(root, 'backend', 'app', 'Models', `${n}.php`)));

const state = (name, m) => manual[name] ?? (m.done === 0 ? 'não iniciado' : m.done < m.total || m.mismatch ? 'em implementação' : 'implementado');
let md = '# Matriz de cobertura\n\nGerada por `scripts/tools/coverage.mjs`: compara as rotas e jobs do código original com os registrados no Laravel. Estados: não iniciado, em implementação, implementado, validado ou bloqueado. "Validado" depende de testes executados e é definido em `docs/inventario/estados.json`.\n\n';
const totals = [...modules.entries()].filter(([name]) => !excluded(name)).map(([, m]) => m).reduce((a, m) => ({ total: a.total + m.total, done: a.done + m.done, mismatch: a.mismatch + m.mismatch }), { total: 0, done: 0, mismatch: 0 });
const outOfScope = [...modules.entries()].filter(([name]) => excluded(name));
const removedIn = [...modules.entries()].filter(([name, m]) => !excluded(name) && m.removed);
if (outOfScope.length) md += `**Removido:** ${outOfScope.map(([name, m]) => `${name} (${m.total} rotas)`).join(', ')}${removedIn.length ? `, rotas avulsas em ${removedIn.map(([name, m]) => `${name} (${m.removed})`).join(', ')}` : ''} e ${removedModels.size} models; não entram nos totais.\n\n`;
md += `**Rotas:** ${totals.done} de ${totals.total} presentes; ${totals.mismatch} com divergência de autorização ou status. **Jobs:** ${declared.length - missingJobs.length} de ${declared.length} registrados. **Models:** ${modelsInScope.length - missingModels.length} de ${modelsInScope.length} gerados.\n\n`;
md += '| Módulo | Rotas originais | Presentes | Divergências | Estado |\n| --- | ---: | ---: | ---: | --- |\n';
for (const [name, m] of [...modules.entries()].sort()) md += `| ${name} | ${m.total} | ${m.done} | ${m.mismatch} | ${state(name, m)} |\n`;
const section = (title, list) => { md += `\n## ${title} (${list.length})\n\n`; md += list.length ? list.map((x) => `- \`${x}\``).join('\n') + '\n' : 'Nenhum.\n'; };
section('Rotas ausentes', missing);
section('Divergências de autorização ou status', mismatched);
section('Rotas sem correspondente no original', extras);
section('Jobs ausentes ou com agendamento diferente', missingJobs);
section('Models sem classe', missingModels);
fs.writeFileSync(path.join(docs, 'MATRIZ_DE_COBERTURA.md'), md);
console.log(JSON.stringify({ ...totals, missing: missing.length, extras: extras.length, jobsMissing: missingJobs.length, modelsMissing: missingModels.length }));
