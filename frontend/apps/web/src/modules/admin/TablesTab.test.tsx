import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import TablesTab from './TablesTab';

const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});
function open(path = '/app/config/tables') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <FeedbackProvider>
          <Routes>
            <Route path="/app/config/:tab" element={<TablesTab />} />
            <Route path="/app/config/:tab/*" element={<TablesTab />} />
          </Routes>
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

it('separa Eventos, Prazos e Audiências e mostra o catálogo vazio sem criar itens', async () => {
  const get = vi.spyOn(api, 'get').mockResolvedValue([]);
  const post = vi.spyOn(api, 'post');
  open();
  await screen.findByText('Nenhum item cadastrado');
  // As subdivisões ficam no menu suspenso do título da aberta (SecondarySidebar, 17/12/2026), como links de rota.
  const choose = async (label: string) => {
    fireEvent.keyDown(screen.getByRole('button', { name: /^Tabelas de títulos/ }), { key: 'Enter' });
    // O Radix nomeia o menu pelo botão que o abre (aria-labelledby).
    const menu = await screen.findByRole('menu', { name: /^Tabelas de títulos/ });
    return { menu, item: within(menu).getByRole('menuitem', { name: label }) };
  };
  const { menu } = await choose('Eventos');
  expect(within(menu).getAllByRole('menuitem').map((tab) => tab.textContent)).toEqual([
    'Tarefas',
    'Eventos',
    'Prazos',
    'Audiências',
  ]);
  expect(within(menu).getByRole('menuitem', { name: 'Eventos' }).getAttribute('aria-current')).toBe('page');
  fireEvent.click(within(menu).getByRole('menuitem', { name: 'Tarefas' }));
  await waitFor(() =>
    expect(get).toHaveBeenCalledWith('/activity-title-items/TASK', undefined, {
      signal: expect.any(AbortSignal),
    }),
  );
  fireEvent.click((await choose('Prazos')).item);
  await waitFor(() =>
    expect(get).toHaveBeenCalledWith('/activity-title-items/DEADLINE', undefined, {
      signal: expect.any(AbortSignal),
    }),
  );
  fireEvent.click((await choose('Audiências')).item);
  await waitFor(() =>
    expect(get).toHaveBeenCalledWith('/activity-title-items/HEARING', undefined, {
      signal: expect.any(AbortSignal),
    }),
  );
  expect(post).not.toHaveBeenCalled();
});

it('edita e exclui um item na subdivisão correta', async () => {
  let items = [{ id: 'item', type: 'HEARING', name: 'Conciliação' }];
  vi.spyOn(api, 'get').mockImplementation(async () => [...items] as never);
  const put = vi.spyOn(api, 'put').mockImplementation(async () => {
    items = [{ ...items[0], name: 'Instrução' }];
    return items[0] as never;
  });
  const del = vi.spyOn(api, 'del').mockImplementation(async () => {
    items = [];
  });
  open('/app/config/tables/hearings');
  fireEvent.click(await screen.findByRole('button', { name: 'Editar item' }));
  const modal = screen.getByRole('dialog', { name: 'Editar item — Audiência' });
  fireEvent.change(within(modal).getByRole('textbox', { name: 'Título' }), {
    target: { value: 'Instrução' },
  });
  fireEvent.click(within(modal).getByRole('button', { name: 'Salvar' }));
  await screen.findByText('Instrução');
  expect(put).toHaveBeenCalledWith('/activity-title-items/HEARING/item', {
    name: 'Instrução',
    defaultDescription: null,
  });
  fireEvent.click(screen.getByRole('button', { name: 'Excluir item' }));
  fireEvent.click(
    within(screen.getByRole('dialog', { name: 'Excluir item' })).getByRole('button', { name: 'Excluir' }),
  );
  await screen.findByText('Nenhum item cadastrado');
  expect(del).toHaveBeenCalledWith('/activity-title-items/HEARING/item');
});
