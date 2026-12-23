import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import ResultsPage from './ResultsPage';

vi.mock('@/lib/auth', () => ({
  usePerms: () => ({ readOnly: false, can: () => true, feature: () => true }),
  useRefreshMe: () => vi.fn(),
}));
vi.mock('@/lib/backgroundJobs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/backgroundJobs')>()),
  useJobPolling: () => ({ running: false, start: vi.fn() }),
}));
const clients: QueryClient[] = [];
let monitor: Record<string, unknown>;
beforeEach(() => {
  monitor = {
    id: 'monitoring:monitor',
    mode: 'LINK',
    status: 'FAILED',
    monitoringStatus: 'FAILED',
    canRetry: true,
    cnjNumber: '00070822720258160021',
    cnjFormatted: '0007082-27.2025.8.16.0021',
    court: null,
    matterId: 'matter',
    matterTitle: 'Processo cadastrado',
    resultCount: 1,
    importableCount: 0,
    resultNextCursor: null,
    errorMessage: 'A fonte não concluiu a coleta.',
    createdAt: '2026-11-03T12:00:00Z',
    lastSyncAt: null,
    nextAttemptAt: '2026-11-03T13:00:00Z',
    result: [
      {
        resultIndex: 0,
        cnjNumber: '00070822720258160021',
        cnjFormatted: '0007082-27.2025.8.16.0021',
        title: 'COOPER CARD ADMINISTRADORA DE CARTOES LTDA x HILDA COSTA DA SILVA',
        importedMatterId: 'matter',
      },
    ],
  };
  vi.spyOn(api, 'get').mockImplementation(async (url) =>
    url === '/lawsuit-monitors'
      ? ({ items: [monitor], total: 1, nextCursor: null } as never)
      : (monitor as never),
  );
});
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});
async function setup(path = '/app/lawsuit-search/results?tab=links&search=monitoring:monitor') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(qc);
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <FeedbackProvider>
          <ResultsPage />
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return await screen.findByRole('dialog', { name: '0007082-27.2025.8.16.0021' });
}
it('mostra o processo já vinculado mesmo quando a coleta falha, sem oferecer importação', async () => {
  const modal = await setup();
  expect(within(modal).getByText('A fonte não concluiu a coleta.')).toBeTruthy();
  expect(within(modal).getByRole('link', { name: 'Abrir processo' }).getAttribute('href')).toBe(
    '/app/matters/matter',
  );
  expect(within(modal).queryByRole('button', { name: /Importar/ })).toBeNull();
  expect(screen.getByText('Cadastros vinculados')).toBeTruthy();
  expect(within(modal).getByText('Falha na sincronização')).toBeTruthy();
});

