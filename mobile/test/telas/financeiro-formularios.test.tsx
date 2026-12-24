import { Stack } from 'expo-router';
import type { ComponentType } from 'react';
import { chooseFromMenus, openedMenus } from '../menu';
import { fireEvent, openScreen, person, Refusal, screen, server, waitFor } from '../telas';
import {
  BANK,
  CATEGORIES,
  CHARGE,
  choose,
  entry,
  freezeToday,
  LISTS,
  RENT,
  save,
  SUGGESTIONS,
  typeIn,
} from '../dados/financeiro';
import { NewEntryScreen } from '@/features/financeiro/EntryFormScreens';
import type { EntryDetail } from '@/features/financeiro/entries';
import { pickDocuments } from '@/lib/files';

jest.mock('@/lib/files', () => ({
  ...jest.requireActual('@/lib/files'),
  pickDocuments: jest.fn(async () => []),
  appendFile: jest.fn((form: FormData, field: string, file: { name: string }) =>
    form.append(field, file.name),
  ),
}));

const OTHERS = {
  others: ['agenda', 'financeiro/lancamentos/[id]', 'contatos/[id]/editar'],
};
const layout = Stack as ComponentType;

const openNew = (params: string, answers: Record<string, unknown> = {}, options = {}) =>
  openScreen(
    `/financeiro/lancamentos/novo?${params}`,
    { _layout: layout, 'financeiro/lancamentos/novo': NewEntryScreen },
    { ...LISTS, ...SUGGESTIONS, ...answers },
    { ...OTHERS, ...options },
  );
const created = () => server.sent('POST /financial/entries')[0]?.body;

async function fillIncome() {
  await typeIn('Valor', '1250,50');
  await typeIn('Descrição', 'Consulta sobre contrato');
  await choose('Recebida de, obrigatório', 'Marina Duarte');
  await choose('Categoria, obrigatório', 'Aluguel');
}

beforeEach(freezeToday);
afterEach(() => {
  jest.clearAllMocks();
  jest.useRealTimers();
});

