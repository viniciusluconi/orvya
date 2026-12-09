import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api, ApiError } from '@/lib/api';
import CalculationPage from './CalculationPage';

vi.mock('@/lib/auth', async (original) => ({
  ...(await original<typeof import('@/lib/auth')>()),
  usePerms: () => ({ can: () => true, feature: () => true, planFeature: () => true, readOnly: false }),
  useMe: () => ({
    user: { id: 'u1', name: 'Pessoa', google: null, platformRole: 'NONE' },
    tenant: { id: 't1', name: 'Escritório' },
    membership: { profile: 'COORDINATOR' },
  }),
}));

const UNAVAILABLE =
  'O índice IPC-IBGE (extinto) está indisponível: não há fonte com a série histórica. Escolha outro índice.';

function renderPage() {
  vi.spyOn(api, 'get').mockImplementation(async (path) => {
    if (path === '/calculations/indices') {
      return {
        items: [
          {
            code: 'IPCA',
            label: 'IPCA (IBGE)',
            firstDate: '1980-01-01',
            coveredThrough: '2026-09-30',
            available: true,
            unavailableReason: null,
          },
          {
            code: 'IPC_IBGE',
            label: 'IPC-IBGE (extinto)',
            firstDate: null,
            coveredThrough: null,
            available: false,
            unavailableReason: UNAVAILABLE,
          },
        ],
      } as never;
    }
    return { items: [] } as never;
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter([{ path: '/app/calculations/new', element: <CalculationPage /> }], {
    initialEntries: ['/app/calculations/new'],
  });
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <RouterProvider router={router} />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('índice de correção sem fonte', () => {
  it('aparece como indisponível na seleção, com o motivo, em vez de "sem cobertura"', async () => {
    renderPage();
    const option = await screen.findByRole('option', { name: 'IPC-IBGE (extinto) — indisponível' });
    expect((option as HTMLOptionElement).disabled).toBe(true);
    expect((screen.getByRole('option', { name: 'IPCA (IBGE)' }) as HTMLOptionElement).disabled).toBe(false);
  });

  it('cálculo que já usa o índice mostra o motivo e não pede para aguardar a carga', async () => {
    renderPage();
    const select = await screen.findByLabelText('Índice de correção');
    await screen.findByRole('option', { name: 'IPC-IBGE (extinto) — indisponível' });
    fireEvent.change(select, { target: { value: 'IPC_IBGE' } });
    expect(await screen.findByText(UNAVAILABLE)).toBeTruthy();
    expect(screen.queryByText(/Série ainda sem cobertura/)).toBeNull();
  });
});

describe('componentes compartilhados do formulário', () => {
  it('usa campos de data, valor e percentual do design system', async () => {
    renderPage();
    const updateDate = await screen.findByLabelText('Atualizar até');
    // DateInput: texto dd/mm/aaaa com calendário próprio, não o seletor nativo.
    expect(updateDate.getAttribute('type')).not.toBe('date');
    expect((updateDate as HTMLInputElement).value).toMatch(/^\d{2}\/\d{2}\/\d{4}$/);
    expect(screen.getAllByRole('button', { name: 'Abrir calendário' }).length).toBeGreaterThan(0);

    fireEvent.change(screen.getByLabelText('Modalidade'), { target: { value: 'COUNTING' } });
    const rate = screen.getByLabelText('Taxa') as HTMLInputElement;
    expect(rate.value).toBe('1,00');
    expect(rate.closest('[data-slot="input-group"]')?.textContent).toContain('%');

    // Pagamentos entram como valor negativo.
    const value = screen.getByLabelText('Valor da parcela 1') as HTMLInputElement;
    fireEvent.change(value, { target: { value: '-150000' } });
    expect(value.value).toBe('-1.500,00');

    expect((screen.getByRole('button', { name: 'Remover parcela 1' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar parcela' }));
    expect((screen.getByRole('button', { name: 'Remover parcela 2' }) as HTMLButtonElement).disabled).toBe(
      false,
    );
  });
});

describe('textos do servidor e datas', () => {
  it('mostra a cobertura da série em dd/mm/aaaa', async () => {
    renderPage();
    const select = await screen.findByLabelText('Índice de correção');
    await screen.findByRole('option', { name: 'IPCA (IBGE)' });
    fireEvent.change(select, { target: { value: 'IPCA' } });
    expect(await screen.findByText('Série disponível até 30/09/2026')).toBeTruthy();
    expect(screen.queryByText(/2026-09-30/)).toBeNull();
  });

  it('não repete "Parcela N" quando a mensagem do servidor já começa por ele', async () => {
    renderPage();
    vi.spyOn(api, 'post').mockRejectedValue(
      new ApiError(422, 'CALCULATION_INVALID', 'Confira os dados do cálculo.', {
        errors: [
          { code: 'INVALID_ITEM_DATE', seq: 1, message: 'Parcela 1: data inválida (31/02/2026).' },
          { code: 'INVALID_NUMBER', seq: 12, message: 'Parcela 12 – Valor: valor numérico inválido.' },
          { code: 'OTHER', seq: 3, message: 'valor fora do intervalo.' },
        ],
      }),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Salvar rascunho' }));
    const banner = await screen.findByText(/Parcela 1: data inválida/);
    expect(banner.textContent).toBe(
      'Parcela 1: data inválida (31/02/2026).\nParcela 12 – Valor: valor numérico inválido.\nParcela 3: valor fora do intervalo.',
    );
    expect(screen.queryByText(/Parcela 1: Parcela 1/)).toBeNull();
  });
});
