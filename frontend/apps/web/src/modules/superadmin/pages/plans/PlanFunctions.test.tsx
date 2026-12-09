import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { useState, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import { FunctionsTab, PlanFunctionsField } from './PlanFunctions';

vi.mock('@/lib/auth', () => ({
  ME_KEY: ['auth', 'me'],
  useMe: () => ({
    user: { id: 'actor', platformRole: 'SUPER_ADMIN', platformAreas: [], isPrimarySuperAdmin: true },
    memberships: [],
  }),
}));

const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});

const plan = (
  id: string,
  name: string,
  features: Record<string, boolean>,
  isPublic = true,
  sortOrder = 0,
) => ({
  id,
  code: id.toUpperCase(),
  name,
  description: null,
  isPublic,
  isActive: true,
  sortOrder,
  features,
  prices: [],
  addons: [],
  subscribers: 0,
});

function wrap(ui: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <FeedbackProvider>{ui}</FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function Drawer({
  initial,
  onChange,
}: {
  initial: Record<string, boolean>;
  onChange: (next: Record<string, boolean>) => void;
}) {
  const [value, setValue] = useState(initial);
  return (
    <PlanFunctionsField
      value={value}
      onChange={(next) => {
        setValue(next);
        onChange(next);
      }}
    />
  );
}

const switchOf = (name: string, scope: HTMLElement = document.body) =>
  within(scope).getByRole('switch', { name });
const isOn = (element: HTMLElement) => element.getAttribute('aria-checked') === 'true';

describe('funções do plano', () => {
  it('na gaveta, agrupa as funções, mostra o padrão de cada uma e grava a escolha explícita', async () => {
    const onChange = vi.fn();
    wrap(<Drawer initial={{ billing: true }} onChange={onChange} />);
    expect(screen.getByText('11 de 11 incluídas')).toBeTruthy();
    expect(isOn(switchOf('Financeiro completo no plano'))).toBe(true);
    expect(isOn(switchOf('Cálculos jurídicos no plano'))).toBe(true);
    expect(isOn(switchOf('Cálculos previdenciários no plano'))).toBe(true);

    fireEvent.click(switchOf('Workflows no plano'));
    expect(onChange).toHaveBeenLastCalledWith({ billing: true, workflows: false });
    expect(screen.getByText('10 de 11 incluídas')).toBeTruthy();

    fireEvent.click(switchOf('Cálculos jurídicos no plano'));
    expect(isOn(switchOf('Cálculos previdenciários no plano'))).toBe(false);
    expect(screen.getByText('7 de 11 incluídas')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Incluir todas' }));
    expect(Object.values(onChange.mock.lastCall![0])).toEqual(Array(11).fill(true));
    expect(screen.getByText('11 de 11 incluídas')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Tirar todas' }));
    expect(screen.getByText('0 de 11 incluídas')).toBeTruthy();
  });

  it('na aba Funções, mostra um cartão por função com os planos e inclui ou tira a função na hora', async () => {
    const plans = [
      plan('cortesia', 'Cortesia', {}, false, 0),
      plan('pro', 'Profissional', { financial: true, workflows: false, billing: true }, true, 2),
      plan('start', 'Essencial', {}, true, 1),
    ];
    vi.spyOn(api, 'get').mockResolvedValue(plans as never);
    const patch = vi.spyOn(api, 'patch').mockResolvedValue({} as never);
    wrap(<FunctionsTab />);

    const routine = await screen.findByRole('list', { name: 'Funções por plano' });
    // Um cartão por função; dentro, à venda primeiro (na ordem do catálogo), internos por último.
    const workflows = within(routine).getByRole('article', { name: 'Workflows' });
    // Só o nome do plano: o botão de cada linha tem o próprio rótulo escondido ("Workflows no plano …").
    const names = within(workflows)
      .getAllByRole('listitem')
      .map((item) => item.querySelector('span')?.textContent);
    expect(names).toEqual(['Essencial', 'Profissional', 'Cortesia· Interno']);
    expect(isOn(switchOf('Workflows no plano Profissional', routine))).toBe(false);
    expect(isOn(switchOf('Workflows no plano Essencial', routine))).toBe(true);
    const finance = routine;
    expect(isOn(switchOf('Financeiro completo no plano Profissional', finance))).toBe(true);
    expect(isOn(switchOf('Financeiro completo no plano Essencial', finance))).toBe(true);

    fireEvent.click(switchOf('Workflows no plano Profissional', routine));
    // Grava só o plano tocado, preservando as outras marcações dele.
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith('/superadmin/plans/pro', { features: { workflows: true } }),
    );
    expect(await screen.findByText('Workflows incluída no plano Profissional.')).toBeTruthy();

    fireEvent.click(switchOf('Financeiro completo no plano Essencial', finance));
    await waitFor(() =>
      expect(patch).toHaveBeenLastCalledWith('/superadmin/plans/start', { features: { financial: false } }),
    );
  });
});
