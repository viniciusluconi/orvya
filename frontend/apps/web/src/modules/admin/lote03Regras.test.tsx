import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api, ApiError } from '@/lib/api';
import HolidaysTab from './HolidaysTab';

const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});

async function openForm() {
  vi.spyOn(api, 'get').mockResolvedValue([] as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <HolidaysTab />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Adicionar feriado' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'Adicionar feriado' }));
  fireEvent.change(dialog.getByLabelText(/^Data/), { target: { value: '2027-06-10' } });
  fireEvent.change(dialog.getByLabelText(/^Nome/), { target: { value: 'Aniversário' } });
  return dialog;
}

it('feriado municipal pede o estado e a cidade, o estadual pede o estado, e o formulário diz em que processos ele vale', async () => {
  const dialog = await openForm();
  const post = vi.spyOn(api, 'post').mockResolvedValue({} as never);
  const scope = (value: string) =>
    fireEvent.change(dialog.getByLabelText('Abrangência'), { target: { value } });
  expect(
    dialog.getByText('Sem estado e cidade, vale para os prazos de todos os processos.'),
  ).toBeTruthy();
  scope('MUNICIPAL');
  expect(dialog.getByText('Vale para os prazos dos processos da comarca informada.')).toBeTruthy();
  fireEvent.click(dialog.getByRole('button', { name: 'Salvar' }));
  expect(await dialog.findByText('Informe o estado')).toBeTruthy();
  expect(dialog.getByText('Informe a cidade')).toBeTruthy();
  scope('ESTADUAL');
  expect(dialog.getByText('Vale para os prazos dos processos do estado informado.')).toBeTruthy();
  fireEvent.click(dialog.getByRole('button', { name: 'Salvar' }));
  await waitFor(() => expect(dialog.queryByText('Informe a cidade')).toBeNull());
  expect(dialog.getByText('Informe o estado')).toBeTruthy();
  expect(post).not.toHaveBeenCalled();
});

it('feriado repetido mostra o motivo da recusa no campo da data', async () => {
  const dialog = await openForm();
  const message = 'Já existe um feriado cadastrado nesta data para o mesmo local: Aniversário.';
  vi.spyOn(api, 'post').mockRejectedValue(
    new ApiError(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
      fieldErrors: [{ path: 'date', message }],
    }),
  );
  fireEvent.click(dialog.getByRole('button', { name: 'Salvar' }));
  expect(await dialog.findByText(message)).toBeTruthy();
});
