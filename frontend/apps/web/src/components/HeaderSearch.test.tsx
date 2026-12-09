import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { HeaderSearch, useMobileHeaderSearch } from './HeaderSearch';

const account = vi.hoisted(() => ({ user: { id: 'u1' }, tenant: { id: 't1' } }));
vi.mock('@/lib/auth', () => ({ useMe: () => account }));
vi.mock('@/lib/api', () => ({ api: { get: vi.fn().mockResolvedValue([]) } }));

const result = (title: string) => ({
  id: title.trim().toLowerCase(),
  type: 'lawsuit' as const,
  title,
  link: `/app/matters/${encodeURIComponent(title.trim())}`,
  typeLabel: 'Processo judicial',
  subtitle: null,
});
/** Próxima resposta da busca do cabeçalho. */
async function withResults(...titles: string[]) {
  const { api } = await import('@/lib/api');
  vi.mocked(api.get).mockResolvedValueOnce(titles.map(result));
}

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

it('não abre sugestões com o campo vazio', () => {
  setup();
  const field = screen.getByRole('combobox', { name: 'Pesquisar' });
  fireEvent.click(field);
  expect(field.getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByRole('listbox', { name: 'Sugestões de pesquisa' })).toBeNull();
});

it('abre pelo teclado o resultado da pesquisa', async () => {
  await withResults('Contrato de Ana');
  setup();
  const field = screen.getByRole('combobox', { name: 'Pesquisar' });
  fireEvent.change(field, { target: { value: '0036' } });
  await screen.findByRole('option', { name: /Contrato de Ana/ });
  fireEvent.keyDown(field, { key: 'ArrowDown' });
  fireEvent.keyDown(field, { key: 'Enter' });
  await waitFor(() =>
    expect(screen.getByTestId('location').textContent).toBe('/app/matters/Contrato%20de%20Ana'),
  );
});

it('abre o resultado clicado', async () => {
  await withResults('Contrato de Ana');
  setup();
  fireEvent.change(screen.getByRole('combobox', { name: 'Pesquisar' }), { target: { value: '0036' } });
  fireEvent.click(await screen.findByRole('option', { name: /Contrato de Ana/ }));
  expect(screen.getByTestId('location').textContent).toBe('/app/matters/Contrato%20de%20Ana');
});

it('sem sugestão ativa, enviar o campo abre a página de resultados', () => {
  setup();
  fireEvent.change(screen.getByRole('combobox', { name: 'Pesquisar' }), { target: { value: '0001' } });
  fireEvent.submit(screen.getByRole('search', { name: 'Pesquisa global' }));
  expect(screen.getByTestId('location').textContent).toBe('/app/search?q=0001');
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
  await withResults('Contrato');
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
  fireEvent.change(input, { target: { value: '0036' } });
  expect(dialog.contains(await screen.findByRole('option', { name: /Contrato/ }))).toBe(true);
  fireEvent.keyDown(input, { key: 'ArrowDown' });
  fireEvent.keyDown(input, { key: 'Enter' });
  await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/app/matters/Contrato'));
  expect(screen.queryByRole('dialog')).toBeNull();
});
