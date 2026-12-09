import { describe, expect, it } from 'vitest';

/** Pesos da Inter na interface (desde 29/11/2026): 400 para o texto regular e a navegação lateral e 500 para destaque. */
const sources: Record<string, string> = {
  ...import.meta.glob<string>(['/src/**/*.{ts,tsx,css}', '!/src/**/*.test.{ts,tsx}'], {
    query: '?raw',
    import: 'default',
    eager: true,
  }),
  ...import.meta.glob<string>(
    ['../../../../packages/ui/src/**/*.{ts,tsx,css}', '!../../../../packages/ui/src/**/*.test.{ts,tsx}'],
    { query: '?raw', import: 'default', eager: true },
  ),
};

const FORBIDDEN = [
  /(?<![\w-])font-(thin|extralight|light|bold|extrabold|black)(?![\w-])/g,
  /(?<![\w-])font-\[\d+\]/g,
  /font-weight:\s*(?!400\b|500\b|normal\b|inherit\b)[\w-]+/g,
  /fontWeight:[^,}]*?(?:\b(?!400\b|500\b)\d{3}\b|['"](?:bold|bolder|lighter)['"])/g,
];

/**
 * Componentes que viram `[data-slot='button']`, a quem as regras de styles/global.css (fora das camadas do Tailwind) dão
 * o peso de todos os botões (o Medium com contorno): `font-medium` ou `font-semibold` na própria tag não chegam à tela
 * sem o `!`. As colunas ordenáveis (`data-table-sort`) recebem o 500 do cabeçalho de outra regra global.
 */
const BUTTON_TAG =
  /<(?:Button|ShadButton|ShadcnButton|AppButton|ActionButton|IconButton|CalendarDayButton)\b/g;
const BUTTON_WEIGHT = /(?<![\w-])font-(?:medium|semibold)(?![\w!-])/;

/** Tag de abertura a partir do `<`, até o `>` que fica fora de chaves e de aspas (as props podem ocupar várias linhas). */
function openingTag(text: string, start: number) {
  let depth = 0;
  let quote = '';
  for (let i = start + 1; i < text.length; i++) {
    const char = text[i];
    if (quote) {
      if (char === quote && text[i - 1] !== '\\') quote = '';
    } else if (char === '"' || char === "'" || char === '`') quote = char;
    else if (char === '{') depth++;
    else if (char === '}') depth--;
    else if (char === '>' && depth === 0) return text.slice(start, i + 1);
  }
  return text.slice(start);
}

describe('pesos de fonte', () => {
  it('usa 400 e 500 na interface, e 700 só nos cabeçalhos das listas', () => {
    // As declarações @font-face dizem a faixa de pesos que cada arquivo da fonte atende (ex.: a Light, de 100 a 300), não
    // um peso usado na tela.
    const offenders = Object.entries(sources).flatMap(([file, text]) =>
      text
        .split('\n')
        .flatMap((line, index) =>
          line.includes('@font-face') ||
          (line.startsWith(':is(.sidebar-nav-item,') && line.endsWith('{ font-weight: 400; }')) ||
          (line.startsWith(":is([data-slot='table-head'],") &&
            line.endsWith('font-size: 11px; font-weight: 700; }'))
            ? []
            : FORBIDDEN.flatMap((pattern) =>
                [...line.matchAll(pattern)].map((m) => `${file}:${index + 1} ${m[0]}`),
              ),
        ),
    );
    expect(Object.keys(sources).length).toBeGreaterThan(100);
    expect(offenders).toEqual([]);
  });

  it('não declara em botão um peso que a regra global dos botões anularia', () => {
    const tags: { file: string; line: number; tag: string }[] = [];
    for (const [file, text] of Object.entries(sources)) {
      if (!file.endsWith('.tsx')) continue;
      for (let match = BUTTON_TAG.exec(text); match; match = BUTTON_TAG.exec(text))
        tags.push({
          file,
          line: text.slice(0, match.index).split('\n').length,
          tag: openingTag(text, match.index),
        });
    }
    const offenders = tags
      .filter(({ tag }) => BUTTON_WEIGHT.test(tag) && !tag.includes('data-table-sort'))
      .map(({ file, line }) => `${file}:${line}`);
    expect(tags.length).toBeGreaterThan(100);
    expect(offenders).toEqual([]);
  });
});