describe('nova entrada', () => {
  test('confere os campos obrigatórios antes de enviar', async () => {
    await openNew('tipo=entrada');
    await screen.findByLabelText('Valor');
    await save();
    expect(await screen.findByText('Revise os campos indicados')).toBeTruthy();
    expect(screen.getByText('Valor, Descrição, Recebida de, Categoria')).toBeTruthy();
    expect(screen.getAllByText('Obrigatório')).toHaveLength(4);
    expect(created()).toBeUndefined();
    // Corrigir um campo tira só o erro dele.
    await typeIn('Valor', '1');
    expect(screen.getAllByText('Obrigatório')).toHaveLength(3);
  });

  test('o valor colado vale como está escrito; o digitado entra como centavos; o que não cabe não entra', async () => {
    await openNew('tipo=entrada');
    await screen.findByLabelText('Valor');
    const shown = async (text: string) => {
      await typeIn('Valor', text);
      return screen.getByLabelText('Valor').props.value;
    };
    expect(await shown('R$ 1.500')).toBe('1.500,00');
    expect(await shown('1.500,007')).toBe('15.000,07');
    expect(await shown('98765432109876543210')).toBe('15.000,07');
    expect(await shown('')).toBe('');
    for (const [keys, value] of [
      ['1', '0,01'],
      ['0,015', '0,15'],
      ['0,150', '1,50'],
    ])
      expect(await shown(keys)).toBe(value);
  });

  test('envia todos os campos, com a conta padrão e o valor em decimal', async () => {
    await openNew('tipo=entrada', { 'POST /financial/entries': entry() });
    await screen.findByLabelText('Valor');
    await fillIncome();
    await fireEvent.press(screen.getByText('Mais detalhes'));
    await choose('Processo', 'Marina Duarte x Banco Exemplo');
    await choose('Centro de custo', 'Cível');
    await typeIn('Número do documento', 'NF 10');
    await save();
    expect(await screen.findByText('O lançamento foi salvo.')).toBeTruthy();
    expect(created()).toEqual({
      direction: 'IN',
      kind: 'STANDALONE',
      settled: false,
      dueDate: '2026-12-22',
      settledAt: null,
      counterpartId: 'p-marina',
      description: 'Consulta sobre contrato',
      value: '1250.50',
      documentNumber: 'NF 10',
      categoryId: 'k-aluguel',
      costCenterId: 'c-civel',
      accountId: 'a-caixa',
      matterId: 'm-1',
      recurringMonthly: false,
    });
    expect(server.missing).toEqual([]);
  });

  test('o tipo escolhe a categoria dele, e a situação pede a data do recebimento', async () => {
    await openNew('tipo=entrada', { 'POST /financial/entries': entry() });
    await screen.findByLabelText('Valor');
    await fillIncome();
    await fireEvent.press(screen.getByLabelText('Honorário'));
    expect(screen.getByLabelText('Categoria, obrigatório').props.accessibilityValue.text).toBe('Honorários');
    expect(screen.queryByLabelText('Recebida em')).toBeNull();
    await fireEvent.press(screen.getByLabelText('Recebida'));
    expect(screen.getByLabelText('Recebida em')).toBeTruthy();
    await save();
    await waitFor(() =>
      expect(created()).toMatchObject({
        kind: 'HONORARY',
        categoryId: 'k-honorarios',
        settled: true,
        settledAt: '2026-12-22',
      }),
    );
  });

  test('abre ligada ao contato e ao processo de onde a pessoa partiu', async () => {
    await openNew(
      'tipo=entrada&contato=p-9&contatoNome=Rui%20Prado&processo=m-9&processoNome=Rui%20x%20Loja',
    );
    expect(await screen.findByText('Rui Prado')).toBeTruthy();
    // O processo fica em "Mais detalhes", que já abre quando tem algo preenchido.
    expect(screen.getByText('Rui x Loja')).toBeTruthy();
  });

  test('mostra no campo a recusa do servidor', async () => {
    await openNew('tipo=entrada', {
      'POST /financial/entries': new Refusal(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
        fieldErrors: [{ path: 'value', message: 'Valor inválido' }],
      }),
    });
    await screen.findByLabelText('Valor');
    await fillIncome();
    await save();
    expect(await screen.findByText('Valor inválido')).toBeTruthy();
    expect(screen).toHavePathname('/financeiro/lancamentos/novo');
  });

  test('sem resposta do servidor, avisa para conferir antes de repetir', async () => {
    await openNew('tipo=entrada', {
      'POST /financial/entries': () => {
        throw new TypeError('Network request failed');
      },
    });
    await screen.findByLabelText('Valor');
    await fillIncome();
    await save();
    expect(
      await screen.findByText(
        'Não foi possível confirmar se foi salvo. Confira a lista antes de tentar de novo.',
      ),
    ).toBeTruthy();
    expect(server.sent('POST /financial/entries')).toHaveLength(1);
  });

  test('dois toques em Salvar enviam uma vez só', async () => {
    let finish = (_entry: EntryDetail) => {};
    await openNew('tipo=entrada', {
      'POST /financial/entries': () => new Promise<EntryDetail>((resolve) => (finish = resolve)),
    });
    await screen.findByLabelText('Valor');
    await fillIncome();
    const button = screen.getByLabelText('Salvar');
    await fireEvent.press(button);
    await fireEvent.press(button);
    await waitFor(() => expect(server.sent('POST /financial/entries')).toHaveLength(1));
    finish(entry());
    expect(await screen.findByText('O lançamento foi salvo.')).toBeTruthy();
    expect(server.sent('POST /financial/entries')).toHaveLength(1);
  });

  test('a repetição mensal explica e avisa que criou a série', async () => {
    await openNew('tipo=saida', { 'POST /financial/entries': RENT });
    await screen.findByLabelText('Valor');
    await typeIn('Valor', '2500,00');
    await typeIn('Descrição', 'Aluguel do escritório');
    await choose('Paga para, obrigatório', 'Marina Duarte');
    await choose('Categoria, obrigatório', 'IRRF');
    await fireEvent.press(screen.getByText('Mais detalhes'));
    await fireEvent.press(screen.getByLabelText('Repetir lançamento mensalmente'));
    expect(
      screen.getByText('Serão criadas 12 ocorrências mensais; as próximas são geradas automaticamente.'),
    ).toBeTruthy();
    await save();
    expect(await screen.findByText('Os lançamentos mensais foram criados.')).toBeTruthy();
    expect(created()).toMatchObject({ direction: 'OUT', recurringMonthly: true, categoryId: 'k-irrf' });
  });

  test('categorias: só as que recebem lançamentos', async () => {
    chooseFromMenus('IRRF');
    await openNew('tipo=saida');
    await screen.findByLabelText('Valor');
    await fireEvent.press(screen.getByLabelText('Categoria, obrigatório'));
    expect(openedMenus.map(({ options }) => options)).toEqual([
      ['Aluguel', 'Despesa do cliente', 'Honorários', 'IRRF'],
    ]);
    expect(await screen.findByText('IRRF')).toBeTruthy();
  });

  test('com muitas categorias, a escolha é numa folha, com a de cima como apoio', async () => {
    const [rent] = CATEGORIES.items;
    const more = Array.from({ length: 10 }, (_, index) => ({
      ...rent,
      id: `k-${index}`,
      name: `Categoria ${index}`,
    }));
    await openNew('tipo=saida', {
      'GET /financial/categories': { count: 16, items: [...CATEGORIES.items, ...more] },
    });
    await screen.findByLabelText('Valor');
    await fireEvent.press(screen.getByLabelText('Categoria, obrigatório'));
    expect(await screen.findByLabelText('IRRF, Impostos')).toBeTruthy();
    expect(screen.queryByLabelText('Impostos')).toBeNull();
    expect(screen.queryByText('Imposto antigo')).toBeNull();
    expect(openedMenus).toEqual([]);
  });
});

