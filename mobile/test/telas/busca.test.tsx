import { router, Stack } from 'expo-router';
import type { ComponentType } from 'react';
import { act, fireEvent, openScreen, screen, server, waitFor } from '../telas';
import { SearchScreen } from '@/features/busca/SearchScreen';

const result = (type: string, n: number, changes: object = {}) => ({
  id: `${type}-${n}`,
  type,
  typeLabel: type,
  title: `Resultado ${type} ${n}`,
  subtitle: null,
  link: `/app/contacts/${type}-${n}/data`,
  ...changes,
});

const RESULTS = [
  ...Array.from({ length: 7 }, (_, n) =>
    result('lawsuit', n, {
      title: `José Exemplo x Banco ${n}`,
      subtitle: `Ficha 000${n} · 1000001-11.2026.8.26.0100`,
      link: `/app/matters/m-${n}`,
    }),
  ),
  result('appeal', 1, {
    title: 'José Exemplo x Banco 1',
    subtitle: 'SECOND',
    link: '/app/matters/m-1?instance=i-1',
  }),
  result('hearing', 1, { title: 'Audiência de José', link: '/app/workspace?activity=a-1' }),
  result('consultation', 1, { link: '/app/consultations/at-1' }),
  result('contact', 1, { title: 'José Exemplo', subtitle: 'Cliente · Zé', link: '/app/contacts/c-1/data' }),
];

const openSearch = (url = '/busca', answers: Record<string, unknown> = {}) =>
  openScreen(
    url,
    { _layout: Stack as ComponentType, busca: SearchScreen },
    { 'GET /search': RESULTS, ...answers },
    { others: ['processos/[id]/index', 'atividades/[id]', 'atendimentos/[id]/index', 'contatos/[id]/index'] },
  );

const type = (text: string) => fireEvent.changeText(screen.getByLabelText('Pesquise algo…'), text);
const last = () => server.sent('GET /search').at(-1)!.query;

test('sem nada digitado, explica o que dá para procurar e não consulta', async () => {
  await openSearch();
  expect(await screen.findByText('Busque por processo, contato, atendimento, tarefa ou prazo.')).toBeTruthy();
  await type('a');
  expect(await screen.findByText('Digite ao menos 2 caracteres')).toBeTruthy();
  expect(server.sent('GET /search')).toHaveLength(0);
});

test('mostra cinco de cada tipo, com o que foi digitado em destaque, e abre o resultado na tela dele', async () => {
  await openSearch();
  await type('jose');
  expect(await screen.findByText('Processos judiciais')).toBeTruthy();
  expect(last().get('q')).toBe('jose');
  expect(last().get('type')).toBe('all');
  expect(screen.getAllByRole('button', { name: /^José Exemplo x Banco \d, Ficha/ })).toHaveLength(5);
  expect(screen.getAllByText('José')[0]).toBeTruthy();

  await fireEvent.press(screen.getByRole('button', { name: 'José Exemplo, Cliente, Zé' }));
  expect(screen).toHavePathname('/contatos/c-1');
  expect(server.missing).toEqual([]);
});

test('recurso e audiência abrem o processo e a atividade', async () => {
  await openSearch('/busca?q=jose', { 'GET /search': RESULTS.slice(7, 9) });
  // O recurso sem número mostra o grau por extenso.
  await fireEvent.press(await screen.findByRole('button', { name: 'José Exemplo x Banco 1, 2º Grau' }));
  expect(screen).toHavePathname('/processos/m-1');
  await act(async () => router.back());
  await fireEvent.press(screen.getByRole('button', { name: 'Audiência de José' }));
  expect(screen).toHavePathname('/atividades/a-1');
});

test('"Ver todos" abre a aba do tipo, com a lista completa', async () => {
  await openSearch('/busca?q=jose', {
    'GET /search': ({ query }: { query: URLSearchParams }) =>
      query.get('type') === 'lawsuit' ? RESULTS.filter(({ type }) => type === 'lawsuit') : RESULTS,
  });
  await fireEvent.press(await screen.findByRole('button', { name: 'Ver todos: Processos judiciais' }));
  await waitFor(() => expect(last().get('type')).toBe('lawsuit'));
  expect(await screen.findByText('7 resultados para “jose”')).toBeTruthy();
  expect(screen.getAllByRole('button', { name: /^José Exemplo x Banco \d, Ficha/ })).toHaveLength(7);
  expect(screen.queryByText('José Exemplo')).toBeNull();
});

test('o número da ficha vale com um algarismo só', async () => {
  await openSearch();
  await type('7');
  await waitFor(() => expect(last().get('q')).toBe('7'));
});

test('um telefone colado acha o contato, que a pesquisa do servidor não olha', async () => {
  await openSearch('/busca', {
    'GET /search': [],
    'GET /contacts/duplicates': [{ id: 'c-9', name: 'Bruno Reis', matches: ['phone'] }],
  });
  await type('+55 (11) 98765-4321');
  await fireEvent.press(await screen.findByRole('button', { name: 'Bruno Reis, Tem o mesmo telefone' }));
  expect(server.sent('GET /contacts/duplicates')[0].query.get('phone')).toBe('11987654321');
  expect(screen).toHavePathname('/contatos/c-9');
});

test('guarda as pesquisas que levaram a algum lugar, e deixa apagar', async () => {
  await openSearch();
  await type('jose');
  await fireEvent.press(await screen.findByRole('button', { name: 'José Exemplo, Cliente, Zé' }));
  await act(async () => router.back());
  await type('');
  expect(await screen.findByText('Pesquisas recentes')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Pesquisar jose de novo' }));
  expect(await screen.findByText('Processos judiciais')).toBeTruthy();
  await type('');
  await fireEvent.press(await screen.findByRole('button', { name: 'Remover jose das pesquisas recentes' }));
  expect(await screen.findByText('O que você procura?')).toBeTruthy();
});

test('sem resultado e sem conexão', async () => {
  await openSearch('/busca?q=nada', { 'GET /search': [] });
  expect(await screen.findByText('Nenhum resultado encontrado')).toBeTruthy();
  server.on({
    'GET /search': () => {
      throw new TypeError('Network request failed');
    },
  });
  await type('outra');
  expect(await screen.findByText('Você está sem conexão', {}, { timeout: 8000 })).toBeTruthy();
  server.on({ 'GET /search': RESULTS });
  await fireEvent.press(screen.getByText('Tentar novamente'));
  expect(await screen.findByText('Processos judiciais')).toBeTruthy();
}, 15_000);
