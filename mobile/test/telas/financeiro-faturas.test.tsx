import { Stack } from 'expo-router';
import type { ComponentType } from 'react';
import { fireEvent, openScreen, person, Refusal, screen, server, waitFor } from '../telas';
import { chooseFromMenus, openedMenus } from '../menu';
import { answerAlert, bill, CHARGE, day, freezeToday, LISTS } from '../dados/financeiro';
import { BillScreen } from '@/features/financeiro/BillScreen';
import type { BillDetail } from '@/features/financeiro/bills';
import { FinancialScreen } from '@/features/financeiro/FinancialScreen';
import { openFile, shareFile } from '@/lib/files';

jest.mock('@/lib/files', () => ({
  ...jest.requireActual('@/lib/files'),
  openFile: jest.fn(async () => undefined),
  shareFile: jest.fn(async () => undefined),
}));

const layout = Stack as ComponentType;

beforeEach(freezeToday);
afterEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
  jest.useRealTimers();
});

describe('faturas emitidas', () => {
  const PAID = bill({
    id: 'f-2',
    number: 11,
    client: { id: 'p-rui', name: 'Rui Prado' },
    status: 'PAID',
    paidAt: day('2026-12-15'),
    grossValue: '800',
    netValue: '800.00',
    ...CHARGE,
    chargeStatus: 'RECEIVED',
  });
  const LIST = {
    items: [bill(), PAID],
    count: 2,
    totals: { gross: '3100.00', net: '3000.30', paid: '800.00' },
  };
  const open = (answers: Record<string, unknown> = {}) =>
    openScreen(
      '/financeiro?aba=faturas',
      { _layout: layout, financeiro: FinancialScreen },
      { ...LISTS, 'GET /financial/bills': LIST, ...answers },
      { others: ['financeiro/faturas/[id]'] },
    );
  const lastQuery = () => Object.fromEntries(server.sent('GET /financial/bills').at(-1)!.query);

  test('mostra o mês pela emissão, com líquido, bruto, situação e cobrança', async () => {
    await open();
    expect(await screen.findByText('Marina Duarte')).toBeTruthy();
    expect(screen.getByText('2 faturas · R$ 3.000,30 líquido · R$ 800,00 pago')).toBeTruthy();
    expect(screen.getByText('bruto R$ 2.300,00')).toBeTruthy();
    expect(screen.getByText('vence em 28/12/2026')).toBeTruthy();
    expect(screen.getByText('paga em 15/12/2026')).toBeTruthy();
    expect(screen.getByText('Cobrança: Recebida')).toBeTruthy();
    // Quando o líquido é igual ao bruto, o bruto não se repete, mesmo escrito de outro jeito pela API.
    expect(screen.queryByText('bruto R$ 800,00')).toBeNull();
    expect(lastQuery()).toEqual({ month: '2026-12' });
    // As faturas são geradas no web: aqui não há "+" nem botão sem função.
    expect(screen.queryByLabelText(/^Adicionar/)).toBeNull();
    await fireEvent.press(screen.getByLabelText(/^Fatura nº 12, Marina Duarte/));
    expect(screen).toHavePathname('/financeiro/faturas/f-1');
    expect(server.missing).toEqual([]);
  });

  test('pesquisa por parte do nome, sem acento, ou pelo número exato', async () => {
    await open();
    await screen.findByText('Marina Duarte');
    const search = async (term: string) => {
      await fireEvent.changeText(screen.getByLabelText('Pesquisar faturas'), term);
      await fireEvent(screen.getByLabelText('Pesquisar faturas'), 'submitEditing');
    };
    await search('RUI');
    await waitFor(() => expect(screen.queryByText('Marina Duarte')).toBeNull());
    expect(screen.getByText('Rui Prado')).toBeTruthy();
    await search('12');
    expect(await screen.findByText('Marina Duarte')).toBeTruthy();
    expect(screen.queryByText('Rui Prado')).toBeNull();
    await search('1');
    expect(await screen.findByText('Nenhuma fatura encontrada')).toBeTruthy();
    expect(server.sent('GET /financial/bills')).toHaveLength(1);
  });

  test('filtra a situação no servidor e troca de mês', async () => {
    await open();
    await screen.findByText('Marina Duarte');
    await fireEvent.press(screen.getByLabelText('Filtrar'));
    await fireEvent.press(await screen.findByLabelText('Situação'));
    await fireEvent.press(await screen.findByText('Vencida'));
    await fireEvent.press(screen.getByText('Aplicar'));
    await waitFor(() => expect(lastQuery()).toEqual({ month: '2026-12', status: 'OVERDUE' }));
    expect(screen.getByText('Situação: Vencida')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Mês anterior'));
    await waitFor(() => expect(lastQuery()).toEqual({ month: '2026-11', status: 'OVERDUE' }));
  });

  test('mês sem faturas e falha ao carregar', async () => {
    await open({
      'GET /financial/bills': { items: [], count: 0, totals: { gross: '0', net: '0', paid: '0' } },
    });
    expect(await screen.findByText('Nenhuma fatura emitida neste mês')).toBeTruthy();
    server.on({ 'GET /financial/bills': new Refusal(422, 'ERRO', 'Mês inválido') });
    await fireEvent.press(screen.getByLabelText('Próximo mês'));
    expect(await screen.findByText('Mês inválido')).toBeTruthy();
    server.on({ 'GET /financial/bills': LIST });
    await fireEvent.press(screen.getByText('Tentar novamente'));
    expect(await screen.findByText('Rui Prado')).toBeTruthy();
  });
});

describe('fatura', () => {
  const open = (record: BillDetail | Refusal, answers: Record<string, unknown> = {}, options = {}) =>
    openScreen(
      '/financeiro/faturas/f-1',
      { _layout: layout, 'financeiro/faturas/[id]': BillScreen },
      { ...LISTS, 'GET /financial/bills/f-1': record, ...answers },
      { others: ['contatos/[id]'], ...options },
    );
  /** Depois do envio, o servidor passa a devolver a fatura mudada. */
  const becomes = (next: BillDetail) => () => {
    server.on({ 'GET /financial/bills/f-1': next });
    return next;
  };
  /** Abre o "…", escolhe a opção, se houver uma, e devolve as que estavam nele. */
  const chooseMore = async (...label: string[]) => {
    chooseFromMenus(...label);
    await fireEvent.press(screen.getByLabelText('Mais ações'));
    return openedMenus.at(-1)?.options;
  };

  test('mostra itens, retenções aplicadas e os números do servidor', async () => {
    await open(bill({ notes: 'Pagamento por Pix.' }));
    expect(await screen.findAllByText('R$ 2.200,30')).toHaveLength(2);
    expect(screen.getByText('Honorários iniciais')).toBeTruthy();
    expect(screen.getByText('Marina Duarte x Banco Exemplo')).toBeTruthy();
    expect(screen.getByText('Honorário · 10/12/2026')).toBeTruthy();
    expect(screen.getByText('Despesa · 03/12/2026')).toBeTruthy();
    expect(screen.getByText('Retenção PCC (4,65%)')).toBeTruthy();
    expect(screen.getByText('− R$ 99,70')).toBeTruthy();
    expect(screen.queryByText(/IRRF/)).toBeNull();
    expect(screen.getByText('Pagamento por Pix.')).toBeTruthy();
    // A conta não emite cobranças: nada é oferecido.
    expect(screen.queryByText('Emitir boleto/Pix')).toBeNull();
    expect(server.missing).toEqual([]);
  });

  test('abre e compartilha o PDF nos dois formatos do web', async () => {
    await open(bill());
    await fireEvent.press(await screen.findByText('Abrir PDF'));
    const pdf = { path: '/financial/bills/f-1/pdf', name: 'fatura-12.pdf', title: 'Fatura nº 12' };
    expect(openFile).toHaveBeenCalledWith({ ...pdf, query: { layout: 'grouped' } });
    await chooseMore('Compartilhar PDF');
    expect(shareFile).toHaveBeenCalledWith({ ...pdf, query: { layout: 'grouped' } });
    await chooseMore('PDF separado por tipo');
    expect(openFile).toHaveBeenLastCalledWith({ ...pdf, query: { layout: 'separated' } });
  });

  test('marca como paga na data e na conta', async () => {
    await open(bill(), {
      'POST /financial/bills/f-1/mark-paid': becomes(bill({ status: 'PAID', paidAt: day('2026-12-22') })),
    });
    await fireEvent.press(await screen.findByText('Marcar como paga'));
    expect(await screen.findByText('Marcar a fatura nº 12 como paga')).toBeTruthy();
    await fireEvent.press(screen.getAllByText('Marcar como paga').at(-1)!);
    expect(await screen.findByText('Fatura marcada como paga.')).toBeTruthy();
    expect(server.sent('POST /financial/bills/f-1/mark-paid')[0].body).toEqual({
      date: '2026-12-22',
      accountId: 'a-caixa',
    });
    expect(await screen.findByText('Paga')).toBeTruthy();
  });

  test('desfaz o pagamento, depois de perguntar', async () => {
    const asked = answerAlert('Desfazer pagamento');
    await open(bill({ status: 'PAID', paidAt: day('2026-12-20') }), {
      'POST /financial/bills/f-1/reopen': becomes(bill()),
    });
    await screen.findByText('Paga');
    expect(await chooseMore('Desfazer pagamento')).toEqual([
      'Compartilhar PDF',
      'PDF separado por tipo',
      'Desfazer pagamento',
    ]);
    expect(await screen.findByText('Pagamento desfeito.')).toBeTruthy();
    expect(asked[0]).toContain('Desfazer pagamento da fatura nº 12?');
  });

  test('cancela a fatura, e os itens saem dela', async () => {
    answerAlert('Cancelar fatura');
    await open(bill(), {
      'POST /financial/bills/f-1/cancel': becomes(bill({ status: 'CANCELED', honoraries: [], expenses: [] })),
    });
    await screen.findByText('Em aberto');
    await chooseMore('Cancelar fatura');
    expect(await screen.findByText('Fatura cancelada. Os itens voltaram para "A faturar".')).toBeTruthy();
    expect(await screen.findByText('Os itens desta fatura foram devolvidos para A faturar')).toBeTruthy();
    expect(screen.queryByText('Marcar como paga')).toBeNull();
  });

  test('com cobrança em aberto, a baixa e o cancelamento esperam por ela', async () => {
    await open(bill({ ...CHARGE }));
    expect(
      await screen.findByText(
        'Esta fatura tem uma cobrança em aberto. Ela será baixada quando o pagamento for confirmado.',
      ),
    ).toBeTruthy();
    expect(screen.queryByText('Marcar como paga')).toBeNull();
    expect(await chooseMore()).toEqual(['Compartilhar PDF', 'PDF separado por tipo']);
    expect(screen.getByLabelText('Copiar linha digitável')).toBeTruthy();
  });

  test('emite boleto e Pix quando a conta permite', async () => {
    const account = { id: 'a-banco', name: 'Banco Exemplo', chargeEnabled: true };
    await open(bill({ entry: { id: 'l-9', accountId: 'a-banco', account } }), {
      'POST /financial/bills/f-1/charge': {},
    });
    await fireEvent.press(await screen.findByText('Emitir boleto/Pix'));
    expect(await screen.findByText('Cobrança emitida.')).toBeTruthy();
    expect(server.sent('POST /financial/bills/f-1/charge')[0].body).toEqual({ billingType: 'UNDEFINED' });
  });

  test('em escritório só para consulta sobra o PDF', async () => {
    await open(bill(), {}, { me: person({ tenant: { readOnly: true } }) });
    expect(await screen.findByText('Abrir PDF')).toBeTruthy();
    expect(screen.queryByText('Marcar como paga')).toBeNull();
    expect(await chooseMore()).toEqual(['Compartilhar PDF', 'PDF separado por tipo']);
  });

  test('recurso que o escritório não tem', async () => {
    await open(new Refusal(403, 'FEATURE_DISABLED', 'Esta função não está incluída no plano do escritório.'));
    expect(await screen.findByText('Sem acesso')).toBeTruthy();
    expect(screen.getByText('Esta função não está disponível para o seu escritório.')).toBeTruthy();
  });
});
