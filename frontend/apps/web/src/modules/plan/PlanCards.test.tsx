import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, act } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { PlanCards, type PlanCardData } from './PlanCards';

const plan: PlanCardData = {
  id: 'essential',
  code: 'ESSENCIAL',
  name: 'Essencial',
  maxUsers: 2,
  monitoredLawsuits: 100,
  publicationNames: 1,
  addons: [],
  prices: {
    MONTHLY: { value: '119.00', promoValue: '95.20', promoEndsAt: '2027-03-01T03:00:00.000Z' },
    YEARLY: { value: '1428.00', promoValue: '714.00', promoEndsAt: '2027-03-01T03:00:00.000Z' },
  },
};
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2027-02-10T12:00:00Z'));
  vi.spyOn(api, 'get').mockResolvedValue([plan]);
});
afterEach(() => {
  cleanup();
  client.clear();
  vi.restoreAllMocks();
  vi.useRealTimers();
});
it('exibe o percentual correto ao alternar entre os ciclos', () => {
  const view = render(<PlanCards plans={[plan]} cycle="YEARLY" />, { wrapper });
  expect(screen.getByText('Economize 50%')).toBeTruthy();
  expect(screen.getByText(/714,00 de economia por ano/)).toBeTruthy();
  view.rerender(<PlanCards plans={[plan]} cycle="MONTHLY" />);
  expect(screen.getByText('Economize 20%')).toBeTruthy();
  expect(screen.getByText(/23,80 de economia por mês/)).toBeTruthy();
  expect(screen.queryByText('Economize 50%')).toBeNull();
});
it('mostra o armazenamento ilimitado, sem cota em GB', () => {
  render(<PlanCards plans={[plan]} cycle="MONTHLY" />, { wrapper });
  expect(screen.getByText('Armazenamento ilimitado')).toBeTruthy();
  expect(screen.queryByText(/GB/)).toBeNull();
});
it('encerra a oferta em uma vitrine já aberta e preserva o selo do plano atual', () => {
  vi.setSystemTime(new Date('2027-03-01T02:59:59Z'));
  const view = render(
    <PlanCards plans={[plan]} cycle="YEARLY" currentCode="ESSENCIAL" currentCycle="YEARLY" />,
    { wrapper },
  );
  expect(view.container.querySelector('[data-plan-savings]')).not.toBeNull();
  expect(screen.getByText(/^De/)).toBeTruthy();
  act(() => {
    vi.advanceTimersByTime(1000);
  });
  expect(screen.queryByText(/Economize/)).toBeNull();
  expect(view.container.querySelector('[data-plan-savings]')).toBeNull();
  expect(screen.queryByText(/^De/)).toBeNull();
  expect(screen.getByText('Plano atual')).toBeTruthy();
});
it('leva as funções para a comparação do site, sem repetir na descrição os nomes das funções', () => {
  const view = render(
    <PlanCards
      plans={[
        { ...plan, description: 'Portal do cliente\nSuporte por chat' },
        {
          ...plan,
          id: 'sem-portal',
          code: 'SEM_PORTAL',
          name: 'Sem portal',
          description: 'Suporte por chat',
          features: { customerPortal: false },
        },
      ]}
      cycle="MONTHLY"
    />,
    { wrapper },
  );
  expect(view.container.querySelectorAll('details')).toHaveLength(0);
  const links = screen.getAllByRole('link', { name: 'Ver funções no site' });
  expect(links).toHaveLength(2);
  expect(links[0].getAttribute('href')).toMatch(/\/planos#comparar$/);
  expect(links[0].getAttribute('target')).toBe('_blank');
  expect(screen.queryAllByText('Portal do cliente')).toHaveLength(0);
  expect(screen.getAllByText('Suporte por chat')).toHaveLength(2);
});
