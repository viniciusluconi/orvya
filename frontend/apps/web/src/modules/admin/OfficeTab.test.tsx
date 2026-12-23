import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api, ApiError } from '@/lib/api';
import OfficeTab from './OfficeTab';

vi.mock('@/lib/auth', () => ({ useRefreshMe: () => vi.fn() }));
const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});

function open(logo?: boolean) {
  const office = {
    id: 't1',
    name: 'Silva Advogados',
    document: null,
    oabNumber: null,
    ccm: null,
    email: null,
    phone: null,
    website: null,
    address: null,
    practiceAreas: [],
    ...(logo === undefined ? {} : { hasLogo: logo }),
  };
  vi.spyOn(api, 'get').mockResolvedValue(office);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <FeedbackProvider>
          <OfficeTab />
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

it('com a API anterior (sem hasLogo), o cartão do logotipo não aparece', async () => {
  open();
  await screen.findByText('Silva Advogados');
  expect(screen.queryByRole('heading', { name: 'Logotipo' })).toBeNull();
  expect(screen.queryByText('Dados do faturamento')).toBeNull();
  expect(api.get).not.toHaveBeenCalledWith('/office/billing-settings', undefined, expect.anything());
});

it('envia o logotipo e mostra o motivo quando o servidor recusa a imagem', async () => {
  open(false);
  expect(await screen.findByRole('img', { name: 'Sem logotipo' })).toBeTruthy();
  // A caixa vazia é um botão (alcançável pelo teclado) que abre a escolha do arquivo oculto.
  const send = screen.getByRole('button', { name: 'Enviar logotipo' });
  const picker = vi
    .spyOn(screen.getByLabelText<HTMLInputElement>('Arquivo do logotipo'), 'click')
    .mockImplementation(() => undefined);
  send.focus();
  expect(document.activeElement).toBe(send);
  fireEvent.click(send);
  expect(picker).toHaveBeenCalledTimes(1);
  const upload = vi.spyOn(api, 'upload').mockRejectedValueOnce(
    new ApiError(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
      fieldErrors: [{ path: 'file', message: 'Formato inválido. Envie uma imagem PNG, JPG ou GIF.' }],
    }),
  );
  const file = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'logo.png', { type: 'image/png' });
  fireEvent.change(screen.getByLabelText('Arquivo do logotipo'), { target: { files: [file] } });
  await waitFor(() => expect(upload).toHaveBeenCalledWith('/office/logo', expect.any(FormData)));
  expect(await screen.findByText('Formato inválido. Envie uma imagem PNG, JPG ou GIF.')).toBeTruthy();
  expect(screen.queryByText('Revise os campos indicados')).toBeNull();
});

it('com logotipo, mostra a imagem e remove depois de confirmar', async () => {
  open(true);
  expect((await screen.findByRole('img', { name: 'Logotipo do escritório' })).getAttribute('src')).toMatch(
    /^\/api\/v1\/office\/logo\?v=\d+$/,
  );
  const remove = vi.spyOn(api, 'del').mockResolvedValue(undefined as never);
  expect(screen.queryByRole('button', { name: 'Enviar logotipo' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Trocar logotipo' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Remover logotipo' }));
  const dialog = await screen.findByRole('dialog', { name: 'Remover logotipo' });
  expect(remove).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Remover' }));
  await waitFor(() => expect(remove).toHaveBeenCalledWith('/office/logo'));
});

it('a limpeza do financeiro diz para qual situação voltam os honorários e as despesas', async () => {
  open();
  await screen.findByText('Silva Advogados');
  fireEvent.click(screen.getByRole('button', { name: 'Limpar dados do financeiro' }));
  const dialog = await screen.findByRole('dialog', { name: 'Limpar dados do financeiro' });
  expect(dialog.textContent).toContain(
    'Os honorários que estavam em fatura voltam para "A faturar" e as despesas, para "A reembolsar", inclusive os já recebidos e as já reembolsadas.',
  );
});

it('a limpeza da conta diz o que sai, o que fica e o que não é excluído fora do Orvya', async () => {
  open();
  await screen.findByText('Silva Advogados');
  fireEvent.click(screen.getByRole('button', { name: 'Limpar toda a conta' }));
  const dialog = await screen.findByRole('dialog', { name: 'Limpeza de conta' });
  expect(dialog.textContent).not.toContain('Todas as informações do escritório');
  for (const text of [
    'conversas do Assistente',
    'envelopes',
    'cálculos',
    'publicações',
    'Usuários, equipes, modelos',
  ])
    expect(dialog.textContent).toContain(text);
  expect(dialog.textContent).toContain('As cobranças no provedor e os envelopes no ODSign continuam lá');
});
