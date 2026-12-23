import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api, ApiError } from '@/lib/api';
import ReportsPage from './ReportsPage';
import { presetRange } from './filterUtils';

let financial = true;
vi.mock('@/lib/auth', () => ({ usePerms: () => ({ can: () => financial, feature: () => true }) }));
const clients: QueryClient[] = [];
beforeEach(() => {
  financial = true;
  vi.spyOn(api, 'get').mockImplementation(async (path, query) => {
    if (path.endsWith('/count'))
      return {
        count: JSON.parse(String(query?.filters)).q ? 2 : 47,
        unit: 'registros',
        items: [{ name: 'Registro que não deve ser listado' }],
      } as never;
    if (path === '/suggest') return [{ id: 'process', label: 'Processo selecionado' }] as never;
    if (path === '/financial/accounts')
      return [
        { id: 'efi', name: 'Conta Efí', chargeEnabled: true, chargeProvider: 'EFI' },
        { id: 'asaas', name: 'Conta Asaas', chargeEnabled: true, chargeProvider: 'ASAAS' },
        { id: 'disabled', name: 'Conta sem cobrança', chargeEnabled: false },
      ] as never;
    return [] as never;
  });
  vi.spyOn(api, 'openPdf').mockResolvedValue({ status: 'opened' } as never);
  vi.spyOn(api, 'download').mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});
function open(query = '') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <MemoryRouter initialEntries={[`/app/reports${query}`]}>
      <QueryClientProvider client={client}>
        <FeedbackProvider>
          <ReportsPage />
        </FeedbackProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

it('navega entre os nove relatórios e mostra a quantidade, sem listar registros', async () => {
  open();
  await screen.findByText('47');
  const nav = within(await openReports('Atividades'));
  expect(nav.getAllByRole('menuitem')).toHaveLength(11); // nove relatórios, a Análise de atividades e o Business Intelligence
  expect(nav.getByRole('menuitem', { name: 'Atividades' }).getAttribute('aria-current')).toBe('page');
  expect(screen.queryByRole('table')).toBeNull();
  expect(screen.queryByText('Registro que não deve ser listado')).toBeNull();
});