it.each(['CNJ', 'OAB_BATCH', 'COURT_SELECTION', 'MODALITY'])(
  'pausa e retoma %s no detalhe preservando os resultados parciais',
  async (mode) => {
    monitor = {
      ...monitor,
      id: 'search',
      mode,
      status: 'RUNNING',
      monitoringStatus: undefined,
      canManage: true,
      canPause: true,
      autoImport: false,
      autoImportPending: false,
      result: (monitor.result as object[]).map((row) => ({ ...row, importedMatterId: null })),
    };
    const post = vi.spyOn(api, 'post').mockImplementation(async (url) => {
      monitor = url.endsWith('/pause')
        ? { ...monitor, status: 'PAUSED', pausedAt: '2026-11-04T12:00:00Z', canPause: false, canResume: true }
        : { ...monitor, status: 'QUEUED', pausedAt: null, canPause: true, canResume: false };
      return monitor;
    });
    const modal = await setup(
      `/app/lawsuit-search/results?tab=${mode === 'OAB_BATCH' ? 'batch' : 'individual'}&search=search`,
    );
    fireEvent.click(within(modal).getByRole('button', { name: 'Pausar busca' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/lawsuit-monitors/search/pause'));
    await within(modal).findByText(/Busca pausada. Os resultados recebidos/);
    // O título vem do tribunal em maiúsculas e aparece com a caixa dos nomes.
    expect(
      within(modal).getByText('Cooper Card Administradora de Cartoes Ltda x Hilda Costa da Silva'),
    ).toBeTruthy();
    expect(within(modal).queryByRole('button', { name: 'Importar processo' })).toBeNull();
    fireEvent.click(within(modal).getByRole('button', { name: 'Retomar busca' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/lawsuit-monitors/search/resume'));
    await within(modal).findByText('Busca em andamento');
  },
);

it('permite remover uma busca em andamento com confirmação', async () => {
  monitor = {
    ...monitor,
    id: 'search',
    mode: 'CNJ',
    status: 'RUNNING',
    monitoringStatus: undefined,
    canManage: true,
    canPause: true,
  };
  const del = vi.spyOn(api, 'del').mockResolvedValue(undefined);
  const modal = await setup('/app/lawsuit-search/results?tab=individual&search=search');
  fireEvent.click(within(modal).getByRole('button', { name: 'Remover busca' }));
  const confirmation = await screen.findByRole('dialog', { name: 'Remover busca?' });
  expect(
    within(confirmation).getByText(/Processos já importados continuam cadastrados e monitorados/),
  ).toBeTruthy();
  expect(del).not.toHaveBeenCalled();
  fireEvent.click(within(confirmation).getByRole('button', { name: 'Remover' }));
  await waitFor(() => expect(del).toHaveBeenCalledWith('/lawsuit-monitors/search'));
});

it('desabilita as ações para quem não pode gerenciar a busca', async () => {
  monitor = {
    ...monitor,
    id: 'search',
    mode: 'CNJ',
    status: 'RUNNING',
    monitoringStatus: undefined,
    canManage: false,
    canPause: true,
  };
  const modal = await setup('/app/lawsuit-search/results?tab=individual&search=search');
  expect(within(modal).queryByRole('button', { name: 'Pausar busca' })).toBeNull();
  expect((within(modal).getByRole('button', { name: 'Remover busca' }) as HTMLButtonElement).disabled).toBe(
    true,
  );
});

it.each(['CNJ', 'OAB_BATCH'])('oferece pausa, retomada e remoção na seleção em lote de %s', async (mode) => {
  monitor = {
    ...monitor,
    id: 'search',
    mode,
    status: 'RUNNING',
    monitoringStatus: undefined,
    canManage: true,
    canPause: true,
  };
  let removed = false;
  vi.mocked(api.get).mockImplementation(async (url) =>
    url === '/lawsuit-monitors'
      ? ({ items: removed ? [] : [monitor], total: removed ? 0 : 1, nextCursor: null } as never)
      : (monitor as never),
  );
  const post = vi.spyOn(api, 'post').mockImplementation(async (url) => {
    monitor = url.endsWith('/pause')
      ? { ...monitor, status: 'PAUSED', pausedAt: '2026-11-04T12:00:00Z', canPause: false }
      : { ...monitor, status: 'QUEUED', pausedAt: null, canPause: true };
    return monitor;
  });
  const del = vi.spyOn(api, 'del').mockImplementation(async () => {
    removed = true;
    return undefined as never;
  });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(qc);
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter
        initialEntries={[`/app/lawsuit-search/results?tab=${mode === 'OAB_BATCH' ? 'batch' : 'individual'}`]}
      >
        <FeedbackProvider>
          <ResultsPage />
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const choose = async (action: string) => {
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Selecionar search' }));
    const bar = await screen.findByRole('region', { name: 'Ações em lote' });
    // A ação fica em linha na barra do lote, sem o menu "Ações".
    const button = within(bar).getByRole('button', { name: action });
    await waitFor(() => expect(button.hasAttribute('disabled')).toBe(false));
    fireEvent.click(button);
  };
  await choose('Pausar buscas');
  await waitFor(() => expect(post).toHaveBeenCalledWith('/lawsuit-monitors/search/pause'));
  await screen.findByRole('button', { name: 'Retomar busca' });
  await choose('Retomar buscas');
  await waitFor(() => expect(post).toHaveBeenCalledWith('/lawsuit-monitors/search/resume'));
  await screen.findByRole('button', { name: 'Pausar busca' });
  await choose('Remover buscas');
  const confirmation = await screen.findByRole('dialog', { name: /Remover buscas: 1 registro/ });
  fireEvent.click(within(confirmation).getByRole('button', { name: 'Remover buscas' }));
  await waitFor(() => expect(del).toHaveBeenCalledWith('/lawsuit-monitors/search'));
});
it('reagenda a sincronização e atualiza o modal sem esconder o processo', async () => {
  const post = vi.spyOn(api, 'post').mockImplementation(async () => {
    monitor = { ...monitor, status: 'QUEUED', monitoringStatus: 'QUEUED' };
    return monitor;
  });
  const modal = await setup();
  fireEvent.click(within(modal).getByRole('button', { name: 'Tentar sincronizar novamente' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/lawsuit-monitors/monitoring:monitor/retry'));
  await within(modal).findByText('Sincronização agendada');
  expect(within(modal).getByRole('link', { name: 'Abrir processo' })).toBeTruthy();
  expect(within(modal).queryByText('A fonte não concluiu a coleta.')).toBeNull();
});
it('explica a suspensão por cota e não oferece tentativas que contornem o limite', async () => {
  monitor = { ...monitor, status: 'LINKED', monitoringStatus: 'SUSPENDED', canRetry: false };
  const modal = await setup();
  expect(within(modal).getByText(/O monitoramento está suspenso pela cota/)).toBeTruthy();
  expect(within(modal).queryByRole('button', { name: 'Tentar sincronizar novamente' })).toBeNull();
  expect(within(modal).getByRole('link', { name: 'Abrir processo' })).toBeTruthy();
});

it('mostra resultados progressivos do primeiro acesso sem seleção ou importação manual', async () => {
  monitor = {
    ...monitor,
    mode: 'OAB_BATCH',
    status: 'RUNNING',
    monitoringStatus: undefined,
    autoImport: true,
    autoImportPending: true,
    importedCount: 1,
    resultCount: 2,
    importableCount: 1,
    result: [
      ...(monitor.result as object[]),
      {
        resultIndex: 1,
        cnjNumber: '00070832720258160021',
        cnjFormatted: '0007083-27.2025.8.16.0021',
        title: 'Novo processo',
        importedMatterId: null,
      },
    ],
  };
  const modal = await setup();
  expect(within(modal).getByText(/Os processos são adicionados automaticamente/)).toBeTruthy();
  expect(within(modal).getByRole('link', { name: 'Abrir processo' })).toBeTruthy();
  expect(within(modal).getByText('Adicionando automaticamente…')).toBeTruthy();
  expect(within(modal).queryByRole('checkbox')).toBeNull();
  expect(within(modal).queryByRole('button', { name: /Importar/ })).toBeNull();
});

it('não promete adicionar o que a importação automática já encerrou, e oferece nova tentativa', async () => {
  const [row] = monitor.result as object[];
  monitor = {
    ...monitor,
    id: 'oab',
    mode: 'OAB_BATCH',
    status: 'FOUND',
    monitoringStatus: undefined,
    canManage: true,
    errorMessage: null,
    autoImport: true,
    autoImportPending: false,
    importedCount: 1,
    importFailedCount: 0,
    importWaitingCount: 1,
    resultCount: 3,
    result: [
      row,
      { ...row, resultIndex: 1, title: 'Novo processo', importedMatterId: null },
      { ...row, resultIndex: 2, title: 'Processo parado', importedMatterId: null, stale: true },
    ],
  };
  const post = vi.spyOn(api, 'post').mockResolvedValue({ queued: true } as never);
  const modal = await setup('/app/lawsuit-search/results?tab=batch&search=oab');
  expect(within(modal).queryByText('Adicionando automaticamente…')).toBeNull();
  expect(within(modal).getByText('Ainda não adicionado')).toBeTruthy();
  expect(within(modal).getByText('Sem movimentação há mais de dois anos: não entra sozinho')).toBeTruthy();
  expect(within(modal).queryByText('Os processos elegíveis foram adicionados ao escritório.')).toBeNull();
  expect(within(modal).getByText('1 processo ainda não foi adicionado.')).toBeTruthy();
  fireEvent.click(within(modal).getByRole('button', { name: 'Tentar adicionar pendentes' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/lawsuit-monitors/oab/retry-auto-import'));
});

it.each([
  ['CNJ', false, 'Tentar novamente'],
  ['OAB_BATCH', true, 'Retomar busca'],
])('não oferece repetir a busca %s de outra pessoa a quem não pode', async (mode, autoImport, action) => {
  monitor = {
    ...monitor,
    id: 'search',
    mode,
    status: 'FAILED',
    monitoringStatus: undefined,
    canRetry: undefined,
    canManage: false,
    autoImport,
    importedCount: 0,
    importFailedCount: autoImport ? 1 : 0,
  };
  const modal = await setup(
    `/app/lawsuit-search/results?tab=${mode === 'CNJ' ? 'individual' : 'batch'}&search=search`,
  );
  const names = autoImport ? [action, 'Tentar adicionar pendentes'] : [action];
  for (const name of names)
    expect((within(modal).getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(true);
  // O mesmo botão na linha da lista.
  const listed = screen
    .getAllByRole('button', { name: 'Tentar novamente', hidden: true })
    .filter((button) => !modal.contains(button));
  expect(listed).toHaveLength(1);
  expect((listed[0] as HTMLButtonElement).disabled).toBe(true);
});

it('deixa importar da busca por CNJ sem monitorar, com a caixa marcada por padrão', async () => {
  monitor = {
    ...monitor,
    id: 'search',
    mode: 'CNJ',
    status: 'FOUND',
    monitoringStatus: undefined,
    errorMessage: null,
    canManage: true,
    importableCount: 1,
    result: (monitor.result as object[]).map((row) => ({ ...row, importedMatterId: null })),
  };
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ id: 'matter', created: true, movements: 1, monitoring: false } as never);
  const modal = await setup('/app/lawsuit-search/results?tab=individual&search=search');
  expect(within(modal).queryByText(/quando houver vaga/)).toBeNull();
  expect(within(modal).getByText(/Sem vaga no plano, o processo entra sem monitoramento/)).toBeTruthy();
  const option = within(modal).getByRole('checkbox', { name: /Monitorar os processos importados/ });
  expect(option.getAttribute('aria-checked')).toBe('true');
  fireEvent.click(option);
  fireEvent.click(within(modal).getByRole('button', { name: /^Importar processo/ }));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith('/lawsuit-monitors/search/import', {
      resultIndex: 0,
      monitor: false,
      skipMonitoring: true,
    }),
  );
});

it('diz que o recurso não apareceu nas consultas, com o vínculo em dia', async () => {
  monitor = {
    ...monitor,
    status: 'LINKED',
    monitoringStatus: 'LINKED',
    errorMessage: null,
    lastSyncAt: '2026-11-04T12:00:00Z',
    instancesNotFound: 1,
  };
  const modal = await setup();
  expect(within(modal).getByText('Monitorando')).toBeTruthy();
  expect(
    within(modal).getByText(
      /^1 recurso ou desdobramento cadastrado não apareceu nas consultas públicas\. O restante segue monitorado/,
    ),
  ).toBeTruthy();
  expect(within(modal).queryByText(/Aguardando a próxima coleta/)).toBeNull();
});

it('mostra na busca OAB concluída a falha da última releitura semanal, mantendo os resultados', async () => {
  monitor = {
    ...monitor,
    id: 'oab',
    mode: 'OAB_BATCH',
    status: 'FOUND',
    monitoringStatus: undefined,
    oabNumber: '12345',
    oabUf: 'PR',
    autoImport: false,
    importableCount: 1,
    errorCode: 'OAB_RERUN_FAILED',
    errorMessage:
      'A última releitura semanal da OAB não foi concluída. A próxima releitura procura de novo o mesmo período, sem perder processos.',
    result: (monitor.result as object[]).map((row) => ({ ...row, importedMatterId: null })),
  };
  const modal = await setup('/app/lawsuit-search/results?tab=batch&search=oab');
  expect(within(modal).getByText(/A última releitura semanal da OAB não foi concluída/)).toBeTruthy();
  expect(
    within(modal).getByRole('button', { name: 'Importar processo 0007082-27.2025.8.16.0021' }),
  ).toBeTruthy();
});

it('avisa na busca OAB concluída que a lista pode estar incompleta', async () => {
  const errorMessage = 'Uma das fontes não terminou a consulta, e a lista pode estar incompleta.';
  monitor = {
    ...monitor,
    id: 'oab',
    mode: 'OAB_BATCH',
    status: 'FOUND',
    monitoringStatus: undefined,
    errorCode: 'SEARCH_PARTIAL',
    errorMessage,
    importableCount: 1,
    result: (monitor.result as object[]).map((row) => ({ ...row, importedMatterId: null })),
  };
  const modal = await setup('/app/lawsuit-search/results?tab=batch&search=oab');
  expect(within(modal).getByText(errorMessage)).toBeTruthy();
  expect(within(modal).getByRole('button', { name: /^Importar processo/ })).toBeTruthy();
});

it('lista todos os números que ficaram fora da busca OAB quando o aviso só cita os primeiros', async () => {
  const numbers = Array.from({ length: 7 }, (_, i) => `000000${i + 1}-00.2024.8.26.0001`);
  const errorMessage = `7 processos ficaram fora da lista: ${numbers.slice(0, 5).join(', ')} e mais 2. Para incluí-los, busque pelo número.`;
  monitor = {
    ...monitor,
    id: 'oab',
    mode: 'OAB_BATCH',
    status: 'FOUND',
    monitoringStatus: undefined,
    errorCode: 'SEARCH_WITHOUT_PARTIES',
    errorMessage,
    withoutParties: numbers,
  };
  let modal = await setup('/app/lawsuit-search/results?tab=batch&search=oab');
  expect(within(modal).getByText(`Lista completa: ${numbers.join(', ')}.`)).toBeTruthy();
  cleanup();

  // O aviso já diz todos: a lista não se repete.
  monitor = {
    ...monitor,
    errorMessage: `1 processo ficou fora da lista: ${numbers[0]}.`,
    withoutParties: numbers.slice(0, 1),
  };
  modal = await setup('/app/lawsuit-search/results?tab=batch&search=oab');
  expect(within(modal).getByText(/1 processo ficou fora da lista/)).toBeTruthy();
  expect(within(modal).queryByText(/Lista completa/)).toBeNull();
});

it('não mostra aviso de releitura em busca concluída sem falha', async () => {
  monitor = {
    ...monitor,
    id: 'oab',
    mode: 'OAB_BATCH',
    status: 'FOUND',
    monitoringStatus: undefined,
    oabNumber: '12345',
    oabUf: 'PR',
    autoImport: false,
    importableCount: 1,
    errorCode: null,
    errorMessage: null,
    result: (monitor.result as object[]).map((row) => ({ ...row, importedMatterId: null })),
  };
  const modal = await setup('/app/lawsuit-search/results?tab=batch&search=oab');
  await within(modal).findByRole('button', { name: 'Importar processo 0007082-27.2025.8.16.0021' });
  expect(within(modal).queryByText(/releitura semanal/)).toBeNull();
});

it('avisa a conclusão da busca OAB com importação automática quando a importação termina', async () => {
  const base = {
    ...monitor,
    id: 'oab',
    mode: 'OAB_BATCH',
    monitoringStatus: undefined,
    oabNumber: '12345',
    oabUf: 'PR',
    autoImport: true,
    importedCount: 2,
    resultCount: 2,
    importableCount: 0,
    errorMessage: null,
  };
  const states = [
    { ...base, status: 'RUNNING', autoImportPending: true },
    { ...base, status: 'FOUND', autoImportPending: true },
    { ...base, status: 'FOUND', autoImportPending: false },
  ];
  let call = 0;
  vi.mocked(api.get).mockImplementation(async (url) =>
    url === '/lawsuit-monitors'
      ? ({ items: [states[Math.min(call++, 2)]], total: 1, nextCursor: null } as never)
      : (states[2] as never),
  );
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(qc);
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/app/lawsuit-search/results?tab=batch']}>
        <FeedbackProvider>
          <ResultsPage />
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  expect(
    await screen.findByText(/concluída: 2 processos encontrados/, undefined, { timeout: 9000 }),
  ).toBeTruthy();
}, 12000);
