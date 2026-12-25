// Gera src/components/illustrations.generated.ts com as ilustrações do web (packages/ui/src/components/illustrations.tsx) e
// src/theme/illustrationDay.generated.ts com as cores delas no tema claro.
// As cenas do web são elementos do navegador com classes de cor, que o React Native não desenha; aqui cada uma vira um
// SVG em texto, com o papel de cada cor ($paper, $line) no lugar dela. As cores do claro são as do web, já resolvidas a
// partir de packages/tokens/dist/flat.json; as do escuro são do tema do app.
//
// Uso, em mobile/, sempre que uma ilustração ou uma cor do web mudar:
//   node scripts/gerar-ilustracoes.mjs              grava o arquivo
//   node scripts/gerar-ilustracoes.mjs --conferir   só compara com o arquivo gravado; termina com erro se for diferente
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import prettier from 'prettier';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const { createElement } = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const path = (relative) => fileURLToPath(new URL(relative, import.meta.url));
const read = (relative) => readFileSync(path(relative), 'utf8');

const WEB = '../../frontend/packages/ui/src/components';
const OUTPUT = path('../src/components/illustrations.generated.ts');
const COLORS = path('../src/theme/illustrationDay.generated.ts');

/** Cenas de venda e do console interno, que não existem no app. */
const SKIPPED = ['plans', 'coupon', 'server'];

const tokens = JSON.parse(read('../../frontend/packages/tokens/dist/flat.json'));
const illustrationCss = read('../../frontend/packages/ui/illustrations.css');
const css = `${illustrationCss}\n${read('../../frontend/apps/web/src/styles/shadcn.css')}`;

/** Valor de uma variável do CSS do web. A primeira definição é a do tema claro; a cadeia termina sempre num token. */
function colorOf(variable) {
  if (tokens[variable]) return tokens[variable];
  const next = new RegExp(`^\\s*--${variable}:\\s*var\\(--([\\w-]+)\\);`, 'm').exec(css)?.[1];
  if (!next) throw new Error(`A cor --${variable} não chega a um token de packages/tokens.`);
  return colorOf(next);
}

/** Papel → cor do tema claro. */
const colors = new Map();
/** Classe → atributo do SVG: `i-*` preenche e `s-*` traça, com pontas e cantos redondos em todo traço. */
const attributes = new Map();
for (const [, name, property, value] of illustrationCss.matchAll(
  /^\.ill-art \.([\w-]+) \{\s*(fill|stroke): ([^;]+);\s*\}/gm,
)) {
  const variable = /^var\(--([\w-]+)\)$/.exec(value)?.[1];
  const role = variable?.replace(/^ill-/, '');
  if (role) colors.set(role, colorOf(variable));
  const paint = `${property}="${role ? `$${role}` : value}"`;
  attributes.set(
    name,
    property === 'stroke' ? `${paint} stroke-linecap="round" stroke-linejoin="round"` : paint,
  );
}

function loadScenes() {
  const { outputText } = ts.transpileModule(read(`${WEB}/illustrations.tsx`), {
    compilerOptions: {
      jsx: ts.JsxEmit.ReactJSX,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const loaded = { exports: {} };
  new Function('require', 'module', 'exports', outputText)(require, loaded, loaded.exports);
  return loaded.exports;
}

function toSvg(IllustrationArt, name) {
  return (
    renderToStaticMarkup(createElement(IllustrationArt, { name }))
      .replace(/ (?:data-illustration|aria-hidden|focusable)="[^"]*"/g, '')
      .replace(' class="ill-art"', '')
      .replace(/ class="([^"]*)"/g, (_, classes) =>
        classes
          .split(' ')
          .map((name) => {
            const attribute = attributes.get(name);
            if (!attribute) throw new Error(`A classe ${name} não está em illustrations.css.`);
            return ` ${attribute}`;
          })
          .join(''),
      )
      // Sobras de ponto flutuante das medidas calculadas (7.199999999999999).
      .replace(/-?\d*\.\d{4,}/g, (number) => String(Number(Number(number).toFixed(3))))
      .replace(/(<(\w+)[^<>]*)><\/\2>/g, '$1/>')
  );
}

async function generate() {
  const { ILLUSTRATIONS, IllustrationArt } = loadScenes();
  // `inbox` é o outro nome que o web dá à caixa vazia.
  const names = [...Object.keys(ILLUSTRATIONS), 'inbox'].filter((name) => !SKIPPED.includes(name));
  const source = `// Gerado por scripts/gerar-ilustracoes.mjs a partir das ilustrações do web. Não editar.
export type IllustrationName = ${names.map((name) => `'${name}'`).join(' | ')};

/** Cenas de 240×160, com o papel de cada cor (\`$paper\`) no lugar dela. */
export const ILLUSTRATIONS: Record<IllustrationName, string> = {
${names.map((name) => `'${name}': '${toSvg(IllustrationArt, name)}',`).join('\n')}
};
`;
  const palette = `// Gerado por scripts/gerar-ilustracoes.mjs a partir das cores do web. Não editar.
/** Cores das ilustrações no tema claro, por papel. */
export const illustrationDay = {
${[...colors].map(([role, color]) => `'${role}': '${color}',`).join('\n')}
};
`;
  return Promise.all(
    [
      [OUTPUT, source],
      [COLORS, palette],
    ].map(async ([file, text]) => [
      file,
      await prettier.format(text, { ...(await prettier.resolveConfig(file)), filepath: file }),
    ]),
  );
}

for (const [file, text] of await generate()) {
  if (!process.argv.includes('--conferir')) writeFileSync(file, text);
  else if (readFileSync(file, 'utf8') !== text) {
    console.error('As ilustrações do app estão diferentes do web. Rode: node scripts/gerar-ilustracoes.mjs');
    process.exitCode = 1;
  }
}
