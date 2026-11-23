import { describe, expect, it } from 'vitest';

/**
 * Escala de pesos da identidade visual: 400 no corpo, títulos e subtítulos, 500 em legendas e ações sem fundo e 600 em
 * destaques, todos na SF Pro Text. O mural público segue a tipografia do SEEU nos resumos e títulos.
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

describe('pesos de fonte', () => {
  it('usa 400, 500 e 600 e reserva o leve e o negrito do SEEU ao CSS das notícias públicas', () => {
    const offenders = Object.entries(sources).flatMap(([file, text]) =>
      text.split('\n').flatMap((line, index) =>
        FORBIDDEN.flatMap((pattern) => [...line.matchAll(pattern)]
          .filter(([match]) => !(file === '/src/layouts/PublicNews.css' && ['font-weight: 300', 'font-weight: 700'].includes(match)))
          .map((m) => `${file}:${index + 1} ${m[0]}`)),
      ),
    );
    expect(Object.keys(sources).length).toBeGreaterThan(100);
    expect(offenders).toEqual([]);
  });
});
