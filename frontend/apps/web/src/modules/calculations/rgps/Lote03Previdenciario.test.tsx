import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { Suspense } from 'react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { NavigationCoordinator } from '@/app/NavigationCoordinator';
import { api, ApiError } from '@/lib/api';
import { createAppQueryClient } from '@/lib/queryClient';
import { routes } from '../routes';
import { parseSalaries } from './BenefitsPage';

const perms = { readOnly: false };
vi.mock('@/lib/auth', async (original) => ({
  ...(await original<typeof import('@/lib/auth')>()),
  usePerms: () => ({ can: () => true, feature: () => true, planFeature: () => true, ...perms }),
  useMe: () => ({
    user: { id: 'u1', name: 'Pessoa', google: null, platformRole: 'NONE' },
    tenant: { id: 't1', name: 'Escritório' },
    membership: { profile: 'COORDINATOR' },
    features: { rgpsCalculations: true },
  }),
}));

type Row = Record<string, any>;
const benefitsInput = (more: Row = {}) => ({
  dataApuracao: '2026-01-01',
  dadosSegurado: { nascimento: '1960-01-01', sexo: 'M', tipo: 'COMUM' },
  opcoesContagem: { especie: 42 },
  periodosContribuicao: [],
  periodosPcd: [],
  ...more,
});
/** Servidor simulado: guarda os cálculos, troca a versão a cada gravação e recusa a versão antiga, como a API. */
const server = {
  rows: {} as Record<string, Row>,
  integration: (): unknown => ({ active: true, tables: true, message: null }),
  other: (_path: string): unknown => ({ items: [] }),
  run: (_id: string): unknown => ({}),
  version: 0,
  versionsSent: [] as unknown[],
  /** Quanto o relógio do aparelho está adiantado em relação ao do servidor. */
  deviceAhead: 0,
};
const serverNow = () => Date.now() - server.deviceAhead;
/** Como na API: parado na fila é o servidor que diz, com o prazo de 20 minutos e o relógio dele. */
const read = (r: Row) =>
  r && {
    ...structuredClone(r),
    stalled:
      ['QUEUED', 'RUNNING'].includes(r.status) && serverNow() - Date.parse(r.queuedAt ?? 0) >= 20 * 60_000,
  };
const row = (more: Row = {}): Row => ({
  id: 'c1',
  kind: 'BENEFICIOS',
  kindLabel: 'RGPS Benefícios',
  status: 'DRAFT',
  input: benefitsInput(),
  options: {},
  description: 'Cálculo salvo',
  result: null,
  messages: [],
  error: null,
  permalinks: {},
  pdfs: [],
  summary: null,
  matter: null,
  contact: null,
  canManage: true,
  createdAt: '2026-12-01T12:00:00.000Z',
  updatedAt: 'v0',
  queuedAt: null,
  computedAt: null,
  ...more,
});
const refused = (...messages: string[]) =>
  new ApiError(422, 'VALIDATION_ERROR', 'Confira os dados do cálculo.', {
    fieldErrors: messages.map((message, i) => ({ path: `input.${i}`, message })),
  });

