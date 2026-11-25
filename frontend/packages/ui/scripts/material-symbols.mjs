// Gera src/material-symbols.ts com os desenhos do Material Symbols Rounded (FILL 0, peso 200, GRAD 200 e tamanho óptico
// 24; close com peso 400 e search com peso 600, os dois com GRAD 0), baixados do release atual do Google Fonts (os mesmos
// SVGs de fonts.google.com/icons). O tamanho óptico 24 é o padrão do
// Material: glifo maior na caixa e traço mais encorpado que o do opsz 20, que nos 16–20 px da interface compacta deixava
// os ícones pequenos e apagados. Não use o repositório google/material-design-icons, que está defasado em alguns desenhos
// (share, label e table_view, por exemplo), nem os pacotes @material-symbols/svg-*, que trazem o tamanho óptico 48.
// O arquivo gerado é o próprio catálogo: sem argumentos, o script baixa de novo, na versão atual, os símbolos que ele já tem.
//
//   node scripts/material-symbols.mjs                  atualiza o catálogo para a versão atual do Google Fonts
//   node scripts/material-symbols.mjs nome …           inclui símbolos (nomes de fonts.google.com/icons)
//   node scripts/material-symbols.mjs --fill nome …    inclui também a variante preenchida (FILL 1), usada por `filled`
//   node scripts/material-symbols.mjs --remove nome …  tira símbolos (e as variantes preenchidas)
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Estilo e eixos do catálogo (Customize do fonts.google.com/icons): sem preenchimento, peso 200, GRAD 200 (alta ênfase)
// e tamanho óptico 24. Fechar (close, peso 400 desde 25/11/2026) e buscar (search, peso 600) são a exceção, com GRAD 0.
const STYLE = 'Rounded';
const OPSZ = 24;
const WGHT = 200;
const GRAD = 200;
const EXCEPTIONS = new Map([['close', { wght: 400, grad: 0 }], ['search', { wght: 600, grad: 0 }]]);
const FAMILY = `Material Symbols ${STYLE}`;
const SLUG = `materialsymbols${STYLE.toLowerCase()}`;
const CSS_API = `https://fonts.googleapis.com/css2?family=${FAMILY.replaceAll(' ', '+')}`;
// Pasta dos eixos no release: "default" e "fill1" no padrão; fora dele, como "wght300grad200" e "wght300grad200fill1"
// (GRAD negativo com N, como "gradN25").
function axesDir(name, fill) {
  const { wght, grad } = EXCEPTIONS.get(name) ?? { wght: WGHT, grad: GRAD };
  const base = `${wght === 400 ? '' : `wght${wght}`}${grad === 0 ? '' : `grad${grad < 0 ? `N${-grad}` : grad}`}`;
  return `${base}${fill ? 'fill1' : ''}` || 'default';
}
const SVG = (name, fill) => `https://fonts.gstatic.com/s/i/short-term/release/${SLUG}/${name}/${axesDir(name, fill)}/${OPSZ}px.svg`;
const LICENSE = 'https://raw.githubusercontent.com/google/material-design-icons/master/LICENSE';
const here = dirname(fileURLToPath(import.meta.url));
const target = join(here, '../src/material-symbols.ts');
const licenseTarget = join(here, '../material-symbols-LICENSE.txt');
const NAME = /^[a-z0-9_]+$/;
const PATH_DATA = /^[MmLlHhVvCcSsQqTtAaZz0-9.,\- ]+$/;

