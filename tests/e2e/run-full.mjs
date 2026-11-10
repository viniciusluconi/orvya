import { spawn } from 'node:child_process';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Estados incompatíveis são obrigatórios, nunca convertidos em skips/retries.
const root = dirname(fileURLToPath(import.meta.url));
const urls = ['E2E_BASE_URL', 'E2E_BUILT_URL', 'E2E_INSTALL_URL'].map(key => {
  if (!process.env[key]) throw new Error(`Configure ${key} para uma instalação sintética.`);
  return new URL(process.env[key]).origin;
});
if (urls[0] === urls[2] || urls[1] === urls[2]) throw new Error('A instalação pendente precisa de origem própria.');
if (!process.env.INSTALL_TOKEN) throw new Error('Configure INSTALL_TOKEN pelo ambiente privado.');
for (let i = 0; i < urls.length; i++) {
  const response = await fetch(`${urls[i]}/api/v1/install/status`, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`Destino ${i + 1} indisponível (${response.status}).`);
  const state = await response.json();
  if (state.completed !== (i !== 2)) throw new Error(`Estado de instalação incorreto no destino ${i + 1}.`);
}
const files = (await readdir(join(root, 'tests'), { recursive: true })).filter(f => f.endsWith('.spec.ts')).sort();
const special = new Set(['00-install.spec.ts', '06-performance.spec.ts', '07-development.spec.ts', '09-ui-hmr.spec.ts', '11-signatures.spec.ts', '31-search-api.spec.ts']);
const phases = [
  ['application', urls[1], files.filter(f => !special.has(f))],
  ['development', urls[0], ['07-development.spec.ts', '09-ui-hmr.spec.ts', '11-signatures.spec.ts', '31-search-api.spec.ts']],
  ['built', urls[1], ['06-performance.spec.ts']],
  ['installation', urls[2], ['00-install.spec.ts']],
];
const evidence = join(root, 'full-results');
await mkdir(evidence, { recursive: true });
let failed = false;
for (const [name, origin, specs] of phases) {
  const result = join(evidence, name);
  await mkdir(result, { recursive: true });
  console.log(`E2E ${name}: ${specs.length} arquivos, retries=0, todos os projetos configurados.`);
  const code = await new Promise((resolve, reject) => {
    const child = spawn('pnpm', ['exec', 'playwright', 'test', ...specs.map(f => `tests/${f}`), '--retries=0', '--workers=1', '--reporter=list,json,html', `--output=${join(result, 'artifacts')}`], {
      cwd: root, stdio: 'inherit', env: { ...process.env, E2E_BASE_URL: origin, ORVYA_DEV_E2E: '1', ORVYA_UI_HMR_E2E: '1', ORVYA_E2E_HOST_ACTIONS: '1', PLAYWRIGHT_JSON_OUTPUT_FILE: join(result, 'result.json'), PLAYWRIGHT_HTML_OUTPUT_DIR: join(result, 'html') },
    });
    child.once('error', reject); child.once('close', resolve);
  });
  // Um skip inesperado também invalida a rodada, mesmo se Playwright retorna zero.
  const { readFile } = await import('node:fs/promises');
  let stats;
  try { stats = JSON.parse(await readFile(join(result, 'result.json'), 'utf8')).stats; } catch { failed = true; }
  if (code !== 0 || !stats || stats.skipped || stats.flaky || stats.unexpected) failed = true;
  await writeFile(join(result, 'summary.json'), JSON.stringify({ name, code, stats }, null, 2));
}
process.exitCode = failed ? 1 : 0;