describe('comprovante do lançamento novo', () => {
  const FILE = { uri: 'file:///recibo.pdf', name: 'recibo.pdf', mime: 'application/pdf', size: 1200 };
  const attach = async () => {
    (pickDocuments as jest.Mock).mockResolvedValueOnce([FILE]);
    chooseFromMenus('Arquivos');
    await fireEvent.press(screen.getByLabelText('Adicionar comprovante'));
    expect(await screen.findByText('recibo.pdf')).toBeTruthy();
  };

  test('é enviado depois de o lançamento existir', async () => {
    await openNew('tipo=entrada', {
      'POST /financial/entries': entry(),
      'POST /financial/entries/l-1/attachments': entry(),
    });
    await screen.findByLabelText('Valor');
    await fillIncome();
    await attach();
    await save();
    expect(await screen.findByText('O lançamento foi salvo.')).toBeTruthy();
    expect(server.requests.filter(({ method }) => method === 'POST').map(({ path }) => path)).toEqual([
      '/financial/entries',
      '/financial/entries/l-1/attachments',
    ]);
  });

  test('se só o anexo falhar, o lançamento fica e a pessoa sabe', async () => {
    await openNew('tipo=entrada', {
      'POST /financial/entries': entry(),
      'POST /financial/entries/l-1/attachments': new Refusal(413, 'PAYLOAD_TOO_LARGE', 'Grande demais.'),
    });
    await screen.findByLabelText('Valor');
    await fillIncome();
    await attach();
    await save();
    expect(await screen.findByText('Lançamento salvo, mas o anexo não foi enviado.')).toBeTruthy();
    expect(server.sent('POST /financial/entries')).toHaveLength(1);
  });
});

