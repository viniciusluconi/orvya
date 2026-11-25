import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { useState, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import { FunctionsTab, PlanFunctionsField } from './PlanFunctions';

vi.mock('@/lib/auth', () => ({
  useMe: () => ({ user: { id: 'actor', platformRole: 'SUPER_ADMIN', platformAreas: [], isPrimarySuperAdmin: true }, memberships: [] }),
}));

const clients: QueryClient[] = [];
afterEach(() => { cleanup(); clients.splice(0).forEach((client) => client.clear()); vi.restoreAllMocks(); });

/** ODSign desligado para todos em Funcionalidades; o CRM ligado. */
const FLAGS = [{ key: 'odsign', description: null, enabledGlobal: false }, { key: 'kanban', description: null, enabledGlobal: true }];
const plan = (id: string, name: string, features: Record<string, boolean>, isPublic = true, sortOrder = 0) => ({
  id, code: id.toUpperCase(), name, description: null, isPublic, isActive: true, sortOrder, features, prices: [], addons: [], subscribers: 0,
});

function wrap(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  clients.push(client);
  render(<QueryClientProvider client={client}><MemoryRouter><FeedbackProvider>{ui}</FeedbackProvider></MemoryRouter></QueryClientProvider>);
}

function Drawer({ initial, onChange }: { initial: Record<string, boolean>; onChange: (next: Record<string, boolean>) => void }) {
  const [value, setValue] = useState(initial);
  return <PlanFunctionsField value={value} onChange={(next) => { setValue(next); onChange(next); }} />;
}

const switchOf = (name: string, scope: HTMLElement = document.body) => within(scope).getByRole('switch', { name });
const isOn = (element: HTMLElement) => element.getAttribute('aria-checked') === 'true';

describe('funções do plano', () => {
  it('na gaveta, agrupa as funções, mostra o padrão de cada uma e grava a escolha explícita', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(FLAGS as never);
    const onChange = vi.fn();
    wrap(<Drawer initial={{ billing: true }} onChange={onChange} />);
    // Sem marcação vale o padrão de cada função: só o Financeiro completo fica de fora.
    expect(screen.getByText('8 de 9 incluídas')).toBeTruthy();
    expect(isOn(switchOf('Financeiro completo no plano'))).toBe(false);
    expect(isOn(switchOf('Cálculos jurídicos no plano'))).toBe(true);
    const signature = screen.getByRole('region', { name: 'Assinatura eletrônica' });
    expect(await within(signature).findByText('Desligada para todos')).toBeTruthy();
    expect(within(screen.getByRole('region', { name: 'Rotina e atendimento' })).queryByText('Desligada para todos')).toBeNull();

    fireEvent.click(switchOf('CRM (kanban) no plano'));
    // Chaves fora da lista (billing) ficam como estavam.
    expect(onChange).toHaveBeenLastCalledWith({ billing: true, kanban: false });
    expect(screen.getByText('7 de 9 incluídas')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Incluir todas' }));
    expect(onChange).toHaveBeenLastCalledWith({ billing: true, lawsuitSearch: true, publications: true, kanban: true, workflows: true, calculations: true, documents: true, financial: true, odsign: true, aiAnalysis: true });
    expect(screen.getByText('9 de 9 incluídas')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Tirar todas' }));
    expect(screen.getByText('0 de 9 incluídas')).toBeTruthy();
  });

  it('na aba Funções, mostra os planos lado a lado e inclui ou tira a função na hora', async () => {
    const plans = [plan('cortesia', 'Cortesia', {}, false, 0), plan('pro', 'Profissional', { financial: true, kanban: false, billing: true }, true, 2), plan('start', 'Essencial', {}, true, 1)];
    vi.spyOn(api, 'get').mockImplementation(async (path) => (path === '/superadmin/plans' ? plans : FLAGS) as never);
    const patch = vi.spyOn(api, 'patch').mockResolvedValue({} as never);
    wrap(<FunctionsTab />);

    const routine = await screen.findByRole('region', { name: 'Funções por plano: Rotina e atendimento' });
    // À venda primeiro (na ordem do catálogo), internos por último.
    const headers = within(routine).getAllByRole('columnheader').map((header) => header.textContent);
    expect(headers).toEqual(['Função', 'Essencial', 'Profissional', 'CortesiaInterno']);
    expect(isOn(switchOf('CRM (kanban) no plano Profissional', routine))).toBe(false);
    expect(isOn(switchOf('CRM (kanban) no plano Essencial', routine))).toBe(true);
    const finance = screen.getByRole('region', { name: 'Funções por plano: Financeiro' });
    expect(isOn(switchOf('Financeiro completo no plano Profissional', finance))).toBe(true);
    expect(isOn(switchOf('Financeiro completo no plano Essencial', finance))).toBe(false);
    expect(await screen.findByText(/Funções desligadas para todos não chegam a nenhum plano/)).toBeTruthy();

    fireEvent.click(switchOf('CRM (kanban) no plano Profissional', routine));
    // Grava só o plano tocado, preservando as outras marcações dele.
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/superadmin/plans/pro', { features: { financial: true, kanban: true, billing: true } }));
    expect(await screen.findByText('CRM (kanban) incluída no plano Profissional.')).toBeTruthy();

    fireEvent.click(switchOf('Financeiro completo no plano Essencial', finance));
    await waitFor(() => expect(patch).toHaveBeenLastCalledWith('/superadmin/plans/start', { features: { financial: true } }));
  });
});
