import { act, cleanup, fireEvent, render as rtlRender, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useBlackNovemberStrip } from './BlackNovember';
import { BLACK_NOVEMBER_DISMISS_KEY, BLACK_NOVEMBER_END } from '../../../../packages/ui/promotions/black-november.mjs';

function Shell() {
  const promo = useBlackNovemberStrip('36px');
  return <><output data-testid="height">{promo.height}</output>{promo.banner}</>;
}
const promoEndsAt = new Date(BLACK_NOVEMBER_END).toISOString();
const plans = [{ prices: { MONTHLY: { value: 100, promoValue: 80, promoEndsAt }, YEARLY: { value: 1000, promoValue: 500, promoEndsAt } } }];
function render(ui: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['plans', 'public'], plans);
  return rtlRender(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-04T12:00:00-03:00'));
  localStorage.clear();
  sessionStorage.clear();
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ height: 60 } as DOMRect);
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

it('mantém o fechamento ao remontar o shell e remove a altura reservada', () => {
  const first = render(<Shell />);
  expect(screen.getByTestId('height').textContent).toBe('60px');
  fireEvent.click(screen.getByRole('button', { name: 'Fechar promoção Black November' }));
  expect(screen.getByTestId('height').textContent).toBe('0px');
  first.unmount();
  sessionStorage.clear();
  render(<Shell />);
  expect(screen.queryByRole('region')).toBeNull();
  expect(localStorage.getItem(BLACK_NOVEMBER_DISMISS_KEY)).toBe('1');
});
it('fecha também nas outras abas abertas', () => {
  render(<Shell />);
  localStorage.setItem(BLACK_NOVEMBER_DISMISS_KEY, '1');
  act(() => { window.dispatchEvent(new StorageEvent('storage', { key: BLACK_NOVEMBER_DISMISS_KEY })); });
  expect(screen.queryByRole('timer')).toBeNull();
  expect(screen.getByTestId('height').textContent).toBe('0px');
});
it('encerra a promoção e libera o cabeçalho na virada de Brasília', () => {
  vi.setSystemTime(BLACK_NOVEMBER_END - 1000);
  render(<Shell />);
  expect(screen.getByRole('timer').getAttribute('aria-label')).toContain('01 segundos');
  act(() => { vi.advanceTimersByTime(1000); });
  expect(screen.queryByRole('timer')).toBeNull();
  expect(screen.getByTestId('height').textContent).toBe('0px');
});
it('exibe dias, horas de 24h, minutos e segundos e atualiza a virada de dia', () => {
  vi.setSystemTime(BLACK_NOVEMBER_END - 86400000);
  render(<Shell />);
  const timer = screen.getByRole('timer');
  expect([...timer.querySelectorAll('small')].map(el => el.textContent)).toEqual(['DIAS', 'HORAS', 'MIN', 'SEG']);
  expect(timer.getAttribute('aria-label')).toBe('01 dias, 00 horas, 00 minutos e 00 segundos restantes');
  act(() => { vi.advanceTimersByTime(1000); });
  expect(timer.getAttribute('aria-label')).toBe('00 dias, 23 horas, 59 minutos e 59 segundos restantes');
});
it('permite fechar quando o armazenamento está indisponível', () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('Blocked'); });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Blocked'); });
  render(<Shell />);
  fireEvent.click(screen.getByRole('button', { name: 'Fechar promoção Black November' }));
  expect(screen.queryByRole('timer')).toBeNull();
});
