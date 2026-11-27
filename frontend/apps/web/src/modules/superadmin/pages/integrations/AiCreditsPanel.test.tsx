import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import { AiCreditsPanel } from './AiCreditsPanel';

vi.mock('@/lib/auth', () => ({ useMe: () => ({ user: { id: 'sa', platformRole: 'SUPER_ADMIN', isPrimarySuperAdmin: true } }) }));
const view = {
  settings: { costs: {}, packs: [{ id: 'P1', credits: 100, price: '59.90', active: true }], trialCredits: 10, packValidityMonths: 3, packDueDays: 5 },
  costs: [], pageKinds: [], plans: [], offices: [], stats: { days: 30, debited: 0, refunded: 0, packsSold: 0, tasks: [] },
};
let client: QueryClient;
function mount() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><FeedbackProvider><AiCreditsPanel /></FeedbackProvider></QueryClientProvider>);
}
afterEach(() => { cleanup(); client.clear(); vi.restoreAllMocks(); });

it('exibe o preço em reais e envia o mesmo contrato numérico', async () => {
  vi.spyOn(api, 'get').mockResolvedValue(view);
  const put = vi.spyOn(api, 'put').mockResolvedValue(view);
  mount();
  const price = await screen.findByRole<HTMLInputElement>('textbox', { name: 'Preço (R$)' });
  expect(price.value).toBe('59,90');
  price.select();
  fireEvent.paste(price, { clipboardData: { getData: () => 'R$ 1.234,56' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar créditos' }));
  await waitFor(() => expect(put).toHaveBeenCalledWith('/superadmin/ai-credits', expect.objectContaining({ packs: [{ id: 'P1', credits: 100, price: 1234.56, active: true }] })));
});

it('distingue falha de busca e busca vazia, permitindo repetir o mesmo termo', async () => {
  const search = vi.fn().mockRejectedValueOnce(new Error('Sem conexão')).mockResolvedValueOnce({ data: [] });
  vi.spyOn(api, 'get').mockImplementation(async (path) => path === '/superadmin/tenants' ? search() : view);
  mount();
  const box = await screen.findByRole('searchbox', { name: 'Buscar escritório' });
  fireEvent.change(box, { target: { value: 'Silva' } });
  fireEvent.keyDown(box, { key: 'Enter' });
  const retry = await screen.findByRole('button', { name: 'Tentar novamente' });
  expect(screen.queryByText('Nenhum escritório encontrado')).toBeNull();
  fireEvent.click(retry);
  expect(await screen.findByText('Nenhum escritório encontrado')).toBeTruthy();
  expect(search).toHaveBeenCalledTimes(2);
});
