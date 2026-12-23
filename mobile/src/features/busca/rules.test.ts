import { canSearch, groupResults, highlight, subtitleOf } from './rules';
import type { SearchResult, SearchType } from './types';

const marked = (text: string, term: string) =>
  highlight(text, term)
    .map((part) => (part.match ? `[${part.text}]` : part.text))
    .join('');

test('destaca o que foi digitado sem diferenciar acentos nem maiúsculas', () => {
  expect(marked('José da Conceição', 'jose')).toBe('[José] da Conceição');
  expect(marked('José da Conceição', 'CAO')).toBe('José da Concei[ção]');
  expect(marked('ana, Ana e Mariana', 'ana')).toBe('[ana], [Ana] e Mari[ana]');
  expect(marked('Ficha 0001 · 1000001-11', '0001')).toBe('Ficha [0001] · 100[0001]-11');
  expect(marked('Contrato 👍 Lima', 'lima')).toBe('Contrato 👍 [Lima]');
  // Letra e acento separados, como em nomes de arquivo do iPhone.
  expect(marked('José'.normalize('NFD'), 'jose')).toBe('[José]');
  expect(marked('José', '')).toBe('José');
  expect(marked('José', 'x')).toBe('José');
});

test('pesquisa a partir de 2 letras ou pelo número da ficha', () => {
  expect(['a', '', '0'].map(canSearch)).toEqual([false, false, false]);
  expect(['ab', '7', '#12', 'Ficha 3'].map(canSearch)).toEqual([true, true, true, true]);
});

test('a instância do recurso aparece por extenso', () => {
  const appeal = (subtitle: string | null) => subtitleOf({ subtitle } as SearchResult);
  expect(appeal('SUPREME')).toBe('Supremo');
  expect(appeal('1000001-11.2026.8.26.0100')).toBe('1000001-11.2026.8.26.0100');
  expect(appeal(null)).toBeNull();
});

test('agrupa com os contatos logo depois dos processos, até cinco por tipo', () => {
  const result = (type: SearchType, n: number) => ({ id: `${type}-${n}`, type }) as SearchResult;
  const groups = groupResults([
    ...[1, 2, 3, 4, 5, 6].map((n) => result('lawsuit', n)),
    result('appeal', 1),
    result('task', 1),
    result('consultation', 1),
    result('contact', 1),
  ]);
  expect(groups.map(({ title, data, more }) => [title, data.length, more])).toEqual([
    ['Processos judiciais', 5, true],
    ['Contatos', 1, false],
    ['Atendimentos', 1, false],
    ['Tarefas', 1, false],
    ['Recursos', 1, false],
  ]);
});