// Catálogo atual, lido do arquivo gerado.
const current = existsSync(target) ? readFileSync(target, 'utf8') : '';
function namesIn(declaration) {
  const start = current.indexOf(declaration);
  if (start < 0) return [];
  const body = current.slice(start, current.indexOf('\n}', start));
  return [...body.matchAll(/^ {2}'?([a-z0-9_]+)'?: '/gm)].map((match) => match[1]);
}
const symbols = new Set(namesIn('export const MATERIAL_SYMBOLS = {'));
const filled = new Set(namesIn('export const MATERIAL_SYMBOLS_FILLED'));

// Argumentos: nomes soltos entram no catálogo; depois de --fill ou --remove, os nomes seguem a opção.
let mode = 'add';
for (const arg of process.argv.slice(2)) {
  if (arg === '--fill') mode = 'fill';
  else if (arg === '--remove') mode = 'remove';
  else if (arg.startsWith('-')) throw new Error(`Opção desconhecida: ${arg}`);
  else if (!NAME.test(arg)) throw new Error(`Nome inválido: ${arg} (use o nome do símbolo, como "calendar_month").`);
  else if (mode === 'remove') {
    symbols.delete(arg);
    filled.delete(arg);
  } else {
    symbols.add(arg);
    if (mode === 'fill') filled.add(arg);
  }
}
if (!symbols.size) throw new Error('Catálogo vazio: informe os nomes dos símbolos.');

// Arredonda o desenho para inteiros da grade de 960 (meia unidade é 0,01 px num ícone de 20 px) sem acumular erro: cada
// ponto vem da posição exata do desenho original, e os comandos relativos medem a distância entre pontos já
// arredondados. No T, o controle implícito é o reflexo do anterior; quando o reflexo arredondado se afasta mais de uma
// unidade do original, o trecho vira Q com o controle explícito. Os desenhos do Google usam só M, L, H, V, Q, T e Z;
// outro comando interrompe o script em vez de gerar um ícone torto.
function compact(d) {
  const tokens = d.match(/[A-Za-z]|-?(?:\d+\.?\d*|\.\d+)/g) ?? [];
  const ARITY = { M: 2, L: 2, T: 2, Q: 4, H: 1, V: 1, Z: 0 };
  const round = (n) => Math.round(n) || 0;
  let out = '';
  let last = '';
  // Repete o comando anterior sem a letra, como no desenho original; M e Z sempre levam a letra.
  const write = (letter, values) => {
    let text = letter === last && !/[MmZz]/.test(letter) ? '' : letter;
    for (const [index, value] of values.entries()) text += (index > 0 || text === '') && value >= 0 ? ` ${value}` : String(value);
    out += text;
    last = letter;
  };
  // o* = desenho original (exato); q* = desenho arredondado, como o navegador vai ler; cp = último controle quadrático.
  let ox = 0, oy = 0, qx = 0, qy = 0, osx = 0, osy = 0, qsx = 0, qsy = 0;
  let ocp = null, qcp = null;
  let i = 0, command = '';
  while (i < tokens.length) {
    if (/[A-Za-z]/.test(tokens[i])) command = tokens[i++];
    const upper = command.toUpperCase();
    if (!(upper in ARITY)) throw new Error(`Comando de desenho não previsto: ${command}`);
    const rel = command !== upper;
    if (upper === 'Z') {
      write(command, []);
      [ox, oy, qx, qy, ocp, qcp] = [osx, osy, qsx, qsy, null, null];
      continue;
    }
    const args = tokens.slice(i, i + ARITY[upper]).map(Number);
    i += ARITY[upper];
    if (args.length !== ARITY[upper] || args.some(Number.isNaN)) throw new Error(`Desenho incompleto: ${d.slice(0, 80)}`);
    const at = (k) => (rel ? (k % 2 ? oy : ox) + args[k] : args[k]);
    const to = (value, axis) => (rel ? value - (axis ? qy : qx) : value);
    if (upper === 'H' || upper === 'V') {
      const exact = rel ? (upper === 'H' ? ox : oy) + args[0] : args[0];
      const value = round(exact);
      write(command, [to(value, upper === 'V')]);
      if (upper === 'H') [ox, qx] = [exact, value];
      else [oy, qy] = [exact, value];
      ocp = qcp = null;
      continue;
    }
    const ex = at(args.length - 2), ey = at(args.length - 1);
    const qex = round(ex), qey = round(ey);
    if (upper === 'M' || upper === 'L') {
      write(command, [to(qex, false), to(qey, true)]);
      if (upper === 'M') {
        [osx, osy, qsx, qsy] = [ex, ey, qex, qey];
        command = rel ? 'l' : 'L';
      }
      ocp = qcp = null;
    } else if (upper === 'Q') {
      const cx = at(0), cy = at(1);
      const qc = [round(cx), round(cy)];
      write(command, [to(qc[0], false), to(qc[1], true), to(qex, false), to(qey, true)]);
      [ocp, qcp] = [[cx, cy], qc];
    } else {
      const exactControl = ocp ? [2 * ox - ocp[0], 2 * oy - ocp[1]] : [ox, oy];
      const implicitControl = qcp ? [2 * qx - qcp[0], 2 * qy - qcp[1]] : [qx, qy];
      if (Math.abs(implicitControl[0] - exactControl[0]) <= 1 && Math.abs(implicitControl[1] - exactControl[1]) <= 1) {
        write(command, [to(qex, false), to(qey, true)]);
        qcp = implicitControl;
      } else {
        const qc = [round(exactControl[0]), round(exactControl[1])];
        write(rel ? 'q' : 'Q', [to(qc[0], false), to(qc[1], true), to(qex, false), to(qey, true)]);
        qcp = qc;
      }
      ocp = exactControl;
    }
    [ox, oy, qx, qy] = [ex, ey, qex, qey];
  }
  return out;
}

async function download(url) {
  const response = await fetch(url, { headers: { 'User-Agent': 'material-symbols-generator' } });
  if (response.status === 404) return undefined;
  if (!response.ok) throw new Error(`Falha ao baixar ${url}: HTTP ${response.status}.`);
  return response.text();
}
async function glyph(name, fill) {
  const url = SVG(name, fill);
  const svg = await download(url);
  if (svg === undefined) throw new Error(`"${name}" não existe no ${FAMILY}${fill ? ' preenchido' : ''} (${url}).`);
  const d = svg.match(/^<svg [^>]*viewBox="0 -960 960 960"[^>]*><path d="([^"]+)"\/><\/svg>\s*$/)?.[1];
  if (!d || !PATH_DATA.test(d)) throw new Error(`Formato inesperado em ${url}: ${svg.slice(0, 160)}`);
  return compact(d);
}
async function mapLimited(items, limit, task) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

// Versão da família no Google Fonts (o caminho da fonte servida pela API, como /materialsymbolsrounded/v280/).
const version = (await download(CSS_API))?.match(new RegExp(`/${SLUG}/(v\\d+)/`))?.[1];
if (!version) throw new Error(`Versão do ${FAMILY} não encontrada em ${CSS_API}.`);
const names = [...symbols].sort();
const fills = [...filled].sort();
const outlines = await mapLimited(names, 16, (name) => glyph(name, false));
const solids = await mapLimited(fills, 16, (name) => glyph(name, true));
const license = await download(LICENSE);
if (!license?.includes('Apache License')) throw new Error(`Licença não encontrada em ${LICENSE}.`);

const key = (name) => (/^[a-z_][a-z0-9_]*$/.test(name) ? name : `'${name}'`);
const source = [
  '// Gerado por packages/ui/scripts/material-symbols.mjs — não editar à mão.',
  `// ${FAMILY} © Google, Apache License 2.0 (packages/ui/material-symbols-LICENSE.txt). Eixos: FILL 0, peso ${WGHT},`,
  `// GRAD ${GRAD} e tamanho óptico ${OPSZ} (${[...EXCEPTIONS].map(([name, axes]) => `${name} com peso ${axes.wght} e GRAD ${axes.grad}`).join('; ')}), na grade de 960`,
  `// (viewBox "0 -960 960 960"); cada valor é o \`d\` do desenho.`,
  '',
  'export const MATERIAL_SYMBOLS_SOURCE = {',
  `  family: '${FAMILY}',`,
  `  version: '${version}',`,
  `  url: 'https://fonts.google.com/icons?icon.style=${STYLE}',`,
  `  axes: { FILL: 0, wght: ${WGHT}, GRAD: ${GRAD}, opsz: ${OPSZ} },`,
  `  exceptions: { ${[...EXCEPTIONS].map(([name, axes]) => `${name}: { wght: ${axes.wght}, GRAD: ${axes.grad} }`).join(', ')} },`,
  '} as const;',
  '',
  'export const MATERIAL_SYMBOLS = {',
  ...names.map((name, index) => `  ${key(name)}: '${outlines[index]}',`),
  '} satisfies Record<string, string>;',
  '',
  'export type MaterialSymbolName = keyof typeof MATERIAL_SYMBOLS;',
  '',
  '/** Variante preenchida (FILL 1) dos símbolos exibidos no estado selecionado (`filled`). */',
  'export const MATERIAL_SYMBOLS_FILLED: Partial<Record<MaterialSymbolName, string>> = {',
  ...fills.map((name, index) => `  ${key(name)}: '${solids[index]}',`),
  '};',
  '',
].join('\n');
writeFileSync(target, source);
writeFileSync(licenseTarget, license);
console.log(`material-symbols: ${names.length} símbolos (${fills.length} preenchidos), ${FAMILY} ${version}.`);
