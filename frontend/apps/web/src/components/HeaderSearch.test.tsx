import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { HeaderSearch, useMobileHeaderSearch } from './HeaderSearch';
import { readRecentSearches, writeRecentSearches, normalizeRecentSearches } from './recentSearches';

const account = vi.hoisted(() => ({ user: { id: 'u1' }, tenant: { id: 't1' } }));
vi.mock('@/lib/auth', () => ({ useMe: () => account }));
vi.mock('@/lib/api', () => ({ api: { get: vi.fn().mockResolvedValue([]) } }));
const key = 'orvya:recent-items:["u1","t1"]';
const item = (title: string) => ({
  id: title.trim().toLowerCase(),
  type: 'lawsuit' as const,
  title,
  link: `/app/matters/${encodeURIComponent(title.trim())}`,
});
beforeEach(() => {
  localStorage.clear();
  account.tenant.id = 't1';
});
afterEach(cleanup);
function Location() {
  const location = useLocation();
  return (
    <output data-testid="location">
      {location.pathname}
      {location.search}
    </output>
  );
}
function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <HeaderSearch />
        <Location />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

it('limita a cinco recentes, remove duplicados e ignora armazenamento inválido', () => {
  expect(writeRecentSearches(key, [' Ana ', 'ana', 'B', 'C', 'D', 'E', 'F'].map(item))).toEqual(
    ['Ana', 'B', 'C', 'D', 'E'].map(item),
  );
  localStorage.setItem(key, '{inválido');
  expect(readRecentSearches(key)).toEqual([]);
});

it('exibe recentes, exclui uma linha sem pesquisar e preserva a exclusão ao reabrir', async () => {
  writeRecentSearches(key, ['Contrato', 'Audiência'].map(item));
  setup();
  fireEvent.click(screen.getByRole('combobox', { name: 'Pesquisar' }));
  expect(await screen.findByRole('option', { name: 'Contrato' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Excluir item recente: Contrato' }));
  expect(screen.queryByRole('option', { name: 'Contrato' })).toBeNull();
  expect(readRecentSearches(key)).toEqual(['Audiência'].map(item));
  expect(screen.getByTestId('location').textContent).toBe('/');
});

it('reabre um item recente pelo teclado e a move para o topo', async () => {
  writeRecentSearches(key, ['Contrato', 'Audiência'].map(item));
  setup();
  const field = screen.getByRole('combobox', { name: 'Pesquisar' });
  fireEvent.click(field);
  await screen.findByRole('option', { name: 'Audiência' });
  fireEvent.keyDown(field, { key: 'ArrowDown' });
  fireEvent.keyDown(field, { key: 'ArrowDown' });
  fireEvent.keyDown(field, { key: 'Enter' });
  await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/app/matters/Audi%C3%AAncia'));
  expect(readRecentSearches(key)).toEqual(['Audiência', 'Contrato'].map(item));
});

it('não salva termos enviados e separa os itens recentes por escritório', async () => {
  setup();
  const field = screen.getByRole('combobox', { name: 'Pesquisar' });
  fireEvent.change(field, { target: { value: '0001' } });
  expect(readRecentSearches(key)).toEqual([]);
  fireEvent.submit(screen.getByRole('search', { name: 'Pesquisa global' }));
  expect(readRecentSearches(key)).toEqual([]);
  writeRecentSearches(key, [item('Processo aberto')]);
  cleanup();
  account.tenant.id = 't2';
  setup();
  fireEvent.click(screen.getByRole('combobox', { name: 'Pesquisar' }));
  expect(await screen.findByText('Nenhum item recente.')).toBeTruthy();
  expect(screen.queryByRole('option', { name: '0001' })).toBeNull();
});

it('Escape fecha as sugestões sem apagar a pesquisa; limpar devolve o foco ao campo', async () => {
  setup();
  const input = screen.getByRole<HTMLInputElement>('combobox', { name: 'Pesquisar' });
  fireEvent.change(input, { target: { value: 'a' } });
  await screen.findByRole('listbox', { name: 'Sugestões de pesquisa' });
  fireEvent.keyDown(input, { key: 'Escape' });
  expect(input.getAttribute('aria-expanded')).toBe('false');
  expect(input.value).toBe('a');
  fireEvent.click(screen.getByRole('button', { name: 'Limpar busca' }));
  expect(input.value).toBe('');
  expect(document.activeElement).toBe(input);
});

it('a pesquisa no celular fecha o diálogo ao navegar pelo teclado para um resultado', async () => {
  function Mobile() {
    const { show, dialog } = useMobileHeaderSearch();
    return (
      <>
        <button onClick={show}>Abrir pesquisa</button>
        {dialog}
      </>
    );
  }
  writeRecentSearches(key, [item('Contrato')]);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <Mobile />
        <Location />
      </QueryClientProvider>
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Abrir pesquisa' }));
  const dialog = screen.getByRole('dialog', { name: 'Pesquisar no escritório' });
  const input = screen.getByRole('combobox', { name: 'Pesquisar' });
  fireEvent.click(input);
  expect(dialog.contains(await screen.findByRole('option', { name: 'Contrato' }))).toBe(true);
  fireEvent.keyDown(input, { key: 'ArrowDown' });
  fireEvent.keyDown(input, { key: 'Enter' });
  await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/app/matters/Contrato'));
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('ignora termos antigos e destinos inválidos no histórico', () => {
  expect(normalizeRecentSearches(['termo', { ...item('Inválido'), link: 'https://example.com' }])).toEqual(
    [],
  );
});

it('salva o título do resultado aberto em vez do termo digitado', async () => {
  const { api } = await import('@/lib/api');
  vi.mocked(api.get).mockResolvedValueOnce([
    { ...item('Contrato de Ana'), typeLabel: 'Processo judicial', subtitle: null },
  ]);
  setup();
  fireEvent.change(screen.getByRole('combobox', { name: 'Pesquisar' }), { target: { value: '0036' } });
  fireEvent.click(await screen.findByRole('option', { name: /Contrato de Ana/ }));
  expect(readRecentSearches(key)).toEqual([item('Contrato de Ana')]);
  expect(screen.getByTestId('location').textContent).toBe('/app/matters/Contrato%20de%20Ana');
});
