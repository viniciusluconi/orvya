import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import type { CalculationInput, CalculationResult } from '@orvya/shared/calc/engine/types';
import { defaultInput } from '@orvya/shared/calc/presentation/defaults';
import { NavigationCoordinator } from '@/app/NavigationCoordinator';
import { api, ApiError } from '@/lib/api';
import { createAppQueryClient } from '@/lib/queryClient';
import CalculationMemoryPage from './CalculationMemoryPage';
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

type Row = CalculationInput['items'][number];
const item = (patch: Partial<Row> = {}): Row => ({
  seq: 1,
  date: '2026-01-10',
  value: '1000.00',
  interestFrom: null,
  description: '',
  kind: 'DEBIT',
  ...patch,
});
const input = (patch: Partial<CalculationInput> = {}): CalculationInput => ({
  ...defaultInput('2026-10-01'),
  index: 'NONE',
  interest: { kind: 'NONE' },
  items: [item()],
  ...patch,
});
const result = (warnings: CalculationResult['warnings']): CalculationResult => ({
  engineVersion: '2.0.0',
  updateDate: '2026-10-01',
  correctionBaseDate: '2026-10-01',
  index: 'NONE',
  interestKind: 'NONE',
  seriesCoverage: [],
  items: [],
  costs: [],
  columnTotals: {
    value: '0.00',
    updatedValue: '0.00',
    interest: '0.00',
    penalty: '0',
    penaltyDisplay: '0.00',
    total: '0',
    totalDisplay: '0.00',
  },
  summary: {
    subtotal: '0',
    subtotalDisplay: '0.00',
    attorneyFee: '0.00',
    subtotalAfterFees: '0',
    subtotalAfterFeesDisplay: '0.00',
    art523Fine: '0.00',
    art523Fees: '0.00',
    subtotalAfter523: '0',
    subtotalAfter523Display: '0.00',
    costsTotal: '0.00',
    freeField: null,
    grandTotal: '0',
    grandTotalDisplay: '0.00',
  },
  warnings,
});

/** Servidor em memória: uma versão por gravação, com o 409 do servidor para a versão velha. */
const server = {
  saved: new Map<string, { input: CalculationInput; version: number; warnings: unknown }>(),
  runError: null as Error | null,
  warnings: [] as CalculationResult['warnings'],
};
const detail = (id: string) => {
  const row = server.saved.get(id)!;
  return {
    id,
    status: row.warnings ? 'COMPUTED' : 'DRAFT',
    updatedAt: `v${row.version}`,
    input: row.input,
    matter: null,
    contact: null,
    canManage: true,
    lastResult: row.warnings
      ? {
          input: row.input,
          result: result(row.warnings as CalculationResult['warnings']),
          computedAt: '2026-10-01T12:00:00.000Z',
          indexVersions: {},
        }
      : null,
  };
};