describe('salvar e emitir cobrança', () => {
  const inBank = () => choose('Conta, obrigatório', BANK.name);

  test('só aparece na entrada em aberto de uma conta que emite', async () => {
    await openNew('tipo=entrada');
    await screen.findByLabelText('Valor');
    expect(screen.queryByText('Salvar e emitir cobrança')).toBeNull();
    await inBank();
    expect(await screen.findByText('Salvar e emitir cobrança')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Recebida'));
    expect(screen.queryByText('Salvar e emitir cobrança')).toBeNull();
  });

  test('cria, emite e abre o lançamento', async () => {
    await openNew('tipo=entrada', {
      'POST /financial/entries': entry({ accountId: BANK.id }),
      'POST /financial/entries/l-1/charge': {},
      'GET /financial/entries/l-1': entry({ accountId: BANK.id, ...CHARGE }),
    });
    await screen.findByLabelText('Valor');
    await fillIncome();
    await inBank();
    await fireEvent.press(await screen.findByText('Salvar e emitir cobrança'));
    expect(await screen.findByText('Lançamento salvo e cobrança emitida.')).toBeTruthy();
    expect(server.sent('POST /financial/entries/l-1/charge')[0].body).toEqual({ billingType: 'UNDEFINED' });
    expect(screen).toHavePathname('/financeiro/lancamentos/l-1');
  });

  test('se a cobrança falhar, o lançamento fica e abre para emitir de novo, sem duplicar', async () => {
    await openNew('tipo=entrada', {
      'POST /financial/entries': entry({ accountId: BANK.id }),
      'POST /financial/entries/l-1/charge': new Refusal(
        422,
        'CONTACT_MISSING_DOCUMENT',
        'Informe o CPF/CNPJ de Marina Duarte para emitir a cobrança.',
        { contactId: 'p-marina' },
      ),
    });
    await screen.findByLabelText('Valor');
    await fillIncome();
    await inBank();
    await fireEvent.press(await screen.findByText('Salvar e emitir cobrança'));
    expect(await screen.findByText('Lançamento salvo, mas a cobrança não foi emitida.')).toBeTruthy();
    expect(screen.getByText('Informe o CPF/CNPJ de Marina Duarte para emitir a cobrança.')).toBeTruthy();
    expect(screen).toHavePathname('/financeiro/lancamentos/l-1');
    expect(server.sent('POST /financial/entries')).toHaveLength(1);
    await fireEvent.press(screen.getByText('Completar cadastro'));
    expect(screen).toHavePathname('/contatos/p-marina/editar');
  });
});

describe('acesso aos formulários', () => {
  test('em escritório só para consulta, explica e não mostra os campos', async () => {
    await openNew('tipo=entrada', {}, { me: person({ tenant: { readOnly: true } }) });
    expect(await screen.findByText('Escritório em modo somente leitura')).toBeTruthy();
    expect(screen.queryByLabelText('Valor')).toBeNull();
  });

  test('sem permissão no financeiro, diz a quem pedir', async () => {
    const me = person({ membership: { isAdmin: false, canAccessFinancial: false } as never });
    await openNew('tipo=saida', {}, { me });
    expect(await screen.findByText('Acesso restrito')).toBeTruthy();
    expect(screen.queryByLabelText('Valor')).toBeNull();
  });

  test('sem as listas, oferece tentar de novo', async () => {
    await openNew('tipo=entrada', {
      'GET /financial/categories': new Refusal(422, 'ERRO', 'Categorias indisponíveis.'),
    });
    expect(await screen.findByText('Categorias indisponíveis.')).toBeTruthy();
    server.on(LISTS);
    await fireEvent.press(screen.getByText('Tentar novamente'));
    expect(await screen.findByLabelText('Valor')).toBeTruthy();
  });
});