it('aplica os mesmos filtros à contagem e ao arquivo e bloqueia geração com filtros não aplicados', async () => {
  open();
  await screen.findByText('47');
  fireEvent.change(reportSearch(), { target: { value: 'Conciliação' } });
  expect((screen.getByRole('button', { name: 'Gerar PDF' }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.queryByText('47')).toBeNull();
  expect(screen.getByText('Alterações pendentes')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Aplicar filtros' }));
  await screen.findByText('2');
  fireEvent.click(screen.getByRole('button', { name: 'Gerar PDF' }));
  await waitFor(() =>
    expect(api.openPdf).toHaveBeenCalledWith('/reports/activities/print', {
      filters: JSON.stringify({ status: 'OPEN', sort: 'dueDate:asc', q: 'Conciliação' }),
    }),
  );
});

it('preserva filtros ao trocar de relatório e exporta os dados filtrados', async () => {
  open();
  await screen.findByText('47');
  fireEvent.change(reportSearch(), { target: { value: 'Maria' } });
  fireEvent.click(screen.getByRole('button', { name: 'Aplicar filtros' }));
  await screen.findByText('2');
  await pickReport('Atividades', 'Contatos');
  await screen.findByText('47');
  await pickReport('Contatos', 'Atividades');
  await screen.findByText('2');
  expect((reportSearch() as HTMLInputElement).value).toBe('Maria');
  fireEvent.click(screen.getByRole('button', { name: 'Exportar planilha' }));
  await waitFor(() =>
    expect(api.download).toHaveBeenCalledWith(
      '/activities/export',
      { status: 'OPEN', sort: 'dueDate:asc', q: 'Maria' },
      'atividades.xlsx',
    ),
  );
});

it('oculta os relatórios financeiros do menu e do seletor sem permissão, inclusive por URL', async () => {
  financial = false;
  open('?tab=charges');
  await screen.findByText('47');
  const nav = within(await openReports('Atividades'));
  expect(nav.getAllByRole('menuitem')).toHaveLength(8); // seis relatórios, a Análise de atividades e o Business Intelligence
  expect(nav.queryByRole('menuitem', { name: 'Cobranças' })).toBeNull();
  expect(nav.queryByRole('menuitem', { name: 'Extrato' })).toBeNull();
  expect(nav.queryByRole('menuitem', { name: 'Fluxo de caixa' })).toBeNull();
  expect(screen.queryByRole('option', { name: 'Fluxo de caixa' })).toBeNull();
  expect(screen.queryByRole('option', { name: 'Cobranças' })).toBeNull();
  expect(vi.mocked(api.get).mock.calls.some(([path]) => path.startsWith('/financial/'))).toBe(false);
});

it('solicita o processo antes de consultar partes ou gerar o arquivo', () => {
  open('?tab=parties');
  expect(screen.getByText('Selecione um processo.')).toBeTruthy();
  expect((screen.getByRole('button', { name: 'Gerar PDF' }) as HTMLButtonElement).disabled).toBe(true);
  expect(vi.mocked(api.get).mock.calls.some(([path]) => path === '/reports/parties/count')).toBe(false);
});

it('troca o relatório na navegação secundária e preserva alterações pendentes', async () => {
  open();
  await screen.findByText('47');
  fireEvent.change(reportSearch(), { target: { value: 'Rascunho' } });
  await pickReport('Atividades', 'Contatos');
  await screen.findByRole('region', { name: 'Contatos' });
  await pickReport('Contatos', 'Atividades');
  expect((reportSearch() as HTMLInputElement).value).toBe('Rascunho');
  expect(screen.getByText('Alterações pendentes')).toBeTruthy();
  expect((screen.getByRole('button', { name: 'Gerar PDF' }) as HTMLButtonElement).disabled).toBe(true);
});

it('preenche o período com um atalho e só consulta após a confirmação geral', async () => {
  open();
  await screen.findByText('47');
  const calls = vi.mocked(api.get).mock.calls.filter(([path]) => path.endsWith('/count')).length;
  fireEvent.change(screen.getByRole('combobox', { name: 'Período das atividades' }), {
    target: { value: 'last30' },
  });
  expect(vi.mocked(api.get).mock.calls.filter(([path]) => path.endsWith('/count'))).toHaveLength(calls);
  fireEvent.click(screen.getByRole('button', { name: 'Aplicar filtros' }));
  await waitFor(() =>
    expect(api.get).toHaveBeenCalledWith(
      '/reports/activities/count',
      {
        filters: JSON.stringify({ status: 'OPEN', sort: 'dueDate:asc', ...presetRange('last30') }),
      },
      expect.anything(),
    ),
  );
});

it('bloqueia datas invertidas sem enviar outra consulta', async () => {
  open();
  await screen.findByText('47');
  fireEvent.change(screen.getByRole('combobox', { name: 'Período das atividades' }), {
    target: { value: 'custom' },
  });
  fireEvent.change(screen.getByRole('textbox', { name: 'Data inicial' }), {
    target: { value: '20/11/2026' },
  });
  fireEvent.change(screen.getByRole('textbox', { name: 'Data final' }), { target: { value: '01/11/2026' } });
  expect(screen.getByRole('alert').textContent).toContain('A data inicial deve ser anterior');
  expect((screen.getByRole('button', { name: 'Aplicar filtros' }) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole('button', { name: 'Gerar PDF' }) as HTMLButtonElement).disabled).toBe(true);
  expect(vi.mocked(api.get).mock.calls.filter(([path]) => path.endsWith('/count'))).toHaveLength(1);
});

it('restaura filtros e datas sem manter um rascunho divergente', async () => {
  open();
  await screen.findByText('47');
  fireEvent.change(screen.getByRole('combobox', { name: 'Período das atividades' }), {
    target: { value: 'custom' },
  });
  fireEvent.change(screen.getByRole('textbox', { name: 'Data inicial' }), {
    target: { value: '01/11/2026' },
  });
  fireEvent.change(reportSearch(), { target: { value: 'Maria' } });
  fireEvent.click(screen.getByRole('button', { name: 'Aplicar filtros' }));
  await screen.findByText('2');
  fireEvent.click(screen.getByRole('button', { name: 'Restaurar padrão' }));
  await screen.findByText('47');
  expect(screen.queryByText('Alterações pendentes')).toBeNull();
  expect((screen.getByRole('combobox', { name: 'Período das atividades' }) as HTMLSelectElement).value).toBe(
    'all',
  );
  expect((reportSearch() as HTMLInputElement).value).toBe('');
  await waitFor(() =>
    expect((screen.getByRole('button', { name: 'Gerar PDF' }) as HTMLButtonElement).disabled).toBe(false),
  );
});

it('seleciona e remove opções sem uma segunda confirmação no popover', async () => {
  open();
  await screen.findByText('47');
  fireEvent.click(screen.getByRole('combobox', { name: /^Tipos de atividade:/ }));
  const dialog = screen.getByRole('dialog', { name: 'Tipos de atividade' });
  fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Tarefa' }));
  expect(within(dialog).queryByRole('button', { name: 'Aplicar' })).toBeNull();
  fireEvent.keyDown(dialog, { key: 'Escape' });
  expect(screen.getByRole('button', { name: 'Remover Tarefa' })).toBeTruthy();
  expect(screen.getByText('Alterações pendentes')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Remover Tarefa' }));
  expect(screen.queryByText('Alterações pendentes')).toBeNull();
  expect(screen.getByText('47')).toBeTruthy();
});

it('indica filtros adicionais ativos mesmo com o grupo recolhido', async () => {
  open();
  await screen.findByText('47');
  const more = screen.getByRole('button', { name: /Mais filtros/ });
  fireEvent.click(more);
  fireEvent.change(screen.getByRole('combobox', { name: 'Prioridade' }), { target: { value: '3' } });
  fireEvent.click(more);
  expect(more.textContent).toContain('1 ativo');
  fireEvent.click(screen.getByRole('button', { name: 'Aplicar filtros' }));
  await waitFor(() =>
    expect(api.get).toHaveBeenCalledWith(
      '/reports/activities/count',
      {
        filters: JSON.stringify({ status: 'OPEN', sort: 'dueDate:asc', priority: '3' }),
      },
      expect.anything(),
    ),
  );
});

it('permite refinar filtros após uma falha na contagem', async () => {
  vi.mocked(api.get).mockImplementation(async (path) => {
    if (path.endsWith('/count')) throw new ApiError(500, 'INTERNAL_ERROR', 'Falha na consulta');
    return [] as never;
  });
  open();
  await screen.findByText('Falha na consulta');
  expect(reportSearch()).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Tentar novamente' })).toBeTruthy();
  expect((screen.getByRole('button', { name: 'Gerar PDF' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(reportSearch(), { target: { value: 'Outro filtro' } });
  expect((screen.getByRole('button', { name: 'Aplicar filtros' }) as HTMLButtonElement).disabled).toBe(false);
});

it('orienta a revisão dos filtros quando o resultado está vazio', async () => {
  vi.mocked(api.get).mockImplementation(async (path) =>
    path.endsWith('/count') ? ({ count: 0, unit: 'registros' } as never) : ([] as never),
  );
  open();
  await screen.findByText('Nenhum registro encontrado');
  expect((screen.getByRole('button', { name: 'Gerar PDF' }) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole('button', { name: 'Exportar planilha' }) as HTMLButtonElement).disabled).toBe(
    true,
  );
});

it('oferece somente contas Efí no extrato e exporta o período aplicado em CSV', async () => {
  open('?tab=statement');
  await screen.findByRole('option', { name: 'Conta Efí' });
  expect(screen.queryByRole('option', { name: 'Conta Asaas' })).toBeNull();
  expect(screen.queryByRole('option', { name: 'Conta sem cobrança' })).toBeNull();
  fireEvent.change(screen.getByRole('combobox', { name: 'Conta Efí' }), { target: { value: 'efi' } });
  fireEvent.click(screen.getByRole('button', { name: 'Aplicar filtros' }));
  await screen.findByText('47');
  fireEvent.click(screen.getByRole('button', { name: 'Exportar CSV' }));
  await waitFor(() =>
    expect(api.download).toHaveBeenCalledWith(
      '/financial/efi/efi/statement/export',
      { ...presetRange('last30'), accountId: 'efi' },
      'extrato.csv',
    ),
  );
});

it('não envia filtros ocultos da listagem no relatório completo de um processo', async () => {
  open('?tab=matters');
  await screen.findByText('47');
  fireEvent.change(screen.getByRole('combobox', { name: 'Filtrar por data de' }), {
    target: { value: 'CREATED' },
  });
  fireEvent.change(screen.getByRole('combobox', { name: 'Período dos processos' }), {
    target: { value: 'custom' },
  });
  fireEvent.change(screen.getByRole('textbox', { name: 'Data inicial' }), {
    target: { value: '20/11/2026' },
  });
  fireEvent.change(screen.getByRole('textbox', { name: 'Data final' }), { target: { value: '01/11/2026' } });
  fireEvent.change(screen.getByRole('combobox', { name: 'Modelo do relatório' }), {
    target: { value: 'DETAIL' },
  });
  fireEvent.click(screen.getByRole('combobox', { name: 'Processo' }));
  fireEvent.click(await screen.findByRole('option', { name: 'Processo selecionado' }));
  fireEvent.click(screen.getByRole('button', { name: 'Aplicar filtros' }));
  await screen.findByText('47');
  fireEvent.click(screen.getByRole('button', { name: 'Gerar PDF' }));
  await waitFor(() =>
    expect(api.openPdf).toHaveBeenCalledWith('/reports/matters/print', {
      filters: JSON.stringify({ model: 'DETAIL', matterId: 'process' }),
    }),
  );
  expect(screen.queryByRole('button', { name: 'Exportar planilha' })).toBeNull();
});

/**
 * Navegação secundária: desde 17/12/2026 é um menu suspenso aberto pelo título do relatório aberto (no lugar da coluna
 * ao lado). O menu leva o nome do botão que o abre (aria-labelledby do Radix).
 */
async function openReports(current: string) {
  const name = `Tipos de relatório: ${current}`;
  fireEvent.keyDown(await screen.findByRole('button', { name }), { key: 'Enter' });
  return screen.findByRole('menu', { name });
}

async function pickReport(current: string, next: string) {
  fireEvent.click(within(await openReports(current)).getByRole('menuitem', { name: next }));
}

/** A pesquisa fica sempre visível, no mesmo campo de busca da Agenda. */
function reportSearch() {
  return screen.getByRole('searchbox', { name: 'Pesquisar' });
}

it('02-1b-14 e 02-1b-15: o relatório de cobranças avisa se a conta não sincronizou e desde quando há cobranças', async () => {
  const get = vi.mocked(api.get).getMockImplementation()!;
  const mirror = { syncedAt: null, from: '2025-08-10', problem: 'UNAVAILABLE', message: 'Efí fora do ar.' };
  vi.mocked(api.get).mockImplementation(async (path, ...rest) =>
    path === '/reports/charges/count'
      ? ({ count: 3, unit: 'registros', mirror } as never)
      : get(path, ...rest),
  );
  open('?tab=charges');
  await screen.findByRole('option', { name: 'Conta Efí' });
  fireEvent.change(screen.getByLabelText(/^Conta de cobrança/), { target: { value: 'efi' } });
  fireEvent.click(screen.getByRole('button', { name: 'Aplicar filtros' }));
  expect(await screen.findByText('Lista sem as últimas mudanças da Efí')).toBeTruthy();
  expect(screen.getByText(/emitidas desde 10\/08\/2025.*informe a data inicial do período/)).toBeTruthy();
});

it('02-1b-26: o relatório de cobranças diz quando o período pedido passa do limite de 5 anos', async () => {
  const get = vi.mocked(api.get).getMockImplementation()!;
  const mirror = { syncedAt: null, from: '2021-12-23', problem: null, message: null, limited: true };
  vi.mocked(api.get).mockImplementation(async (path, ...rest) =>
    path === '/reports/charges/count'
      ? ({ count: 0, unit: 'registros', mirror } as never)
      : get(path, ...rest),
  );
  open('?tab=charges');
  await screen.findByRole('option', { name: 'Conta Efí' });
  fireEvent.change(screen.getByLabelText(/^Conta de cobrança/), { target: { value: 'efi' } });
  fireEvent.click(screen.getByRole('button', { name: 'Aplicar filtros' }));
  const title = 'Podem faltar cobranças antigas neste período';
  expect((await screen.findByText(/emitidas desde 23\/12\/2021/)).textContent).not.toMatch(/informe/);
  expect(screen.queryByText(title)).toBeNull();
  fireEvent.change(screen.getByLabelText(/^Período de vencimento/), { target: { value: 'last30' } });
  fireEvent.click(screen.getByRole('button', { name: 'Aplicar filtros' }));
  expect(await screen.findByText(title)).toBeTruthy();
  expect(screen.getByText(/emitidas desde 23\/12\/2021.*últimos 5 anos/)).toBeTruthy();
});
