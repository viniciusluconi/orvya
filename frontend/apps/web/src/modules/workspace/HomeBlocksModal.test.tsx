import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { HomeBlocksModal } from './HomeBlocksModal';
import { CLASSIC_LAYOUT, resolveLayout, type HomeLayout } from './homeLayout';

vi.mock('@/lib/auth', () => ({ ME_KEY: ['auth', 'me'], useRefreshMe: () => vi.fn() }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const open = (layout: HomeLayout, canFinance = true) => {
  const onClose = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <FeedbackProvider>
        <HomeBlocksModal layout={layout} canFinance={canFinance} onClose={onClose} />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  return onClose;
};
const zone = (name: string) => within(screen.getByRole('group', { name }));

it('desmarcar o calendário leva os cards para a lateral do desenho e salva a escolha', async () => {
  const put = vi.spyOn(api, 'put').mockResolvedValue({ widgetsConfig: {} } as never);
  const onClose = open(CLASSIC_LAYOUT);
  expect(zone('Lateral').getByText('Calendário')).toBeTruthy();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Calendário' }));
  expect(zone('Lateral').getByText('Resumo')).toBeTruthy();
  expect(zone('Principal').getByText('Atividades')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  const [path, body] = put.mock.calls[0] as [string, { widgetsConfig: Record<string, boolean> }];
  expect(path).toBe('/me/preferences');
  expect(Object.values(body.widgetsConfig).every((value) => typeof value === 'boolean')).toBe(true);
  expect(resolveLayout(body.widgetsConfig, 'x', true).side).toEqual(['summary']);
});

it('o último bloco visível fica travado', () => {
  open({ top: [], main: ['activities'], side: [], bottom: [] });
  expect(screen.getByRole<HTMLButtonElement>('checkbox', { name: 'Atividades de hoje' }).disabled).toBe(true);
  expect(screen.getByRole<HTMLButtonElement>('checkbox', { name: 'Calendário' }).disabled).toBe(false);
});

it('sem acesso ao Financeiro, o bloco não é oferecido', () => {
  open({ top: [], main: ['activities'], side: ['summary'], bottom: [] }, false);
  expect(screen.queryByRole('checkbox', { name: 'Financeiro e cobranças' })).toBeNull();
});

it('move o bloco pelas setas, com o foco e o aviso acompanhando', () => {
  open(CLASSIC_LAYOUT);
  const tile = zone('Principal').getByText('Resumo').closest<HTMLElement>('[data-tile]')!;
  tile.focus();
  fireEvent.keyDown(tile, { key: 'ArrowRight' });
  expect(zone('Lateral').getByText('Resumo')).toBeTruthy();
  expect(document.activeElement?.getAttribute('data-tile')).toBe('summary');
  expect(screen.getByText(/em Lateral, posição 2 de 2/)).toBeTruthy();
});
