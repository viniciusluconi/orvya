import { describe, expect, it } from 'vitest';

/**
 * Escala de pesos da identidade visual: 400 no corpo, 500 em subtítulos, legendas e ações sem fundo, e 600 em títulos,
 * botões e destaques (Museo Sans: 400 usa o corte 300, 500 o 500 e 600 o 700). Qualquer outro peso em classes, CSS ou
 * estilos inline quebra o padrão.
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
  it('usa apenas 400, 500 e 600', () => {
    const offenders = Object.entries(sources).flatMap(([file, text]) =>
      text.split('\n').flatMap((line, index) =>
        FORBIDDEN.flatMap((pattern) => [...line.matchAll(pattern)].map((m) => `${file}:${index + 1} ${m[0]}`)),
      ),
    );
    expect(Object.keys(sources).length).toBeGreaterThan(100);
    expect(offenders).toEqual([]);
  });
});
