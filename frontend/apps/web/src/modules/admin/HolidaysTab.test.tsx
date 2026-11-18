import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import HolidaysTab, { type HolidayRow } from './HolidaysTab';

const clients: QueryClient[] = [];
afterEach(() => { cleanup(); clients.splice(0).forEach((client) => client.clear()); vi.restoreAllMocks(); });

const ROWS: HolidayRow[] = [
  { id: 'nat-2026-11-02', date: '2026-11-02', name: 'Finados', scope: 'NACIONAL', uf: null, city: null, isNational: true },
  { id: 'h1', date: '2026-12-08', name: 'Imaculada Conceição', scope: 'MUNICIPAL', uf: 'SP', city: 'Campinas', isNational: false },
];

function open() {
  const get = vi.spyOn(api, 'get').mockResolvedValue(ROWS as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(<QueryClientProvider client={client}><FeedbackProvider><HolidaysTab /></FeedbackProvider></QueryClientProvider>);
  return get;
}

it('lista os feriados nacionais e os do escritório, e só os do escritório podem ser removidos', async () => {
  const get = open();
  expect(await screen.findByText('Imaculada Conceição')).toBeTruthy();
  expect(get).toHaveBeenCalledWith('/holidays', { year: new Date().getFullYear() }, expect.anything());
  expect(screen.getByText('Finados')).toBeTruthy();
  expect(screen.getByText('Campinas/SP')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Remover Finados' })).toBeNull();
  const remove = vi.spyOn(api, 'del').mockResolvedValue(undefined as never);
  fireEvent.click(screen.getByRole('button', { name: 'Remover Imaculada Conceição' }));
  const dialog = await screen.findByRole('dialog', { name: 'Remover feriado' });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Remover' }));
  await waitFor(() => expect(remove).toHaveBeenCalledWith('/holidays/h1'));
});

it('cadastra um feriado do escritório com a abrangência e o local', async () => {
  open();
  await screen.findByText('Finados');
  const post = vi.spyOn(api, 'post').mockResolvedValue({} as never);
  fireEvent.click(screen.getByRole('button', { name: 'Cadastrar' }));
  expect(await screen.findByText('Informe a data')).toBeTruthy();
  expect(post).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText(/^Data/), { target: { value: '2026-07-14' } });
  fireEvent.change(screen.getByLabelText(/^Nome/), { target: { value: 'Aniversário da cidade' } });
  fireEvent.change(screen.getByLabelText('Abrangência'), { target: { value: 'MUNICIPAL' } });
  fireEvent.change(screen.getByLabelText('Cidade'), { target: { value: 'Cascavel' } });
  fireEvent.click(screen.getByRole('button', { name: 'Cadastrar' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/holidays', { date: '2026-07-14', name: 'Aniversário da cidade', scope: 'MUNICIPAL', uf: null, city: 'Cascavel' }));
});