beforeEach(() => {
  server.saved.clear();
  server.runError = null;
  server.warnings = [];
  vi.spyOn(api, 'get').mockImplementation(async (path) => {
    const id = /^\/calculations\/(c\d+)$/.exec(path)?.[1];
    return (id ? detail(id) : { items: [] }) as never;
  });
  vi.spyOn(api, 'put').mockImplementation(async (path, body) => {
    const id = path.split('/')[2];
    const row = server.saved.get(id)!;
    const sent = body as { input: CalculationInput; expectedUpdatedAt?: string };
    if (sent.expectedUpdatedAt !== `v${row.version}`)
      throw new ApiError(409, 'CALCULATION_CHANGED', 'O cálculo foi alterado em outra sessão.');
    server.saved.set(id, { input: sent.input, version: row.version + 1, warnings: null });
    return { id } as never;
  });
  vi.spyOn(api, 'post').mockImplementation(async (path, body) => {
    const [, , id, step] = path.split('/');
    if (step === 'run') {
      if (server.runError) throw server.runError;
      const row = server.saved.get(id)!;
      server.saved.set(id, { ...row, version: row.version + 1, warnings: server.warnings });
      return detail(id).lastResult as never;
    }
    const next = `c${server.saved.size + 1}`;
    const source =
      step === 'duplicate' ? server.saved.get(id)!.input : (body as { input: CalculationInput }).input;
    server.saved.set(next, { input: source, version: 1, warnings: null });
    return { id: next } as never;
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const save = (data: CalculationInput, warnings: CalculationResult['warnings'] | null = null) =>
  server.saved.set(`c${server.saved.size + 1}`, { input: data, version: 1, warnings });

function open(url: string) {
  const router = createMemoryRouter(
    [
      {
        element: <NavigationCoordinator />,
        children: [
          { path: '/app/calculos/novo', element: <CalculationPage key="new" /> },
          { path: '/app/calculos/:id', element: <CalculationPage /> },
          { path: '/app/calculos/:id/memoria', element: <CalculationMemoryPage /> },
        ],
      },
    ],
    { initialEntries: [url] },
  );
  render(
    <QueryClientProvider client={createAppQueryClient()}>
      <FeedbackProvider>
        <RouterProvider router={router} />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  return router;
}

describe('avisos do cálculo', () => {
  it('a memória destaca os avisos uma vez só, sem repetir nas notas', async () => {
    save(input(), [
      { code: 'ROW_WITHOUT_DATE_IGNORED', seq: 2 },
      { code: 'INTEREST_FROM_AFTER_UPDATE', seq: 3 },
      { code: 'SELIC_WITH_CORRECTION' },
      { code: 'FUTURE_ITEMS' },
    ]);
    open('/app/calculos/c1/memoria');
    const banner = await screen.findByRole('note');
    expect(banner.textContent).toContain('Parcela 2 tem valor, mas não tem data, e foi ignorada.');
    expect(banner.textContent).toContain('Parcela 3: os juros começam na data de atualização');
    expect(banner.textContent).toContain('A SELIC já inclui atualização monetária');
    expect(banner.textContent).not.toContain('marcadas com *');
    expect(screen.getAllByText(/tem valor, mas não tem data/)).toHaveLength(1);
  });

  it('sem avisos, a memória não mostra destaque', async () => {
    save(input(), []);
    open('/app/calculos/c1/memoria');
    await screen.findByText(/^Calculado em/);
    expect(screen.queryByRole('note')).toBeNull();
  });

  it('"Salvar e calcular" com aviso não responde como se estivesse tudo certo', async () => {
    save(input());
    server.warnings = [{ code: 'ROW_WITHOUT_DATE_IGNORED', seq: 2 }];
    const router = open('/app/calculos/c1');
    fireEvent.click(await screen.findByRole('button', { name: 'Salvar e calcular' }));
    expect(await screen.findByText('Cálculo salvo e calculado. Confira os avisos na memória.')).toBeTruthy();
    await waitFor(() => expect(router.state.location.pathname).toBe('/app/calculos/c1/memoria'));
  });
});

const noCoverage = () =>
  new ApiError(422, 'CALCULATION_INVALID', 'Confira os dados do cálculo.', {
    errors: [{ code: 'INDEX_NOT_AVAILABLE', message: 'Use data de atualização até 30/11/2026.' }],
  });
const button = (name: string) => screen.findByRole('button', { name });
const idle = async () =>
  waitFor(async () =>
    expect(((await button('Salvar e calcular')) as HTMLButtonElement).disabled).toBe(false),
  );

describe('"Salvar e calcular" recusado no cálculo', () => {
  it('no cálculo salvo, a tentativa seguinte não acusa outra sessão', async () => {
    save(input());
    server.runError = noCoverage();
    const router = open('/app/calculos/c1');
    fireEvent.click(await button('Salvar e calcular'));
    expect(await screen.findByText('Use data de atualização até 30/11/2026.')).toBeTruthy();
    await idle();
    server.runError = null;
    fireEvent.change(screen.getByLabelText('Descrição'), { target: { value: 'Corrigido' } });
    fireEvent.click(await button('Salvar e calcular'));
    await waitFor(() => expect(router.state.location.pathname).toBe('/app/calculos/c1/memoria'));
    expect(screen.queryByText(/outra sessão/)).toBeNull();
    expect(server.saved.get('c1')!.input.description).toBe('Corrigido');
  });

  it('resposta do cálculo perdida na rede também não trava a próxima gravação', async () => {
    save(input());
    const router = open('/app/calculos/c1');
    const post = vi.mocked(api.post);
    const original = post.getMockImplementation()!;
    post.mockImplementationOnce(async (path, body) => {
      await original(path, body);
      throw new TypeError('Failed to fetch');
    });
    fireEvent.click(await button('Salvar e calcular'));
    await button('Ver memória de cálculo');
    await idle();
    fireEvent.click(await button('Salvar e calcular'));
    await waitFor(() => expect(router.state.location.pathname).toBe('/app/calculos/c1/memoria'));
  });

  it('no cálculo novo, abre o que já foi salvo, com o motivo, e não cria outro', async () => {
    server.runError = noCoverage();
    const router = open('/app/calculos/novo');
    fireEvent.click(await button('Salvar e calcular'));
    await waitFor(() => expect(router.state.location.pathname).toBe('/app/calculos/c1'));
    expect(await screen.findByRole('heading', { name: 'Cálculo de débitos' })).toBeTruthy();
    expect(await screen.findByText('Use data de atualização até 30/11/2026.')).toBeTruthy();
    // O motivo não volta ao recarregar a página nem com o "voltar" do navegador.
    await waitFor(() => expect(router.state.location.state).toBeNull());
    await idle();
    server.runError = null;
    fireEvent.click(await button('Salvar e calcular'));
    await waitFor(() => expect(router.state.location.pathname).toBe('/app/calculos/c1/memoria'));
    expect(server.saved.size).toBe(1);
  });

  it('no cálculo novo aceito, segue para a memória', async () => {
    const router = open('/app/calculos/novo');
    fireEvent.click(await button('Salvar e calcular'));
    await waitFor(() => expect(router.state.location.pathname).toBe('/app/calculos/c1/memoria'));
  });
});

describe('dados não salvos', () => {
  it('duplicar com alterações pergunta antes de descartá-las', async () => {
    save(input({ description: 'Original' }));
    const router = open('/app/calculos/c1');
    fireEvent.change(await screen.findByLabelText('Descrição'), { target: { value: 'Variação' } });
    fireEvent.click(await button('Duplicar'));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('Duplicar sem as alterações?');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(server.saved.size).toBe(1);
    expect((screen.getByLabelText('Descrição') as HTMLInputElement).value).toBe('Variação');
    fireEvent.click(await button('Duplicar'));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Duplicar' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/app/calculos/c2'));
  });

  it('duplicar sem alterações não pergunta', async () => {
    save(input());
    const router = open('/app/calculos/c1');
    fireEvent.click(await button('Duplicar'));
    await waitFor(() => expect(router.state.location.pathname).toBe('/app/calculos/c2'));
  });

  it('o processo que chega depois não esquece o que já foi digitado', async () => {
    let arrive = (_: unknown) => {};
    const get = vi.mocked(api.get).getMockImplementation()!;
    vi.mocked(api.get).mockImplementation(async (path, ...rest) =>
      path === '/matters/m1' ? new Promise((resolve) => (arrive = resolve)) : get(path, ...rest),
    );
    const router = open('/app/calculos/novo?matterId=m1');
    fireEvent.change(await screen.findByLabelText('Descrição'), { target: { value: 'Digitado antes' } });
    arrive({ id: 'm1', title: 'Silva x Banco' });
    await screen.findByDisplayValue('Silva x Banco');
    void router.navigate('/app/calculos/c1/memoria');
    expect(await screen.findByText('Descartar alterações?')).toBeTruthy();
    expect(router.state.location.pathname).toBe('/app/calculos/novo');
  });

  it('só o processo do endereço não conta como alteração', async () => {
    save(input(), []);
    const get = vi.mocked(api.get).getMockImplementation()!;
    vi.mocked(api.get).mockImplementation(async (path, ...rest) =>
      path === '/matters/m1' ? ({ id: 'm1', title: 'Silva x Banco' } as never) : get(path, ...rest),
    );
    const router = open('/app/calculos/novo?matterId=m1');
    await screen.findByDisplayValue('Silva x Banco');
    void router.navigate('/app/calculos/c1/memoria');
    await waitFor(() => expect(router.state.location.pathname).toBe('/app/calculos/c1/memoria'));
  });
});

it('mostra o motivo quando o servidor recusa o processo ou a pessoa', async () => {
  open('/app/calculos/novo');
  vi.mocked(api.post).mockRejectedValueOnce(
    new ApiError(422, 'VALIDATION_ERROR', 'Revise os campos indicados.', {
      fieldErrors: [{ path: 'contactId', message: 'Pessoa não encontrada.' }],
    }),
  );
  fireEvent.click(await button('Salvar rascunho'));
  expect((await screen.findByRole('alert')).textContent).toContain('Pessoa não encontrada.');
});

describe('"Gerar parcelas mensais"', () => {
  const values = (label: RegExp) =>
    screen.getAllByLabelText(label).map((field) => (field as HTMLInputElement).value);
  const generate = async (count: number) => {
    fireEvent.change(await screen.findByLabelText('Quantidade de parcelas'), {
      target: { value: `${count}` },
    });
    fireEvent.click(await button('Gerar parcelas mensais'));
  };

  it('pergunta antes de trocar pagamentos e custas já lançados', async () => {
    save(
      input({
        items: [
          item(),
          item({ value: '-300.00' }),
          item({ value: '50.00', kind: 'COST', description: 'Guia' }),
        ],
      }),
    );
    open('/app/calculos/c1');
    await generate(2);
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('Substituir as parcelas?');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(values(/^Valor da parcela/)).toEqual(['1.000,00', '-300,00', '50,00']);
    await generate(2);
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Substituir' }));
    await waitFor(() => expect(values(/^Valor da parcela/)).toEqual(['1.000,00', '1.000,00']));
  });

  it('com só a primeira parcela preenchida, gera sem perguntar', async () => {
    save(input({ items: [item({ date: '2026-01-31' }), item({ date: null, value: null })] }));
    open('/app/calculos/c1');
    await generate(3);
    await waitFor(() =>
      expect(values(/^Data da parcela/)).toEqual(['31/01/2026', '28/02/2026', '31/03/2026']),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it.each([
    ['acompanha o vencimento', '2026-01-10', ['10/01/2026', '10/02/2026', '10/03/2026']],
    [
      'data da citação vale até o vencimento de cada parcela',
      '2026-02-20',
      ['20/02/2026', '20/02/2026', '10/03/2026'],
    ],
    [
      'citação antes das parcelas vincendas vale só para a primeira',
      '2025-06-15',
      ['15/06/2025', '10/02/2026', '10/03/2026'],
    ],
    ['em branco continua em branco', null, ['', '', '']],
  ])('"Juros a partir de": %s', async (_, interestFrom, expected) => {
    save(input({ items: [item({ interestFrom })] }));
    open('/app/calculos/c1');
    await generate(3);
    await waitFor(() => expect(values(/^Juros da parcela/)).toEqual(expected));
  });

  it.each(['31/02/2026', '10/01', ''])(
    'explica o que falta quando a data da parcela 1 é "%s"',
    async (typed) => {
      save(input());
      open('/app/calculos/c1');
      fireEvent.change(await screen.findByLabelText('Data da parcela 1'), { target: { value: typed } });
      await generate(3);
      expect(
        await screen.findByText('Informe uma data válida na parcela 1 para gerar as demais.'),
      ).toBeTruthy();
      expect(values(/^Valor da parcela/)).toEqual(['1.000,00']);
    },
  );

  it('explica o limite da quantidade', async () => {
    save(input());
    open('/app/calculos/c1');
    await generate(481);
    expect(await screen.findByText('Informe de 1 a 480 parcelas.')).toBeTruthy();
  });
});

describe('parcela anterior ao Real', () => {
  const HELP = /na data da parcela.*a conversão para a moeda da data de atualização é automática/;
  it('o campo mostra a moeda da época e a tela explica a conversão', async () => {
    save(input({ items: [item({ date: '1994-05-10' }), item()] }));
    open('/app/calculos/c1');
    const field = await screen.findByLabelText('Valor da parcela 1');
    expect(field.closest('[data-slot="input-group"]')?.textContent).toBe('CR$');
    expect(
      screen.getByLabelText('Valor da parcela 2').closest('[data-slot="input-group"]')?.textContent,
    ).toBe('R$');
    expect(screen.getByText(HELP)).toBeTruthy();
  });

  it('em reais, a explicação não aparece nem com a data pela metade', async () => {
    save(input());
    open('/app/calculos/c1');
    fireEvent.change(await screen.findByLabelText('Data da parcela 1'), { target: { value: '10/0' } });
    expect(screen.queryByText(HELP)).toBeNull();
    expect(
      screen.getByLabelText('Valor da parcela 1').closest('[data-slot="input-group"]')?.textContent,
    ).toBe('R$');
  });
});

describe('ajuste livre', () => {
  it('apagar o valor não apaga a descrição, e a tela diz que ajuste sem valor não é salvo', async () => {
    save(input({ freeField: { description: 'Depósito judicial', value: '10.00' } }));
    open('/app/calculos/c1');
    const value = await screen.findByLabelText('Valor do ajuste livre');
    const NOTE = 'Sem valor, o ajuste não é salvo.';
    expect(screen.queryByText(NOTE)).toBeNull();
    fireEvent.change(value, { target: { value: '' } });
    expect((screen.getByLabelText('Descrição do ajuste livre') as HTMLInputElement).value).toBe(
      'Depósito judicial',
    );
    expect(screen.getByText(NOTE)).toBeTruthy();
    fireEvent.change(value, { target: { value: '25000' } });
    expect(screen.queryByText(NOTE)).toBeNull();
    fireEvent.click(await button('Salvar rascunho'));
    await waitFor(() =>
      expect(server.saved.get('c1')!.input.freeField).toEqual({
        description: 'Depósito judicial',
        value: '250.00',
      }),
    );
  });
});

it('SELIC com índice de correção avisa já no formulário', async () => {
  save(input({ index: 'IPCA' }));
  open('/app/calculos/c1');
  fireEvent.change(await screen.findByLabelText('Modalidade'), { target: { value: 'SELIC_DAILY' } });
  expect(screen.getByText(/A SELIC já inclui atualização monetária/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Índice de correção'), { target: { value: 'NONE' } });
  expect(screen.queryByText(/A SELIC já inclui atualização monetária/)).toBeNull();
});

it('a modalidade Poupança diz como conta os meses', async () => {
  save(input());
  open('/app/calculos/c1');
  fireEvent.change(await screen.findByLabelText('Modalidade'), { target: { value: 'SAVINGS' } });
  expect(
    screen.getByText(
      'Uma taxa mensal a cada virada de mês, sem proporcional aos dias. Início nos dias 29 a 31 conta do dia 1º do mês seguinte.',
    ),
  ).toBeTruthy();
});
