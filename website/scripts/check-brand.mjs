// Lint dos arquivos de marca: SVGs externos precisam de cores literais, não herdam o CSS da página.
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { flattenTokens, resolveTokenValues } from '../../../packages/tokens/resolve.mjs';

const root = resolve(import.meta.dirname, '../../..');
const read = path => readFile(resolve(root, path), 'utf8');
const tokens = resolveTokenValues(flattenTokens(JSON.parse(await read('packages/tokens/tokens.json'))));
const brand = tokens['identity-brand'].toLowerCase();
const white = tokens['identity-primary-foreground'].toLowerCase();
const normalize = color => color?.toLowerCase() === 'white' ? '#ffffff' : color?.toLowerCase();
const paths = source => [...source.matchAll(/<path\b[^>]*\bd="([^"]+)"/g)].map(match => match[1]);
const canonical = await read('apps/web/public/brand/orvya-logo.svg');
const symbol = await read('apps/web/public/favicon.svg');
const problems = [];
let count = 0;
function check(condition, message) {
  count++;
  if (!condition) problems.push(message);
}
for (const [path, color, geometry] of [
  ['apps/web/public/brand/orvya-logo.svg', brand, canonical],
  ['apps/web/public/brand/orvya-logo-white.svg', white, canonical],
  ['apps/website/public/assets/orvya-logo.svg', brand, canonical],
  ['apps/website/public/assets/orvya-logo-white.svg', white, canonical],
  ['apps/web/public/favicon.svg', brand, symbol],
  ['apps/website/public/assets/orvya-symbol.svg', brand, symbol],
  ['apps/web/public/brand/orvya-symbol-white.svg', white, symbol],
]) {
  const source = await read(path);
  check(normalize(/<svg\b[^>]*\bfill="([^"]+)"/.exec(source)?.[1]) === color, `${path}: cor diferente do token de marca`);
  const paints = [...source.matchAll(/\b(?:fill|stroke)="([^"]+)"/gi)].map(match => normalize(match[1])).filter(paint => paint !== 'none');
  check(paints.every(paint => /^#[\da-f]{6}$/i.test(paint)), `${path}: pintura não coberta pelo lint de marca`);
  check(paints.every(paint => paint === color), `${path}: pintura interna divergente`);
  check(JSON.stringify(paths(source)) === JSON.stringify(paths(geometry)), `${path}: geometria divergente`);
}
const reactPaths = [...(await read('packages/ui/src/components/logoPaths.ts')).matchAll(/^  '([^']+)',?$/gm)].map(match => match[1]);
check(JSON.stringify(reactPaths) === JSON.stringify(paths(canonical)), 'Logo React: geometria divergente do SVG oficial');
const allowed = new Set(Object.entries(tokens).filter(([key]) => key.startsWith('identity-')).map(([, color]) => String(color).toLowerCase()));
for (const name of ['cases', 'growth', 'workflow']) {
  const source = await read(`apps/website/public/assets/orvya-${name}.svg`);
  const colors = [...source.matchAll(/(?:fill|stroke|stop-color)="(#[\da-f]{6})"/gi)].map(match => match[1].toLowerCase());
  check(colors.length > 0 && colors.every(color => allowed.has(color)), `Ilustração ${name}: cor fora da identidade`);
}
console.log(`lint-brand: ${count} verificações de SVG, ${problems.length} falhas`);
if (problems.length) { console.error(problems.join('\n')); process.exitCode = 1; }
