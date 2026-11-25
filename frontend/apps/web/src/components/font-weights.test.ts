import { describe, expect, it } from 'vitest';

/**
 * Escala de pesos da identidade visual (docs/identidade-visual): 400 no corpo, nos títulos, nos botões de texto, nos links
 * e nos nomes das listas, 500 nas legendas, no item atual da navegação, nos títulos de atividade e nos badges e 600 nos
 * destaques, números grandes, cabeçalhos de tabela e botões com fundo (como no Astrea), todos na Akzidenz Grotesk. O mural
 * público segue a tipografia do SEEU nos resumos e títulos.
 */
const sources: Record<string, string> = {
  ...import.meta.glob<string>(['/src/**/*.{ts,tsx,css}', '!/src/**/*.test.{ts,tsx}'], { query: '?raw', import: 'default', eager: true }),
  ...import.meta.glob<string>(['../../../../packages/ui/src/**/*.{ts,tsx,css}', '!../../../../packages/ui/src/**/*.test.{ts,tsx}'], { query: '?raw', import: 'default', eager: true }),
};

const FORBIDDEN = [
  /(?<![\w-])font-(thin|extralight|light|bold|extrabold|black)(?![\w-])/g,
  /(?<![\w-])font-\[\d+\]/g,
  /font-weight:\s*(?!400\b|500\b|600\b|normal\b|inherit\b)[\w-]+/g,
  /fontWeight:[^,}]*?(?:\b(?!400\b|500\b|600\b)\d{3}\b|['"](?:bold|bolder|lighter)['"])/g,
];

/**
 * Componentes que viram `[data-slot='button']`, a quem as regras de styles/global.css (fora das camadas do Tailwind) dão
 * 400 nos botões de texto e 600 nos botões com fundo: `font-medium` ou `font-semibold` na própria tag não chegam à tela
 * sem o `!`. As colunas ordenáveis (`data-table-sort`) recebem o 600 do cabeçalho de outra regra global.
 */
const BUTTON_TAG = /<(?:Button|ShadButton|ShadcnButton|AppButton|ActionButton|IconButton|CalendarDayButton)\b/g;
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
  it('usa 400, 500 e 600 e reserva o leve e o negrito do SEEU ao CSS das notícias públicas', () => {
    // As declarações @font-face dizem a faixa de pesos que cada arquivo da fonte atende (ex.: a Light, de 100 a 300), não
    // um peso usado na tela.
    const offenders = Object.entries(sources).flatMap(([file, text]) =>
      text.split('\n').flatMap((line, index) => line.includes('@font-face') ? [] :
        FORBIDDEN.flatMap((pattern) => [...line.matchAll(pattern)]
          .filter(([match]) => !(file === '/src/layouts/PublicNews.css' && ['font-weight: 300', 'font-weight: 700'].includes(match)))
          .map((m) => `${file}:${index + 1} ${m[0]}`)),
      ),
    );
    expect(Object.keys(sources).length).toBeGreaterThan(100);
    expect(offenders).toEqual([]);
  });

  it('não declara em botão um peso que a regra global de 400 anularia', () => {
    const tags: { file: string; line: number; tag: string }[] = [];
    for (const [file, text] of Object.entries(sources)) {
      if (!file.endsWith('.tsx')) continue;
      for (let match = BUTTON_TAG.exec(text); match; match = BUTTON_TAG.exec(text))
        tags.push({ file, line: text.slice(0, match.index).split('\n').length, tag: openingTag(text, match.index) });
    }
    const offenders = tags
      .filter(({ tag }) => BUTTON_WEIGHT.test(tag) && !tag.includes('data-table-sort'))
      .map(({ file, line }) => `${file}:${line}`);
    expect(tags.length).toBeGreaterThan(100);
    expect(offenders).toEqual([]);
  });
});