beforeEach(() => {
  perms.readOnly = false;
  Object.assign(server, {
    rows: {},
    integration: () => ({ active: true, tables: true, message: null }),
    other: () => ({ items: [] }),
    run: () => ({}),
    version: 0,
    versionsSent: [],
    deviceAhead: 0,
  });
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
  vi.spyOn(api, 'get').mockImplementation(async (path) => {
    if (path === '/rgps/status') return server.integration() as never;
    const id = /^\/rgps-calculations\/(\w+)$/.exec(path)?.[1];
    return (id ? read(server.rows[id]) : server.other(path)) as never;
  });
  vi.spyOn(api, 'put').mockImplementation(async (path, body) => {
    const current = server.rows[path.split('/')[2]];
    const { expectedUpdatedAt, ...data } = body as Row;
    server.versionsSent.push(expectedUpdatedAt);
    if (expectedUpdatedAt !== current.updatedAt)
      throw new ApiError(
        409,
        'CALCULATION_CHANGED',
        'O cálculo foi alterado em outra sessão. Reabra antes de salvar.',
      );
    Object.assign(current, data, { status: 'DRAFT', updatedAt: `v${++server.version}` });
    return { id: current.id } as never;
  });
  vi.spyOn(api, 'post').mockImplementation(async (path, body) => {
    const [, , id, step] = path.split('/');
    if (step === 'run') return server.run(id) as never;
    const novo = `n${Object.keys(server.rows).length + 1}`;
    server.rows[novo] = row({ ...(step === 'duplicate' ? server.rows[id] : (body as Row)), id: novo });
    return { id: novo } as never;
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

let client: ReturnType<typeof createAppQueryClient>;
function show(path: string) {
  client = createAppQueryClient();
  const router = createMemoryRouter(
    [
      {
        path: '/app',
        element: (
          <Suspense fallback="Carregando">
            <NavigationCoordinator />
          </Suspense>
        ),
        children: [...routes, { path: 'outra', element: <p>Outra tela</p> }],
      },
    ],
    { initialEntries: [path] },
  );
  render(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <RouterProvider router={router} />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  return router;
}
const button = async (name: string | RegExp) => {
  const element = await screen.findByRole('button', { name });
  await waitFor(() => expect((element as HTMLButtonElement).disabled).toBe(false));
  return element;
};
const press = async (name: string | RegExp) => fireEvent.click(await button(name));
const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
/** Digita tecla a tecla, como a pessoa: cada letra entra no texto que o campo mostra naquele momento. */
const keys = (label: string | RegExp, text: string) => {
  const field = screen.getByLabelText(label) as HTMLInputElement;
  fireEvent.change(field, { target: { value: '' } });
  for (const key of text) fireEvent.change(field, { target: { value: field.value + key } });
  return field;
};
const settle = (ms = 0) => act(async () => void (await new Promise((resolve) => setTimeout(resolve, ms))));
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const BENEFITS = '/app/calculos/rgps/beneficios';
const ARREARS = '/app/calculos/rgps/atrasados';

describe('salvar e calcular recusado', () => {
  it('o cálculo salvo continua podendo ser salvo e calculado', async () => {
    server.rows.c1 = row();
    server.run = () => {
      throw refused('Informe ao menos um período de contribuição.');
    };
    show(`${BENEFITS}/c1`);
    for (let attempt = 1; attempt <= 3; attempt++) {
      await press('Salvar e calcular');
      await waitFor(() => expect(server.versionsSent).toHaveLength(attempt));
      expect(await screen.findByText('Informe ao menos um período de contribuição.')).toBeTruthy();
    }
    await button('Salvar e calcular');
    expect(server.versionsSent).toEqual(['v0', 'v1', 'v2']);
    expect(screen.queryByText(/outra sessão/)).toBeNull();
  });

  it('se a releitura depois de salvar falha, a gravação seguinte busca a versão atual', async () => {
    server.rows.c1 = row();
    show(`${BENEFITS}/c1`);
    await button('Salvar rascunho');
    const answer = vi.mocked(api.get).getMockImplementation()!;
    let down = true;
    vi.mocked(api.get).mockImplementation(async (path, ...rest) => {
      if (down && path === '/rgps-calculations/c1') throw new ApiError(403, 'X', 'Falhou.');
      return answer(path, ...rest);
    });
    await press('Salvar rascunho');
    await screen.findByText('Cálculo salvo.');
    down = false;
    await press(/Tentar|Salvar rascunho/);
    await press('Salvar rascunho');
    await waitFor(() => expect(server.versionsSent).toEqual(['v0', 'v1']));
    expect(screen.queryByText(/outra sessão/)).toBeNull();
  });

  it('o cálculo novo recusado abre o que já foi criado, com a lista do que falta', async () => {
    server.run = () => {
      throw refused('Escolha o sexo do segurado.');
    };
    const router = show(BENEFITS);
    for (let attempt = 1; attempt <= 3; attempt++) {
      await press('Salvar e calcular');
      expect(await screen.findByText('Escolha o sexo do segurado.')).toBeTruthy();
      await waitFor(() => expect(router.state.location.pathname).toBe(`${BENEFITS}/n1`));
      await button('Salvar e calcular');
    }
    expect(Object.keys(server.rows)).toEqual(['n1']);
  });
});

describe('resposta perdida do envio à fila', () => {
  it('a tela relê o cálculo e acompanha o que o servidor já aceitou', async () => {
    server.rows.c1 = row();
    server.run = (id) => {
      Object.assign(server.rows[id], {
        status: 'QUEUED',
        updatedAt: 'fila',
        queuedAt: new Date().toISOString(),
      });
      throw new TypeError('Failed to fetch');
    };
    show(`${BENEFITS}/c1`);
    await press('Salvar e calcular');
    expect(await screen.findByText(/o resultado fica salvo aqui/)).toBeTruthy();
  });
});

describe('aviso de edição em outra sessão', () => {
  const running = () => row({ status: 'RUNNING', queuedAt: new Date().toISOString() });
  const editDuringTheQueue = async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    server.rows.c1 = running();
    server.other = () => ({
      state: 'done',
      result: {
        periodosContribuicao: [
          { dataInicial: '2001-01-01', dataFinal: '2002-01-01', descricao: 'IMPORTADA' },
        ],
      },
    });
    let sent = (_: unknown) => undefined as void;
    vi.spyOn(api, 'upload').mockReturnValue(new Promise((resolve) => (sent = resolve)) as never);
    server.rows.c1.status = 'DRAFT';
    show(`${BENEFITS}/c1`);
    const picker = (await button('Importar CNIS')).parentElement!.querySelector('input')!;
    fireEvent.change(picker, { target: { files: [new File(['x'], 'cnis.pdf')] } });
    server.run = (id) => Object.assign(server.rows[id], { status: 'RUNNING', updatedAt: 'fila' });
    await press('Salvar e calcular');
    await screen.findByText(/o resultado fica salvo aqui/);
    await act(async () => sent({ id: 'r1' }));
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(await screen.findByDisplayValue('IMPORTADA')).toBeTruthy();
  };

  it('o resultado do próprio cálculo não é anunciado como mudança de outra pessoa', async () => {
    await editDuringTheQueue();
    Object.assign(server.rows.c1, { status: 'COMPUTED', updatedAt: 'pronto', result: {} });
    await act(() => vi.advanceTimersByTimeAsync(4000));
    expect(await screen.findByText('Demonstrativos')).toBeTruthy();
    expect(screen.queryByText(/mudou em outra sessão/)).toBeNull();
  });

  const readDuringTheSave = async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    server.rows.c1 = row();
    server.other = () => ({
      state: 'done',
      result: {
        periodosContribuicao: [
          { dataInicial: '2001-01-01', dataFinal: '2002-01-01', descricao: 'IMPORTADA' },
        ],
      },
    });
    vi.spyOn(api, 'upload').mockResolvedValue({ id: 'r1' } as never);
    const put = vi.mocked(api.put).getMockImplementation()!;
    vi.mocked(api.put).mockImplementation(async (...args) => {
      const saved = await put(...args);
      await new Promise((resolve) => setTimeout(resolve, 1500));
      return saved as never;
    });
    show(`${BENEFITS}/c1`);
    const picker = (await button('Importar CNIS')).parentElement!.querySelector('input')!;
    type('Descrição', 'Mudei');
    fireEvent.change(picker, { target: { files: [new File(['x'], 'cnis.pdf')] } });
    await act(() => vi.advanceTimersByTimeAsync(700));
    await press('Salvar rascunho');
    await act(() => vi.advanceTimersByTimeAsync(4000));
    expect(await screen.findByDisplayValue('IMPORTADA')).toBeTruthy();
    await button('Salvar rascunho');
  };

  it('a leitura que termina durante o próprio Salvar não acusa outra sessão e segue como não salva', async () => {
    await readDuringTheSave();
    expect(screen.queryByText(/mudou em outra sessão/)).toBeNull();
    await press('Duplicar');
    expect(await screen.findByText('Duplicar sem as alterações?')).toBeTruthy();
  });

  it('depois disso, a mudança de outra pessoa ainda é avisada', async () => {
    await readDuringTheSave();
    Object.assign(server.rows.c1, { updatedAt: 'outra', description: 'Mudado por outra pessoa' });
    await act(() => client.refetchQueries({ queryKey: ['rgps-calculation'] }));
    expect(await screen.findByText(/mudou em outra sessão/)).toBeTruthy();
  });

  it('a mudança feita por outra pessoa continua avisada', async () => {
    await editDuringTheQueue();
    Object.assign(server.rows.c1, {
      status: 'DRAFT',
      updatedAt: 'outra',
      description: 'Mudado por outra pessoa',
    });
    await act(() => vi.advanceTimersByTimeAsync(4000));
    expect(await screen.findByText(/mudou em outra sessão/)).toBeTruthy();
  });
});

describe('cálculo parado na fila', () => {
  const states = async () => {
    await screen.findByRole('button', { name: 'Excluir' });
    await settle(20);
    return ['Salvar e calcular', 'Salvar rascunho', 'Excluir'].map(
      (name) => (screen.getByRole('button', { name }) as HTMLButtonElement).disabled,
    );
  };

  it('depois de 20 minutos pode ser enviado de novo ou excluído', async () => {
    server.rows.c1 = row({ status: 'RUNNING', queuedAt: minutesAgo(21) });
    show(`${BENEFITS}/c1`);
    await waitFor(async () => expect(await states()).toEqual([false, false, false]));
    expect(screen.getByText(/parado na fila há mais de 20 minutos/)).toBeTruthy();
    expect(screen.queryByText(/o resultado fica salvo aqui/)).toBeNull();
  });

  it('só manda enviar de novo a quem pode enviar', async () => {
    server.rows.c1 = row({ status: 'QUEUED', queuedAt: minutesAgo(30) });
    show(`${BENEFITS}/c1`);
    expect(await screen.findByText(/Envie o cálculo de novo\./)).toBeTruthy();
    cleanup();
    server.rows.c1.canManage = false;
    show(`${BENEFITS}/c1`);
    expect(
      await screen.findByText(/Quem criou o cálculo ou um coordenador pode enviá-lo de novo\./),
    ).toBeTruthy();
    expect(screen.queryByText(/Envie o cálculo/)).toBeNull();
    cleanup();
    perms.readOnly = true;
    server.rows.c1.canManage = true;
    show(`${BENEFITS}/c1`);
    expect(await screen.findByText(/não pode ser enviado de novo no modo somente leitura/)).toBeTruthy();
    expect(screen.queryByText(/Envie o cálculo/)).toBeNull();
  });

  it('antes disso, segue esperando; a tela aberta se libera sozinha quando o prazo passa', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    server.rows.c1 = row({ status: 'QUEUED', queuedAt: minutesAgo(19) });
    show(`${BENEFITS}/c1`);
    expect(await screen.findByText(/o resultado fica salvo aqui/)).toBeTruthy();
    expect(await states()).toEqual([true, true, true]);
    await act(() => vi.advanceTimersByTimeAsync(61_000));
    expect(await screen.findByText(/parado na fila há mais de 20 minutos/)).toBeTruthy();
    expect(await states()).toEqual([false, false, false]);
  });
});

describe('relógio do aparelho adiantado', () => {
  it('o cálculo recém-enviado segue esperando, e o resultado aparece na hora', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    server.deviceAhead = 60 * 60_000;
    server.rows.c1 = row();
    server.run = (id) =>
      Object.assign(server.rows[id], {
        status: 'QUEUED',
        updatedAt: 'fila',
        queuedAt: new Date(serverNow()).toISOString(),
      });
    show(`${BENEFITS}/c1`);
    await press('Salvar e calcular');
    expect(await screen.findByText(/o resultado fica salvo aqui/)).toBeTruthy();
    expect(screen.queryByText(/parado na fila/)).toBeNull();
    Object.assign(server.rows.c1, { status: 'COMPUTED', updatedAt: 'pronto', result: {} });
    await act(() => vi.advanceTimersByTimeAsync(4000));
    expect(await screen.findByText('Demonstrativos')).toBeTruthy();
  });
});

describe('duplicar', () => {
  it('com alterações não salvas, pergunta antes de descartar', async () => {
    server.rows.c1 = row();
    const router = show(`${BENEFITS}/c1`);
    await button('Salvar rascunho');
    type('Descrição', 'Variação digitada');
    await press('Duplicar');
    expect(await screen.findByText('Duplicar sem as alterações?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    await settle(50);
    expect(Object.keys(server.rows)).toEqual(['c1']);
    expect(screen.getByDisplayValue('Variação digitada')).toBeTruthy();
    await press('Duplicar');
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Duplicar' }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`${BENEFITS}/n2`));
  });

  it('sem alterações, duplica direto', async () => {
    server.rows.c1 = row();
    const router = show(`${BENEFITS}/c1`);
    await press('Duplicar');
    await waitFor(() => expect(router.state.location.pathname).toBe(`${BENEFITS}/n2`));
  });
});

describe('modo somente leitura', () => {
  it('desativa Duplicar e Salvar em Documentos, e mantém Baixar', async () => {
    perms.readOnly = true;
    server.rows.c1 = row({
      status: 'COMPUTED',
      result: {},
      pdfs: [{ part: 'tempo', label: 'Demonstrativo de tempo', name: 't.pdf', pages: 2, size: 10 }],
    });
    show(`${BENEFITS}/c1`);
    await button('Baixar');
    for (const name of ['Duplicar', 'Salvar em Documentos'])
      expect((screen.getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('cálculo novo a partir do processo ou da pessoa', () => {
  it('avisa quando o vínculo não pôde ser trazido', async () => {
    server.other = (path) => {
      throw new ApiError(
        404,
        'NOT_FOUND',
        path.startsWith('/matters') ? 'Processo não encontrado.' : 'Pessoa não encontrada.',
      );
    };
    show(`${BENEFITS}?matterId=m1&contactId=p1`);
    expect(await screen.findByText(/O processo não foi vinculado: Processo não encontrado\./)).toBeTruthy();
    expect(await screen.findByText(/A pessoa não foi vinculada: Pessoa não encontrada\./)).toBeTruthy();
  });

  it('o processo que chega depois não apaga o aviso de alterações não salvas', async () => {
    let arrive = (_: unknown) => undefined as void;
    server.other = () => new Promise((resolve) => (arrive = resolve));
    const router = show(`${BENEFITS}?matterId=m1`);
    fireEvent.change(await screen.findByLabelText('Descrição'), { target: { value: 'Digitado antes' } });
    await act(async () => arrive({ id: 'm1', title: 'Ação previdenciária' }));
    expect(await screen.findByDisplayValue('Ação previdenciária')).toBeTruthy();
    await act(() => router.navigate('/app/outra'));
    expect(await screen.findByText('Descartar alterações?')).toBeTruthy();
    expect(router.state.location.pathname).toBe(BENEFITS);
  });

  it('só com o vínculo trazido, a tela não acusa alteração', async () => {
    server.other = () => ({ id: 'm1', title: 'Ação previdenciária' });
    const router = show(`${BENEFITS}?matterId=m1`);
    expect(await screen.findByDisplayValue('Ação previdenciária')).toBeTruthy();
    await act(() => router.navigate('/app/outra'));
    expect(await screen.findByText('Outra tela')).toBeTruthy();
  });
});

describe('situação da integração', () => {
  it('quando não pode ser consultada, diz por que o cálculo está bloqueado e permite tentar de novo', async () => {
    let down = true;
    server.integration = () => {
      if (down) throw new ApiError(403, 'X', 'Falhou.');
      return { active: true, tables: true, message: null };
    };
    show(BENEFITS);
    expect(
      await screen.findByText(/Não foi possível consultar a integração com a Fábrica de Cálculos/),
    ).toBeTruthy();
    down = false;
    fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
    await button('Salvar e calcular');
    expect(screen.queryByText(/Não foi possível consultar/)).toBeNull();
  });
});

describe('listas do que falta e dos avisos', () => {
  it('mostra todos os itens devolvidos, sem cortar', async () => {
    server.rows.c1 = row();
    server.run = () => {
      throw refused(...Array.from({ length: 15 }, (_, i) => `Período ${i + 1}: informe a descrição.`));
    };
    show(`${BENEFITS}/c1`);
    await press('Salvar e calcular');
    expect(await screen.findByText('Período 15: informe a descrição.')).toBeTruthy();
    expect(screen.queryByText(/Pode haver outros/)).toBeNull();
  });

  it('no limite de 40 do servidor, diz que pode haver mais', async () => {
    server.rows.c1 = row();
    server.run = () => {
      throw refused(...Array.from({ length: 40 }, (_, i) => `Item ${i + 1}.`));
    };
    show(`${BENEFITS}/c1`);
    await press('Salvar e calcular');
    expect(await screen.findByText(/Pode haver outros/)).toBeTruthy();
  });

  it('os avisos do resultado além dos 20 primeiros ficam ao alcance', async () => {
    server.rows.c1 = row({
      status: 'COMPUTED',
      result: {},
      messages: Array.from({ length: 23 }, (_, i) => `Aviso ${i + 1}.`),
    });
    show(`${BENEFITS}/c1`);
    fireEvent.click(await screen.findByText('Mais 3 avisos'));
    expect(await screen.findByText('Aviso 23.')).toBeTruthy();
  });
});

/** Escolhe o arquivo no botão de leitura; a Fábrica simulada responde o que estiver em `server.other`. */
const pick = async (name: string) => {
  const picker = (await button(name)).parentElement!.querySelector('input')!;
  fireEvent.change(picker, { target: { files: [new File(['x'], 'arquivo.pdf')] } });
};
const readings = () => vi.mocked(api.get).mock.calls.filter(([path]) => path.startsWith('/rgps/readings/'));
const cnis = {
  periodosContribuicao: [{ dataInicial: '2001-01-01', dataFinal: '2002-01-01', descricao: 'LIDA' }],
};

describe('leitura de arquivo', () => {
  const read = async (path: string, name: string, result: unknown) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.spyOn(api, 'upload').mockResolvedValue({ id: 'r1' } as never);
    server.other = () => ({ state: 'done', result });
    const router = show(path);
    await pick(name);
    await act(() => vi.advanceTimersByTimeAsync(2000));
    return router;
  };

  it('arquivo recusado no envio mostra o motivo', async () => {
    vi.spyOn(api, 'upload').mockRejectedValue(
      new ApiError(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
        fieldErrors: [
          { path: 'file', message: 'O arquivo passa de 20 MB, o limite da Fábrica de Cálculos.' },
        ],
      }),
    );
    show(BENEFITS);
    await pick('Importar CNIS');
    expect(await screen.findByText(/O arquivo passa de 20 MB/)).toBeTruthy();
  });

  it.each([
    [BENEFITS, 'Abrir arquivo .calc', { outraCalculadora: 1 }],
    [BENEFITS, 'Abrir arquivo .calc', null],
    [BENEFITS, 'Importar CNIS', null],
    [ARREARS, 'Abrir arquivo .calc', { outraCalculadora: 1 }],
  ])('sem dados do cálculo, avisa em vez de anunciar sucesso (%s, %s, %o)', async (path, name, result) => {
    await read(path, name, result);
    expect(await screen.findByText(/não traz dados para este cálculo/)).toBeTruthy();
    expect(screen.queryByText('Arquivo lido e dados importados.')).toBeNull();
  });

  it.each([
    [BENEFITS, 'Importar CNIS', cnis, 'Substituir os períodos?', 'Substituir'],
    [BENEFITS, 'Abrir arquivo .calc', cnis, 'Abrir o arquivo da Fábrica?', 'Abrir'],
    [
      ARREARS,
      'Abrir arquivo .calc',
      { dadosProcesso: { numero: '1', protocolo: '' } },
      'Abrir o arquivo da Fábrica?',
      'Abrir',
    ],
  ])(
    'só anuncia a importação depois de confirmada (%s, %s)',
    async (path, name, result, question, confirm) => {
      server.rows.c1 = row({
        kind: path === BENEFITS ? 'BENEFICIOS' : 'ATRASADOS',
        input:
          path === BENEFITS
            ? benefitsInput({
                periodosContribuicao: [{ dataInicial: '', dataFinal: '', descricao: 'ATUAL' }],
              })
            : {},
      });
      await read(`${path}/c1`, name, result);
      expect(await screen.findByText(question)).toBeTruthy();
      expect(screen.queryByText('Arquivo lido e dados importados.')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
      await act(() => vi.advanceTimersByTimeAsync(500));
      expect(screen.queryByText('Arquivo lido e dados importados.')).toBeNull();
      await pick(name);
      await act(() => vi.advanceTimersByTimeAsync(2000));
      fireEvent.click(await screen.findByRole('button', { name: confirm }));
      expect(await screen.findByText('Arquivo lido e dados importados.')).toBeTruthy();
    },
  );
});

describe('acompanhamento da leitura', () => {
  it('interrompida ao sair da tela, avisa e não anuncia importação', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let sent = (_: unknown) => undefined as void;
    vi.spyOn(api, 'upload').mockReturnValue(new Promise((resolve) => (sent = resolve)) as never);
    server.other = () => ({ state: 'done', result: cnis });
    const router = show(BENEFITS);
    await pick('Importar CNIS');
    await press('Salvar rascunho');
    await waitFor(() => expect(router.state.location.pathname).toBe(`${BENEFITS}/n1`));
    expect(await screen.findByText(/A leitura de arquivo\.pdf foi interrompida/)).toBeTruthy();
    await act(async () => sent({ id: 'r1' }));
    await act(() => vi.advanceTimersByTimeAsync(4000));
    expect(readings()).toHaveLength(0);
    expect(screen.queryByText('Arquivo lido e dados importados.')).toBeNull();
  });

  it('uma falha passageira de conexão não encerra a leitura', async () => {
    let calls = 0;
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.spyOn(api, 'upload').mockResolvedValue({ id: 'r1' } as never);
    server.other = () => {
      calls++;
      if (calls === 1) throw new TypeError('Failed to fetch');
      if (calls === 2) throw new ApiError(502, 'HTTP_ERROR', 'Falhou.');
      return { state: 'done', result: cnis };
    };
    show(BENEFITS);
    await pick('Importar CNIS');
    await act(() => vi.advanceTimersByTimeAsync(6000));
    expect(await screen.findByDisplayValue('LIDA')).toBeTruthy();
  });

  it('sem conexão por várias consultas seguidas ou com a leitura recusada, para e explica', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.spyOn(api, 'upload').mockResolvedValue({ id: 'r1' } as never);
    server.other = () => {
      throw new TypeError('Failed to fetch');
    };
    show(BENEFITS);
    await pick('Importar CNIS');
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(await screen.findByText(/Sem conexão com o servidor/)).toBeTruthy();
    const before = readings().length;
    server.other = () => {
      throw new ApiError(404, 'NOT_FOUND', 'Leitura não encontrada. Envie o arquivo de novo.');
    };
    await pick('Importar CNIS');
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(await screen.findByText('Leitura não encontrada. Envie o arquivo de novo.')).toBeTruthy();
    expect(readings()).toHaveLength(before + 1);
  });
});

/** Salva o rascunho e devolve a entrada como foi enviada ao servidor. */
const savedInput = async () => {
  await press('Salvar rascunho');
  await waitFor(() => expect(Object.keys(server.rows)).toHaveLength(1));
  return Object.values(server.rows)[0].input;
};

describe('atrasados: atualizar até', () => {
  it.each(['032024', '03/2024', '3/2024'])('digitar %s vale março de 2024', async (text) => {
    show(ARREARS);
    await button('Salvar rascunho');
    expect(keys(/Atualizar até/, text).value).toBe('03/2024');
    expect((await savedInput()).opcoesCalculo.dataAtualizacao).toBe('2024-03');
  });

  it.each([
    ['', ''],
    ['0320', '03/20'],
    ['132024', '13/2024'],
  ])('digitar "%s" acusa o campo e não segue com o mês anterior', async (text, sent) => {
    show(ARREARS);
    await button('Salvar rascunho');
    const field = keys(/Atualizar até/, text);
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText('Informe o mês no formato mm/aaaa.')).toBeTruthy();
    expect((await savedInput()).opcoesCalculo.dataAtualizacao).toBe(sent);
  });

  /** Teclas com o cursor onde ele está no campo ("<" apaga para trás), como o navegador faz. */
  const typeAtCursor = (field: HTMLInputElement, text: string) => {
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    for (const key of text) {
      const at = field.selectionStart!;
      const from = key === '<' ? Math.max(0, at - 1) : at;
      const typed = key === '<' ? '' : key;
      act(() => {
        setValue.call(field, field.value.slice(0, from) + typed + field.value.slice(at));
        field.setSelectionRange(from + typed.length, from + typed.length);
        field.dispatchEvent(new Event('input', { bubbles: true }));
      });
    }
  };
  const filledWith = async (text: string) => {
    show(ARREARS);
    await button('Salvar rascunho');
    return keys(/Atualizar até/, text);
  };

  it.each([
    ['só o mês', 2, '<<03', '03/2026'],
    ['só o primeiro algarismo do mês', 1, '<0', '02/2026'],
    ['só o ano', 7, '<<25', '12/2025'],
    ['o ano pelo meio', 6, '<3', '12/2036'],
  ])('corrigir %s de um valor preenchido muda só o que foi digitado', async (_, cursor, text, shown) => {
    const field = await filledWith('12/2026');
    field.setSelectionRange(cursor, cursor);
    typeAtCursor(field, text);
    expect(field.value).toBe(shown);
    expect((await savedInput()).opcoesCalculo.dataAtualizacao).toBe(shown.split('/').reverse().join('-'));
  });

  it('algarismo a mais no meio ou ano fora da faixa é acusado, nunca vira outro mês', async () => {
    const field = await filledWith('12/2026');
    field.setSelectionRange(0, 0);
    typeAtCursor(field, '0');
    fireEvent.blur(field);
    expect([field.value, field.getAttribute('aria-invalid')]).toEqual(['012/2026', 'true']);
    fireEvent.change(field, { target: { value: '' } });
    fireEvent.change(field, { target: { value: '05/03/2024' } });
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect((await savedInput()).opcoesCalculo.dataAtualizacao).not.toMatch(/^\d{4}-\d{2}$/);
  });

  it.each(['2024-03', '032024', '03-2024', '3/2024'])(
    'colar %s sobre o mês atual vale março de 2024',
    async (text) => {
      const field = await filledWith('12/2026');
      fireEvent.change(field, { target: { value: text } });
      fireEvent.blur(field);
      expect(field.value).toBe('03/2024');
      expect((await savedInput()).opcoesCalculo.dataAtualizacao).toBe('2024-03');
    },
  );
});

describe('atrasados: índices e critérios', () => {
  it('o IRT aceita vírgula na digitação e ignora letras', async () => {
    show(ARREARS);
    await button('Salvar rascunho');
    expect(keys('IRT do benefício 1', '1,05a43').value).toBe('1,0543');
    expect((await savedInput()).beneficiosDevidos[0].dadosRmi.irt).toBe(1.0543);
  });

  it('o limite em salários mínimos aceita fração', async () => {
    show(ARREARS);
    await button('Salvar rascunho');
    type('Honorários sobre', 'VALOR_DA_CONDENACAO');
    expect(keys('Limite em salários mínimos', '20,5').value).toBe('20,5');
    expect((await savedInput()).honorarios.limiteEmSalariosMinimos).toBe(20.5);
  });

  it('com o principal sem juros, os acessórios podem ter critérios próprios', async () => {
    show(ARREARS);
    await button('Salvar rascunho');
    type('Juros de mora', 'SEM_JUROS');
    const box = () => screen.getByRole('checkbox', { name: /Acessórios com os mesmos critérios/ });
    fireEvent.click(box());
    expect(box().getAttribute('aria-checked')).toBe('false');
    const interest = () => screen.getAllByLabelText('Juros de mora') as HTMLSelectElement[];
    // Iguais por um instante, os acessórios não voltam a seguir o principal sozinhos.
    fireEvent.change(interest()[0], { target: { value: 'FIXO_UM' } });
    expect(interest().map((field) => field.value)).toEqual(['FIXO_UM', 'SEM_JUROS']);
    fireEvent.click(box());
    expect(interest()).toHaveLength(1);
  });
});

describe('atrasados: critérios separados dos acessórios', () => {
  const box = () => screen.findByRole('checkbox', { name: /Acessórios com os mesmos critérios/ });
  const interest = () =>
    (screen.getAllByLabelText('Juros de mora') as HTMLSelectElement[]).map((field) => field.value);

  it('continuam separados depois de salvar e reabrir, mesmo iguais aos do principal', async () => {
    const router = show(ARREARS);
    await button('Salvar rascunho');
    type('Juros de mora', 'SEM_JUROS');
    fireEvent.click(await box());
    await press('Salvar rascunho');
    await waitFor(() => expect(router.state.location.pathname).toBe(`${ARREARS}/n1`));
    await button('Salvar rascunho');
    expect((await box()).getAttribute('aria-checked')).toBe('false');
    cleanup();
    show(`${ARREARS}/n1`);
    await button('Salvar rascunho');
    fireEvent.change(screen.getAllByLabelText('Juros de mora')[0], { target: { value: 'FIXO_UM' } });
    expect(interest()).toEqual(['FIXO_UM', 'SEM_JUROS']);
  });

  it('marcar de novo desfaz a escolha, sem acusar alteração', async () => {
    const router = show(ARREARS);
    fireEvent.click(await box());
    fireEvent.click(await box());
    expect(interest()).toHaveLength(1);
    await act(() => router.navigate('/app/outra'));
    expect(await screen.findByText('Outra tela')).toBeTruthy();
  });
});

describe('salários do período', () => {
  it('três casas depois do ponto são milhar, com ou sem centavos', () => {
    expect(parseSalaries('01/2020 2.500\n02/2020 R$ 12.500\n03/2020 1.250.000\n04/2020 2600.5')).toEqual({
      salaries: [
        { competencia: '2020-01', valor: 2500, origem: 'USUARIO' },
        { competencia: '2020-02', valor: 12500, origem: 'USUARIO' },
        { competencia: '2020-03', valor: 1250000, origem: 'USUARIO' },
        { competencia: '2020-04', valor: 2600.5, origem: 'USUARIO' },
      ],
      errors: [],
    });
    expect(parseSalaries('01/2020 1.2.3').errors).toHaveLength(1);
  });

  const jan = {
    competencia: '2020-01',
    valor: 1045.67,
    origem: 'CNIS',
    dataRecolhimento: '2020-05-10',
    indicadores: ['PREC'],
  };
  const feb = { competencia: '2020-02', valor: 1045, origem: 'CNIS', excluido: true, valorLc123: 80 };
  const applySalaries = async (edit?: (text: string) => string, first = jan) => {
    server.rows.c1 = row({
      input: benefitsInput({
        periodosContribuicao: [
          { dataInicial: '2020-01-01', dataFinal: '2020-02-28', descricao: 'A', salarios: [first, feb, feb] },
        ],
      }),
    });
    show(`${BENEFITS}/c1`);
    await press('3 salários');
    const field = (await screen.findByLabelText('Uma competência por linha')) as HTMLTextAreaElement;
    if (edit) fireEvent.change(field, { target: { value: edit(field.value) } });
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar salários' }));
    await waitFor(() => expect(screen.queryByLabelText('Uma competência por linha')).toBeNull());
    return (await savedInput()).periodosContribuicao[0].salarios;
  };

  it('aplicar sem mudar nada mantém os dados lidos do CNIS', async () => {
    expect(await applySalaries()).toEqual([jan, feb, feb]);
  });

  it('valor com mais de duas casas não impede de aplicar nem é arredondado', async () => {
    const precise = { ...jan, valor: 1045.678 };
    expect((await applySalaries(undefined, precise))[0]).toEqual(precise);
  });

  it('corrigir um salário mantém os outros como estavam e os dados do recolhimento', async () => {
    expect(
      await applySalaries((text) => `${text.replace('1.045,67', '2.000,00')}\n03/2020 1.100,00`),
    ).toEqual([
      { ...jan, valor: 2000, origem: 'USUARIO' },
      feb,
      feb,
      { competencia: '2020-03', valor: 1100, origem: 'USUARIO' },
    ]);
  });
});

describe('opções que deixam de valer', () => {
  it('trocar a espécie desliga o que só valia na anterior', async () => {
    show(BENEFITS);
    await button('Salvar rascunho');
    type(/^Espécie/, '46');
    fireEvent.click(screen.getByRole('checkbox', { name: /Dispensar a idade/ }));
    type(/^Espécie/, '21');
    type('Número de dependentes', '3');
    type(/^Espécie/, '94');
    type('Percentual do auxílio-acidente', '0.4');
    type(/^Espécie/, '93');
    fireEvent.change(screen.getByLabelText('Data do acidente'), { target: { value: '01/02/2020' } });
    type(/^Espécie/, '31');
    fireEvent.click(screen.getByRole('checkbox', { name: /Isenção de carência/ }));
    type(/^Espécie/, '42');
    const input = await savedInput();
    expect(Object.entries(input.opcoesContagem).filter(([, value]) => value != null)).toEqual([
      ['especie', 42],
    ]);
    expect(input.dataAcidente ?? null).toBeNull();
  });

  it('trocar o tipo de segurado desliga as opções do tipo, e os períodos de deficiência seguem à vista', async () => {
    show(BENEFITS);
    await button('Salvar rascunho');
    type(/^Espécie/, '41');
    type('Tipo de segurado', 'RURICOLA');
    fireEvent.click(screen.getByRole('checkbox', { name: /Contagem multiplicada/ }));
    type('Tipo de segurado', 'PCD');
    type('Requisito da aposentadoria por idade PcD', 'INICIO_DEFICIENCIA');
    fireEvent.click(screen.getByText('Incluir período de deficiência'));
    type('Tipo de segurado', 'COMUM');
    expect(screen.getByLabelText('Grau da deficiência 1')).toBeTruthy();
    const input = await savedInput();
    expect(Object.entries(input.opcoesContagem).filter(([, value]) => value != null)).toEqual([
      ['especie', 41],
    ]);
  });

  it('desmarcar uma exclusão limpa a competência e os efeitos dela', async () => {
    show(BENEFITS);
    await button('Salvar rascunho');
    fireEvent.click(screen.getByText(/Análise de recolhimentos/));
    const box = screen.getByRole('checkbox', { name: 'Excluir recolhimentos em atraso' });
    fireEvent.click(box);
    type(/A partir da competência/, '2020-01');
    fireEvent.click(box);
    const { opcoesContagem } = await savedInput();
    expect(opcoesContagem.inicioAnaliseRecolhimentosEmAtraso ?? null).toBeNull();
  });

  it('honorários, multa e contratuais não guardam valores do critério abandonado', async () => {
    show(ARREARS);
    await button('Salvar rascunho');
    type('Honorários sobre', 'VALOR_DA_CONDENACAO');
    keys('Percentual', '1000');
    keys('Limite em salários mínimos', '20');
    fireEvent.click(screen.getByRole('checkbox', { name: /Faixas do art\. 85/ }));
    type('Honorários sobre', 'VALOR_DA_CAUSA');
    expect((screen.getByLabelText('Percentual') as HTMLInputElement).value).toBe('10,00');
    type('Honorários sobre', 'NAO_APURAR');
    type('Multa sobre', 'VALOR_ARBITRADO');
    keys('Valor arbitrado', '10000');
    type('Multa sobre', 'NAO_APURAR');
    const contract = screen.getByRole('checkbox', { name: /Destacar os honorários contratuais/ });
    fireEvent.click(contract);
    keys('Honorários contratuais', '3000');
    fireEvent.click(contract);
    const input = await savedInput();
    const filled = (value: Row) => Object.fromEntries(Object.entries(value).filter(([, v]) => v != null));
    expect(filled(input.honorarios)).toEqual({
      baseIncidencia: 'NAO_APURAR',
      descontarBeneficio: true,
      aplicarFaixasArt85Cpc: false,
    });
    expect(filled(input.multa)).toEqual({ baseIncidencia: 'NAO_APURAR' });
    expect(filled(input.honorariosContratuais)).toEqual({ destacar: false });
  });

  it('no benefício, trocar a base de reajuste ou a DIB limpa o que só valia antes', async () => {
    show(ARREARS);
    await button('Salvar rascunho');
    type('Base de reajuste do benefício 1', 'SB_ORIGINARIO');
    keys('Salário de benefício 1', '100000');
    type('Base de reajuste do benefício 1', 'BENEFICIO_INDEPENDENTE');
    type('DIB do benefício 1', '01/02/1990');
    fireEvent.click(screen.getByText('Reajuste, abono e acumulação'));
    fireEvent.click(await screen.findByRole('checkbox', { name: /OS 121/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /147,06%/ }));
    type('DIB do benefício 1', '01/02/2020');
    const [benefit] = (await savedInput()).beneficiosDevidos;
    expect(benefit.dadosRmi.sb ?? null).toBeNull();
    expect(benefit.dadosReajuste.aplicarOs121 ?? null).toBeNull();
    expect(benefit.dadosReajuste.aplicarReajuste147EmSet91 ?? null).toBeNull();
  });
});

describe('trocar o objetivo para valor da causa', () => {
  const NONE = { baseIncidencia: 'NAO_APURAR' };

  it('honorários, multa e outros débitos, que saem da tela, não vão ao cálculo; voltar ao objetivo os devolve', async () => {
    show(ARREARS);
    await button('Salvar rascunho');
    type('Honorários sobre', 'VALOR_DA_CONDENACAO');
    keys('Percentual', '1000');
    type('Multa sobre', 'VALOR_ARBITRADO');
    keys('Valor arbitrado', '50000');
    fireEvent.click(screen.getByRole('checkbox', { name: /Destacar os honorários contratuais/ }));
    fireEvent.click(screen.getByText('Incluir débito'));
    fireEvent.click(screen.getByText('Valor da causa (alçada)'));
    expect(screen.queryByLabelText('Honorários sobre')).toBeNull();
    fireEvent.click(screen.getByText('Liquidação dos atrasados'));
    expect((screen.getByLabelText('Percentual') as HTMLInputElement).value).toBe('10,00');
    fireEvent.click(screen.getByText('Valor da causa (alçada)'));
    const input = await savedInput();
    expect(Object.values(server.rows)[0].kind).toBe('VALOR_CAUSA');
    expect(input.honorarios).toEqual({ ...NONE, descontarBeneficio: true, aplicarFaixasArt85Cpc: false });
    expect(input.multa).toEqual(NONE);
    expect(input.outroDebitos).toEqual([]);
    expect(input.honorariosContratuais ?? null).toBeNull();
  });

  it('o arquivo de atrasados aberto em Valor da causa também não os leva', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.spyOn(api, 'upload').mockResolvedValue({ id: 'r1' } as never);
    server.other = () => ({
      state: 'done',
      result: {
        dadosProcesso: { numero: '0000001-00.2020.4.03.0000', protocolo: '2020-01-01' },
        honorarios: { baseIncidencia: 'VALOR_DA_CONDENACAO', percentual: 0.1 },
        outroDebitos: [{ data: '2020-01-01', valor: 10, descricao: 'Custas' }],
      },
    });
    show(`${ARREARS}?tipo=valor-causa`);
    const picker = (await button('Abrir arquivo .calc')).parentElement!.querySelector('input')!;
    fireEvent.change(picker, { target: { files: [new File(['x'], 'a.calc')] } });
    await act(() => vi.advanceTimersByTimeAsync(2000));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Abrir' }));
    expect(await screen.findByDisplayValue('0000001-00.2020.4.03.0000')).toBeTruthy();
    const input = await savedInput();
    expect([input.honorarios.baseIncidencia, input.outroDebitos]).toEqual(['NAO_APURAR', []]);
  });
});

describe('textos do resultado', () => {
  const benefit = (more: Row) => ({ especie: 42, descricao: 'B', dadosApuracao: { naApuracao: more } });
  const computed = (more: Row = {}) => row({ status: 'COMPUTED', result: {}, ...more });

  it('diz em texto se cada requisito foi cumprido', async () => {
    server.rows.c1 = computed({
      result: {
        tempo: {
          beneficios: {
            cumpridos: [
              benefit({
                carencia: { rotulo: 'Carência', resultado: { cumprido: false, porExtenso: '150' } },
                idade: { rotulo: 'Idade', resultado: { cumprido: true, porExtenso: '65' } },
              }),
            ],
          },
        },
      },
    });
    show(`${BENEFITS}/c1`);
    const line = async (name: string) => (await screen.findByText(`${name}:`)).closest('li')!.textContent;
    expect(await line('Carência')).toBe('Não cumprido. Carência: 150');
    expect(await line('Idade')).toBe('Cumprido. Idade: 65');
  });

  it('fator previdenciário sem coeficiente não começa com separador', async () => {
    const fatorPrevidenciario = { valor: 0.8123 };
    server.rows.c1 = computed({
      result: {
        tempo: {
          beneficios: {
            cumpridos: [
              benefit({ fatorPrevidenciario }),
              benefit({ fatorPrevidenciario, coeficiente: { valor: 0.7 } }),
            ],
          },
        },
      },
    });
    show(`${BENEFITS}/c1`);
    const lines = await screen.findAllByText(/Fator previdenciário:/);
    expect(lines.map((line) => line.textContent)).toEqual([
      'Fator previdenciário: 0,8123 (não aplicado)',
      'Coeficiente: 70,00% · Fator previdenciário: 0,8123 (não aplicado)',
    ]);
  });

  it('usa o singular e o plural certos nos benefícios', async () => {
    server.rows.c1 = row({
      input: benefitsInput({
        periodosContribuicao: [
          {
            dataInicial: '2020-01-01',
            dataFinal: '2020-01-31',
            descricao: 'A',
            salarios: [{ competencia: '2020-01', valor: 1 }],
          },
        ],
        salariosAnoCivil: [{ competencia: '2020-01', valor: 1 }],
      }),
    });
    show(`${BENEFITS}/c1`);
    await button('1 salário');
    expect(screen.getByText('1 período · 1 salário consolidado por ano civil')).toBeTruthy();
  });

  it('usa o singular e o plural certos nos atrasados', async () => {
    server.rows.c1 = computed({
      kind: 'ATRASADOS',
      input: { descontos: [{}], acrescimos: [], periodosBeneficioVantajoso: [{}, {}] },
      result: {
        atrasados: {
          dadosRra: { mesesAnteriores: 1, totalAnteriores: 10, mesesCorrente: 2, totalCorrente: 5 },
          tabelaAtualizacao: [{ competencia: '2020-01' }],
        },
      },
    });
    show(`${ARREARS}/c1`);
    expect(
      await screen.findByText(
        /trouxe 1 desconto e 2 períodos de benefício mais vantajoso\. Esses dados seguem/,
      ),
    ).toBeTruthy();
    expect(screen.getByText(/acumuladamente: 1 mês de exercícios anteriores/)).toBeTruthy();
    expect(screen.getByText('Tabela de atualização (1 competência)')).toBeTruthy();
  });

  it('demonstrativo que não veio não é dito como cálculo sem demonstrativo', async () => {
    server.rows.c1 = computed({ kind: 'ATRASADOS', input: {} });
    show(`${ARREARS}/c1`);
    expect(
      await screen.findByText(/O demonstrativo em PDF não veio com o resultado\. Calcule de novo/),
    ).toBeTruthy();
    expect(screen.queryByText(/não gera demonstrativo/)).toBeNull();
  });

  it('o valor da causa, que não gera PDF, continua dizendo isso', async () => {
    server.rows.c1 = computed({ kind: 'VALOR_CAUSA', input: {} });
    show(`${ARREARS}/c1`);
    expect(await screen.findByText('Este cálculo não gera demonstrativo em PDF.')).toBeTruthy();
  });
});
