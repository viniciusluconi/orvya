import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { RailLine, RailMatters, RailSignatures } from './SummaryRail';

const readOnly = vi.hoisted(() => ({ value: false }));
vi.mock('@/lib/auth', () => ({
  ME_KEY: ['auth', 'me'],
  useMe: () => ({ user: { id: 'u' }, tenant: { id: 't' } }),
  usePerms: () => ({
    can: () => true,
    canCreateActivity: () => true,
    feature: () => true,
    readOnly: readOnly.value,
  }),
}));
vi.mock('@/app/quickAdd', () => ({ useQuickAdd: () => vi.fn() }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
  readOnly.value = false;
});
const open = (node: React.ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>{node}</MemoryRouter>
    </QueryClientProvider>,
  );

it('mostra as contagens em frases, troca o período e busca as movimentações dele', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({ items: [], total: 7 } as never);
  open(
    <RailMatters loading={false} today={1} still={{ 30: 1658, 60: 1188 }} link={(_s, m) => `/x?${m.kind}`} />,
  );
  expect(screen.getByRole('link', { name: '1.658 não tiveram movimentação' })).toBeTruthy();
  expect(await screen.findByRole('link', { name: '7 tiveram movimentação' })).toBeTruthy();
  expect(screen.getByRole('link', { name: '1 com andamento hoje' })).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Período das movimentações'), { target: { value: '60' } });
  expect(screen.getByRole('link', { name: '1.188 não tiveram movimentação' })).toBeTruthy();
  expect(post).toHaveBeenCalledTimes(2);
});

it('oculta o card, lembra a escolha ao reabrir e usa o singular', () => {
  const card = (
    <RailSignatures>
      <RailLine value={1} one="concluído hoje" many="concluídos hoje" to="/x" />
    </RailSignatures>
  );
  const view = open(card);
  expect(screen.getByRole('link', { name: '1 concluído hoje' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Ocultar Assinatura digital' }));
  expect(screen.queryByRole('link')).toBeNull();
  view.unmount();
  open(card);
  expect(screen.getByRole('button', { name: 'Mostrar Assinatura digital' })).toBeTruthy();
  expect(screen.queryByRole('link')).toBeNull();
});

it('no modo somente leitura, sem o botão de adicionar', () => {
  readOnly.value = true;
  open(<RailSignatures>{null}</RailSignatures>);
  expect(screen.queryByRole('button', { name: 'Enviar para assinatura' })).toBeNull();
});
