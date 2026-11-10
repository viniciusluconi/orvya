// Gera dist/tokens.css (CSS custom properties) e dist/tokens.ts a partir de tokens.json (doc 02 §2).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { flattenTokens, isLayoutToken, resolveTokenValues } from './resolve.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const tokens = JSON.parse(readFileSync(join(here, 'tokens.json'), 'utf8'));
const flat = flattenTokens(tokens);
const vars = Object.entries(flat).map(([name, value]) => `  --${name}: ${value};`);
const values = resolveTokenValues(flat);

mkdirSync(join(here, 'dist'), { recursive: true });
writeFileSync(join(here, 'dist/tokens.css'), `/* Gerado por packages/tokens/build.mjs — não editar. */\n:root {\n${vars.join('\n')}\n}\n`);
const layoutVars = Object.entries(flat).filter(([name]) => isLayoutToken(name)).map(([name, value]) => `  --${name}: ${value};`);
writeFileSync(join(here, 'dist/layout.css'), `/* Medidas de layout da aplicação, sem cores, fontes ou raios. */\n:root {\n${layoutVars.join('\n')}\n}\n`);
const ts = [
  '// Gerado por packages/tokens/build.mjs — não editar.',
  `export const tokenValues = ${JSON.stringify(values, null, 2)} as const;`,
  'export type TokenName = keyof typeof tokenValues;',
  'export const cssVar = (name: TokenName) => `var(--${name})`;',
  '',
].join('\n');
writeFileSync(join(here, 'dist/tokens.ts'), ts);
writeFileSync(join(here, 'dist/flat.json'), JSON.stringify(values, null, 2));
const identity = `/* Identidade gerada de packages/tokens/tokens.json. */\n:root {\n${Object.entries(flat).filter(([name]) => name.startsWith('identity-')).map(([name, value]) => `  --${name}: ${value};`).join('\n')}\n}\n`;
writeFileSync(join(here, 'dist/identity.css'), identity);
const websiteIdentity = join(here, '../../apps/website/public/orvya-identity.css');
mkdirSync(dirname(websiteIdentity), { recursive: true });
writeFileSync(websiteIdentity, identity);
console.log(`tokens: ${vars.length} variáveis geradas`);
