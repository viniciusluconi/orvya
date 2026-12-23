import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import FinancialPage from './FinancialPage';

vi.mock('@/lib/auth', () => ({
  usePerms: () => ({
    can: (what: string) => what !== 'financial.access' || access.financial,
    readOnly: false,
    feature: (name: string) => name !== 'financial',
  }),
}));
vi.mock('@/app/quickAdd', () => ({ useQuickAdd: () => vi.fn() }));
const access = vi.hoisted(() => ({ financial: true }));
afterEach(() => {
  cleanup();
  access.financial = true;
});
const open = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/app/financial/:tab" element={<FinancialPage />} />
      </Routes>
    </MemoryRouter>,
  );

it('função fora do plano mantém o título e as abas que o plano tem, para poder voltar', () => {
  open('/app/financial/settings');
  expect(screen.getByText('Função fora do plano')).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'Financeiro' })).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Lançamentos' }).getAttribute('href')).toBe(
    '/app/financial/entries',
  );
  expect(screen.queryByRole('link', { name: 'Fluxo de caixa' })).toBeNull();
});

it('sem acesso ao Financeiro, quem cuida de honorários ainda vê a aba deles', () => {
  access.financial = false;
  open('/app/financial/entries');
  expect(screen.getByText('Acesso restrito')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Honorários' })).toBeTruthy();
});
