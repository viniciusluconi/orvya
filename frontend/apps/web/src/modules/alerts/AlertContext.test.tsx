import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ALERT_CATEGORIES } from '@orvya/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { AlertContext } from './AlertContext';
import { alertContextTarget, loadAlertContext } from './alertContextLoader';
import type { AlertRow } from './types';

const session = vi.hoisted(() => ({ tenantId: 'tenant', userId: 'user', financial: true }));
vi.mock('@/lib/auth', () => ({
  useMe: () => ({
    tenant: { id: session.tenantId },
    user: { id: session.userId },
    membership: { canAccessFinancial: session.financial },
  }),
}));
const matter = { id: 'matter', title: 'Ana Silva x Banco Exemplo', cnjNumber: '00012345620258260001' };
const label = '0001234-56.2025.8.26.0001 · Ana Silva x Banco Exemplo';
const clients: QueryClient[] = [];
const alert = (overrides: Partial<AlertRow> = {}): AlertRow => ({
  id: 'notice',
  category: 'LAWSUIT',
  title: 'Novo aviso',
  body: null,
  link: '/app/matters/matter',
  important: false,
  readAt: null,
  createdAt: '2026-11-05T12:00:00Z',
  ...overrides,
});
function view(value: AlertRow) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  const wrap = (item: AlertRow) => (
    <QueryClientProvider client={client}>
      <AlertContext alert={item} />
    </QueryClientProvider>
  );
  return { ...render(wrap(value)), wrap, client };
}
beforeEach(() => {
  session.tenantId = 'tenant';
  session.userId = 'user';
  session.financial = true;
  vi.spyOn(api, 'get').mockResolvedValue({ matter });
});
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});

describe('vínculo completo das notificações', () => {
  it.each(ALERT_CATEGORIES)(
    'exibe CNJ pontuado e partes na categoria %s, mesmo com a API anterior',
    async (category) => {
      view(alert({ category }));
      expect(await screen.findByText(label)).toBeTruthy();
      expect(api.get).toHaveBeenCalledWith('/matters/matter/overview', undefined, {
        signal: expect.any(AbortSignal),
      });
    },
  );

  it('reutiliza o contexto entregue pela API sem consultas adicionais', () => {
    view(alert({ matter, contextLabel: 'Audiência de conciliação' }));
    expect(screen.getByText(`Audiência de conciliação · ${label}`)).toBeTruthy();
    expect(api.get).not.toHaveBeenCalled();
  });

  it('mostra o nome da atividade junto ao processo e às partes', async () => {
    vi.mocked(api.get).mockResolvedValue({ title: 'Preparar recurso', matter });
    view(alert({ category: 'TASK', link: '/app/workspace?activity=task' }));
    expect(await screen.findByText(`Preparar recurso · ${label}`)).toBeTruthy();
    expect(api.get).toHaveBeenCalledWith('/activities/task', undefined, { signal: expect.any(AbortSignal) });
  });

  it('mostra as partes encontradas pela busca mesmo antes de importar o resultado', async () => {
    vi.mocked(api.get).mockResolvedValue({
      cnjNumber: matter.cnjNumber,
      matterId: null,
      matterTitle: null,
      result: [{ cnjNumber: matter.cnjNumber, title: matter.title }],
    });
    view(alert({ link: '/app/lawsuit-search/results?tab=individual&search=search' }));
    expect(await screen.findByText(label)).toBeTruthy();
  });

  it('deduplica consultas de vários avisos sobre a mesma atividade', async () => {
    vi.mocked(api.get).mockResolvedValue({ title: 'Recurso', matter });
    const { client } = view(alert({ id: 'one', link: '/app/workspace?activity=task' }));
    render(
      <QueryClientProvider client={client}>
        <AlertContext alert={alert({ id: 'two', link: '/app/workspace?activity=task' })} />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getAllByText(`Recurso · ${label}`)).toHaveLength(2));
    expect(api.get).toHaveBeenCalledOnce();
  });

  it('completa as partes da busca mesmo quando a API só informa o número', async () => {
    vi.mocked(api.get).mockResolvedValue({
      cnjNumber: matter.cnjNumber,
      matterId: null,
      matterTitle: null,
      result: [{ cnjNumber: matter.cnjNumber, title: matter.title }],
    });
    view(
      alert({
        link: '/app/lawsuit-search/results?search=search',
        contextLabel: '0001234-56.2025.8.26.0001',
        matter: null,
      }),
    );
    expect(await screen.findByText(label)).toBeTruthy();
  });

  it('não reutiliza dados do escritório anterior', async () => {
    const { rerender, wrap } = view(alert());
    await screen.findByText(label);
    session.tenantId = 'other-tenant';
    vi.mocked(api.get).mockResolvedValue({ matter: { ...matter, title: 'Outro processo' } });
    rerender(wrap(alert()));
    expect(screen.queryByText(label)).toBeNull();
    expect(await screen.findByText('0001234-56.2025.8.26.0001 · Outro processo')).toBeTruthy();
    expect(api.get).toHaveBeenCalledTimes(2);
  });

  it('não exibe conteúdo de um registro sem acesso nem repete a requisição negada', async () => {
    vi.mocked(api.get).mockRejectedValue(new Error('Registro não encontrado'));
    const { container, client } = view(alert());
    await waitFor(() => expect(client.getQueryCache().getAll()[0].state.status).toBe('error'));
    expect(container.textContent).toBe('');
    expect(api.get).toHaveBeenCalledOnce();
  });

  it('respeita a permissão financeira e os avisos genéricos sem registro individual', () => {
    session.financial = false;
    const { container } = view(alert({ link: '/app/financial/bills?bill=bill' }));
    expect(container.textContent).toBe('');
    view(alert({ category: 'PUBLICATION', link: '/app/publications' }));
    expect(alertContextTarget('https://outside.example/app/matters/matter')).toBeNull();
    // Aviso gravado antes de 12/2026, com o endereço antigo da fatura.
    expect(alertContextTarget('/app/financial/bills/b1')).toEqual({ kind: 'bill', id: 'b1' });
    expect(api.get).not.toHaveBeenCalled();
  });

  it('não consulta novamente quando a API informa que não há vínculo visível', () => {
    view(alert({ contextLabel: null, matter: null }));
    expect(api.get).not.toHaveBeenCalled();
  });

  it('inclui cliente e todos os processos distintos de uma fatura', async () => {
    vi.mocked(api.get).mockResolvedValue({
      number: 12,
      client: { name: 'Ana Silva' },
      honoraries: [{ matter }],
      expenses: [{ matter }],
    });
    expect(await loadAlertContext({ kind: 'bill', id: 'bill' }, new AbortController().signal)).toBe(
      `Fatura nº 12 · Ana Silva · ${label}`,
    );
  });

  it('inclui o nome do contato do portal', async () => {
    vi.mocked(api.get).mockResolvedValueOnce({ name: 'Ana Silva' });
    expect(await loadAlertContext({ kind: 'contact', id: 'contact' }, new AbortController().signal)).toBe(
      'Ana Silva',
    );
  });
});
