// Mantém o comando público e verifica cores e referências de tokens em todo o frontend.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, extname, resolve } from 'node:path';
import { inspectTokenUsage } from './usage.mjs';
import { isLayoutToken } from './resolve.mjs';

/** Variáveis do tema padrão do Tailwind (usadas pelos componentes shadcn/ui), quando o app o instala. */
function tailwindThemeTokens(roots) {
  for (const root of roots) {
    try {
      const theme = readFileSync(
        createRequire(join(resolve(root), 'index.js')).resolve('tailwindcss/theme.css'),
        'utf8',
      );
      return [...theme.matchAll(/--([\w-]+)\s*:/g)].map((match) => match[1]);
    } catch {
      // Tailwind ausente a partir desta pasta; tenta a próxima.
    }
  }
  return [];
}

const files = [];
const visit = (path) => {
  if (statSync(path).isDirectory()) {
    // A CLI do Console Admin tem o desenho próprio, com escopo e camadas dela (docs/modulos/cli.md).
    if (path.endsWith('modules/superadmin/pages/cli')) return;
    if (path.includes('node_modules') || path.endsWith('dist')) return;
    for (const file of readdirSync(path)) visit(join(path, file));
  } else if (['.ts', '.tsx', '.css'].includes(extname(path)))
    files.push({ path, source: readFileSync(path, 'utf8') });
};
process.argv.slice(2).forEach(visit);
const tokens = JSON.parse(readFileSync(new URL('./tokens.json', import.meta.url), 'utf8'));
// O frontend importa @orvya/tokens/layout.css e identity.css; os demais grupos não existem no navegador.
const problems = inspectTokenUsage(files, tokens, tailwindThemeTokens(process.argv.slice(2)), {
  exported: (name) => isLayoutToken(name) || name.startsWith('identity-'),
});
// A identidade usada pelo app precisa ser a saída atual do mesmo gerador.
const identityCss = `/* Identidade gerada de packages/tokens/tokens.json. */\n:root {\n${Object.entries(
  tokens.identity,
)
  .map(([name, value]) => `  --identity-${name}: ${value};`)
  .join('\n')}\n}\n`;
for (const target of ['./dist/identity.css']) {
  try {
    if (readFileSync(new URL(target, import.meta.url), 'utf8') !== identityCss)
      problems.push(`${target}: identidade desatualizada; gere packages/tokens/build.mjs`);
  } catch {
    problems.push(`${target}: identidade ausente; gere packages/tokens/build.mjs`);
  }
}
if (problems.length) {
  console.error(`Use tokens de packages/tokens:\n${problems.join('\n')}`);
  process.exit(1);
}
console.log(`lint-ui-tokens: ${files.length} arquivos verificados`);
