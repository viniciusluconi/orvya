import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { NavigationCoordinator } from '@/app/NavigationCoordinator';
import { api } from '@/lib/api';
import { ChargeProviderSettings } from './ChargeProviderPage';

vi.mock('@/lib/auth', async (original) => ({
  ...(await original<typeof import('@/lib/auth')>()),
  usePerms: () => ({ can: () => true, readOnly: false }),
}));
const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});
const settings = {
  finePct: 2,
  interestPct: 1,
  discount: { value: 5, type: 'PERCENTAGE', dueDateLimitDays: 0 },
  instructions: '',
  notifyPayer: false,
  registerFees: true,
  daysToWriteOff: null,
};
const view = {
  accountId: 'a',
  accountName: 'Caixa',
  provider: 'ASAAS',
  enabled: true,
  environment: 'PRODUCTION',
  keyMasked: '••••1234',
  walletId: 'w',
  status: 'ACTIVE',
  webhookUrl: 'https://exemplo.test/w',
  webhookId: 'h',
  lastEventAt: null,
  credentialedAt: null,
  settings,
  simulatedAvailable: false,
};

function mount(data: object = view) {
  vi.spyOn(api, 'get').mockResolvedValue(data as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  const router = createMemoryRouter(
    [
      {
        element: <NavigationCoordinator />,
        children: [
          { path: '/conta', element: <ChargeProviderSettings accountId="a" /> },
          { path: '/outra', element: <p>Outra página</p> },
        ],
      },
    ],
    { initialEntries: ['/conta'] },
  );
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <RouterProvider router={router} />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  return router;
}
const invalid = () =>
  [...document.querySelectorAll('[aria-invalid="true"]')].map(
    (field) => field.getAttribute('aria-label') ?? field.id,
  );

it('02-3b-19: cancelar a troca de chave descarta o que foi digitado', async () => {
  const router = mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Trocar chave' }));
  fireEvent.click(screen.getByRole('radio', { name: 'Sandbox (testes)' }));
  fireEvent.change(document.getElementById('as-key')!, { target: { value: '$aact_hmlg_abc' } });
  fireEvent.click(screen.getAllByRole('button', { name: 'Cancelar' }).at(-1)!);
  fireEvent.click(await screen.findByRole('button', { name: 'Trocar chave' }));
  expect((document.getElementById('as-key') as HTMLInputElement).value).toBe('');
  expect(
    (screen.getByRole('radio', { name: 'Produção' }) as HTMLInputElement).getAttribute('aria-checked') ?? '',
  ).toBe('true');
  fireEvent.click(screen.getAllByRole('button', { name: 'Cancelar' }).at(-1)!);
  await act(async () => {
    void router.navigate('/outra');
  });
  expect(await screen.findByText('Outra página')).toBeTruthy();
});

it('02-3b-19: cancelar a troca de chave mantém o que foi mudado nos padrões', async () => {
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Trocar chave' }));
  fireEvent.change(document.getElementById('as-fine')!, { target: { value: '3' } });
  fireEvent.change(document.getElementById('as-key')!, { target: { value: '$aact_prod_abc' } });
  fireEvent.click(screen.getAllByRole('button', { name: 'Cancelar' }).at(-1)!);
  expect((document.getElementById('as-fine') as HTMLInputElement).value).toBe('3');
});

it('02-3b-20 e 02-1a-21: valor inválido no desconto marca o campo com o motivo', async () => {
  const put = vi.spyOn(api, 'put').mockResolvedValue(view as never);
  mount();
  fireEvent.change(await screen.findByLabelText('Dias antes do vencimento'), { target: { value: '61' } });
  fireEvent.change(screen.getByLabelText('Valor do desconto'), { target: { value: '150,00' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar padrões' }));
  expect(await screen.findByText('Máximo 60')).toBeTruthy();
  expect(screen.getByText('O desconto deve ser menor que 100%.')).toBeTruthy();
  expect(invalid()).toEqual(['Valor do desconto', 'Dias antes do vencimento']);
  expect(put).not.toHaveBeenCalled();

  // Em reais, 150 é um desconto possível.
  fireEvent.change(screen.getByLabelText('Dias antes do vencimento'), { target: { value: '4' } });
  fireEvent.change(screen.getByLabelText('Tipo de desconto'), { target: { value: 'FIXED' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar padrões' }));
  await waitFor(() => expect(put).toHaveBeenCalledTimes(1));
  expect(put.mock.calls[0][1]).toMatchObject({
    discount: { value: 150, type: 'FIXED', dueDateLimitDays: 4 },
  });
});

it('02-1b-19: na Efí, juros acima de 9,9% ao mês são recusados no campo', async () => {
  const put = vi.spyOn(api, 'put').mockResolvedValue(view as never);
  mount({ ...view, provider: 'EFI', settings: { ...settings, interestPct: 10 } });
  await waitFor(() => expect((document.getElementById('as-int') as HTMLInputElement).value).toBe('10'));
  fireEvent.click(screen.getByRole('button', { name: 'Salvar padrões' }));
  expect(await screen.findByText('Máximo 9,9')).toBeTruthy();
  expect(put).not.toHaveBeenCalled();
  fireEvent.change(document.getElementById('as-int')!, { target: { value: '9.9' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar padrões' }));
  await waitFor(() => expect(put).toHaveBeenCalledTimes(1));
});

it('02-1b-19: no Asaas o limite continua 10%', async () => {
  const put = vi.spyOn(api, 'put').mockResolvedValue(view as never);
  mount({ ...view, settings: { ...settings, interestPct: 10 } });
  await waitFor(() => expect((document.getElementById('as-int') as HTMLInputElement).value).toBe('10'));
  fireEvent.click(screen.getByRole('button', { name: 'Salvar padrões' }));
  await waitFor(() => expect(put).toHaveBeenCalledTimes(1));
});

it('webhook interrompido pode ser verificado de novo e a resposta diz o que fazer', async () => {
  mount({ ...view, status: 'ERROR' });
  const post = vi.spyOn(api, 'post').mockResolvedValue({ status: 'ERROR' } as never);
  fireEvent.click(await screen.findByRole('button', { name: 'Verificar de novo' }));
  expect(await screen.findByText(/Asaas interrompeu o envio/)).toBeTruthy();
  expect(screen.queryByText(/ainda não encontrado/)).toBeNull();
  expect(post).toHaveBeenCalledWith('/financial/accounts/a/charge-provider/webhook/verify');
});

it.each(['ASAAS', 'EFI'])(
  'remover o credenciamento (%s) diz que a baixa fica manual e como volta',
  async (provider) => {
    mount({ ...view, provider });
    fireEvent.click(await screen.findByRole('button', { name: 'Remover credenciamento' }));
    const text = (await screen.findByRole('dialog', { name: 'Remover credenciamento?' })).textContent;
    expect(text).toMatch(/dê a baixa à mão/);
    expect(text).toMatch(/credenciar a mesma conta de novo, a baixa automática volta/);
  },
);
