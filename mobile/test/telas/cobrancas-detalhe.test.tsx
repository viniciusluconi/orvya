import * as Clipboard from 'expo-clipboard';
import { Stack } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { Share } from 'react-native';
import { charge, CHARGE_ACCOUNTS, chargesPage, detail, DISPUTED, PAID } from '../dados/cobrancas';
import { answerAlert, day, entry, freezeToday, page } from '../dados/financeiro';
import {
  fireEvent,
  openScreen,
  person,
  Refusal,
  screen,
  server,
  waitFor,
  type ServerRequest,
} from '../telas';
import { ChargeScreen } from '@/features/cobrancas/ChargeScreen';
import type { Charge } from '@/features/cobrancas/types';
import * as files from '@/lib/files';

jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));
jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn(async () => ({ type: 'opened' })) }));

const open = (path: string, answers: Record<string, unknown> = {}, options = {}) =>
  openScreen(
    path,
    { _layout: Stack, 'cobrancas/[id]': ChargeScreen },
    { ...CHARGE_ACCOUNTS, 'GET /financial/entries': page([]), ...answers },
    {
      others: ['inicio', 'contatos/[id]', 'financeiro/lancamentos/[id]', 'financeiro/faturas/[id]'],
      ...options,
    },
  );
const READ_ONLY = { me: person({ tenant: { readOnly: true } }) };
const press = async (label: string) => fireEvent.press(await screen.findByLabelText(label));
const copied = () => (Clipboard.setStringAsync as jest.Mock).mock.calls.map(([text]) => text);
/** Escolhe um dia do calendário e salva. */
const pickDay = async (dayLabel: RegExp, saveLabel: string) => {
  await fireEvent.press((await screen.findAllByLabelText(dayLabel))[0]);
  await press(saveLabel);
};

beforeEach(() => {
  freezeToday();
  jest.clearAllMocks();
});
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe('conta com consulta por cobrança', () => {
  const PATH = '/cobrancas/501?conta=a-2';
  const DETAIL = { 'GET /financial/charges/501/detail': detail() };

  test('mostra a cobrança, o pagador e o histórico, sem o nome do serviço nem termos técnicos', async () => {
    await open(PATH, DETAIL);
    expect(await screen.findByText('R$ 1.250,00')).toBeTruthy();
    expect(screen.getByText('Aguardando pagamento')).toBeTruthy();
    expect(screen.getByText('Vence em 27/12/2026')).toBeTruthy();
    expect(screen.getByText('390.533.447-05')).toBeTruthy();
    expect(screen.getByText('Boleto Bancário')).toBeTruthy();
    expect(screen.getByText('501')).toBeTruthy();
    expect(screen.getByText('Cobrança criada')).toBeTruthy();
    expect(screen.getByText('Cobrança enviada por e-mail pelo serviço de cobrança')).toBeTruthy();
    expect(screen.getByText('20/12/2026 - 15:16')).toBeTruthy();
    expect(screen.queryByText(/notificação/i)).toBeNull();
    expect(screen.queryByText(/asaas|ef[ií](?!c)/i)).toBeNull();
    // Um item só repete o valor e a descrição.
    expect(screen.queryByText('Itens de cobrança')).toBeNull();
    expect(server.missing).toEqual([]);
  });

  test('segunda via: compartilha, copia o link, abre o boleto e a página', async () => {
    await open(PATH, DETAIL);
    const share = jest
      .spyOn(Share, 'share')
      .mockResolvedValue({ action: 'sharedAction', activityType: undefined });
    const openFile = jest.spyOn(files, 'openFile').mockResolvedValue();
    await press('Compartilhar cobrança');
    expect(share).toHaveBeenCalledWith({
      message: expect.stringMatching(/^Olá! Segue o link para pagamento/),
    });
    await press('Copiar link de pagamento');
    expect(await screen.findByText('Link copiado.')).toBeTruthy();
    expect(copied()).toEqual(['https://pagar.exemplo.com.br/i/1']);
    await press('Abrir boleto');
    expect(openFile).toHaveBeenCalledWith({
      path: '/financial/charges/boletos',
      query: { accountId: 'a-2', ids: '501' },
      name: 'boleto.pdf',
    });
    await press('Abrir página de pagamento');
    expect(WebBrowser.openBrowserAsync).toHaveBeenCalledWith('https://pagar.exemplo.com.br/i/1');
    // Uma cobrança avulsa não tem os códigos: a API só os guarda no lançamento.
    expect(screen.queryByLabelText('Copiar código PIX')).toBeNull();
    expect(server.sent('GET /financial/entries')).toEqual([]);
  });

  test('o boleto que não sai mostra o motivo sem citar o serviço', async () => {
    await open(PATH, {
      ...DETAIL,
      'GET /financial/charges/boletos': new Refusal(502, 'UPSTREAM_ERROR', 'Asaas fora do ar.'),
    });
    await press('Abrir boleto');
    expect(
      await screen.findByText('O serviço de cobrança não respondeu agora. Tente novamente em instantes.'),
    ).toBeTruthy();
  });

  test('gerada por lançamento: copia o PIX e a linha digitável e leva ao lançamento', async () => {
    await open(PATH, {
      'GET /financial/charges/501/detail': detail({ origin: 'entry' }),
      'GET /financial/entries': page([
        entry({ id: 'l-2', chargeExternalId: '999', pixPayload: 'outro' }),
        entry({
          id: 'l-1',
          dueDate: day('2026-12-27'),
          chargeExternalId: '501',
          pixPayload: '000201pix',
          identificationField: '23793.38128',
        }),
      ]),
    });
    await press('Copiar código PIX');
    expect(await screen.findByText('Código PIX copiado.')).toBeTruthy();
    await press('Copiar linha digitável');
    expect(await screen.findByText('Linha digitável copiada.')).toBeTruthy();
    expect(copied()).toEqual(['000201pix', '23793.38128']);
    expect(screen.getByText('Gerada por lançamento')).toBeTruthy();
    expect(Object.fromEntries(server.sent('GET /financial/entries')[0].query)).toEqual({
      accountId: 'a-2',
      direction: 'IN',
      q: 'Marina Duarte',
      limit: '200',
    });
    await press('Abrir o lançamento');
    expect(screen).toHavePathname('/financeiro/lancamentos/l-1');
  });

  test('gerada por fatura leva à fatura; com o vencimento alterado, os códigos antigos não aparecem', async () => {
    await open(PATH, {
      'GET /financial/charges/501/detail': detail({ origin: 'bill' }),
      'GET /financial/entries': page([
        entry({
          dueDate: day('2026-12-22'),
          billId: 'f-9',
          chargeExternalId: '501',
          pixPayload: 'antigo',
          identificationField: 'antiga',
        }),
      ]),
    });
    await screen.findByLabelText('Abrir a fatura');
    expect(screen.queryByLabelText('Copiar código PIX')).toBeNull();
    expect(screen.queryByLabelText('Copiar linha digitável')).toBeNull();
    await press('Abrir a fatura');
    expect(screen).toHavePathname('/financeiro/faturas/f-9');
  });

  test('altera o vencimento para um dia depois de hoje', async () => {
    let dueDate = '2026-12-27';
    await open(PATH, {
      'GET /financial/charges/501/detail': () => detail({ dueDate }),
      'POST /financial/charges/501/due-date': ({ body }: ServerRequest) => {
        ({ dueDate } = body as { dueDate: string });
        return detail({ dueDate });
      },
    });
    await press('Alterar vencimento');
    expect(
      await screen.findByText('Vencimento atual: 27/12/2026. A nova data deve ser posterior a hoje.'),
    ).toBeTruthy();
    expect(
      screen.getAllByLabelText(/^terça-feira, 22 de dezembro/)[0].props.accessibilityState,
    ).toMatchObject({
      disabled: true,
    });
    await pickDay(/30 de dezembro/, 'Salvar para 30/12/2026');
    expect(await screen.findByText('Vencimento alterado.')).toBeTruthy();
    expect(server.sent('POST /financial/charges/501/due-date')[0].body).toEqual({
      accountId: 'a-2',
      dueDate: '2026-12-30',
    });
    expect(await screen.findByText('Vence em 30/12/2026')).toBeTruthy();
  });

  test('marca como paga depois de perguntar, sem prometer movimentar dinheiro', async () => {
    let paid = false;
    await open(PATH, {
      'GET /financial/charges/501/detail': () =>
        paid
          ? detail({
              status: 'RECEIVED_IN_CASH',
              group: 'RECEIVED',
              paymentDate: '2026-12-22',
              printable: false,
            })
          : detail(),
      'POST /financial/charges/501/settle': () => {
        paid = true;
        return {};
      },
    });
    const asked = answerAlert('Marcar como paga');
    await press('Marcar como paga');
    expect(await screen.findByText('Cobrança marcada como paga.')).toBeTruthy();
    expect(asked).toEqual([
      'Marcar como paga? A cobrança fica marcada como paga. Nenhum valor é movimentado na conta.',
    ]);
    expect(await screen.findByText('Paga em 22/12/2026')).toBeTruthy();
    // Paga: nada mais a cobrar, alterar ou cancelar.
    for (const label of ['Compartilhar cobrança', 'Alterar vencimento', 'Cancelar cobrança', 'Abrir boleto'])
      expect(screen.queryByLabelText(label)).toBeNull();
  });

  test('envia por e-mail ao endereço conferido e registra anotação', async () => {
    await open(PATH, {
      ...DETAIL,
      'POST /financial/charges/501/resend': { sent: true },
      'POST /financial/charges/501/notes': detail(),
    });
    await press('Enviar por e-mail');
    const email = await screen.findByLabelText('E-mail do destinatário');
    expect(email.props.value).toBe('marina@exemplo.com.br');
    await fireEvent.changeText(email, 'marina@');
    await press('Enviar');
    expect(await screen.findByText('E-mail inválido.')).toBeTruthy();
    await fireEvent.changeText(email, 'financeiro@exemplo.com.br');
    await press('Enviar');
    expect(await screen.findByText('E-mail enviado.')).toBeTruthy();
    expect(server.sent('POST /financial/charges/501/resend')[0].body).toEqual({
      accountId: 'a-2',
      email: 'financeiro@exemplo.com.br',
    });
    await press('Adicionar anotação');
    await fireEvent.changeText(await screen.findByLabelText('Anotação'), ' Ligar na sexta. ');
    await press('Salvar anotação');
    expect(await screen.findByText('Anotação registrada.')).toBeTruthy();
    expect(server.sent('POST /financial/charges/501/notes')[0].body).toEqual({
      accountId: 'a-2',
      description: 'Ligar na sexta.',
    });
  });

  test('fechar a folha com uma anotação escrita pergunta antes', async () => {
    await open(PATH, DETAIL);
    await press('Adicionar anotação');
    await fireEvent.changeText(await screen.findByLabelText('Anotação'), 'Ligar na sexta.');
    const asked = answerAlert('Continuar editando');
    await fireEvent.press(screen.getAllByLabelText('Fechar')[0]);
    expect(asked[0]).toMatch(/^Descartar alterações\?/);
    expect(screen.getByLabelText('Anotação').props.value).toBe('Ligar na sexta.');
    answerAlert('Descartar alterações');
    await fireEvent.press(screen.getAllByLabelText('Fechar')[0]);
    await waitFor(() => expect(screen.queryByLabelText('Anotação')).toBeNull());
  });

  test('cancelar pergunta, cancela e sai da tela; a recusa fica nela', async () => {
    await open(PATH, {
      'GET /financial/charges/501/detail': detail({ origin: 'entry' }),
      'DELETE /financial/charges/501': new Refusal(
        409,
        'CHARGE_ALREADY_PAID',
        'A cobrança já foi paga e não pode ser removida.',
      ),
    });
    const asked = answerAlert('Cancelar cobrança');
    await press('Cancelar cobrança');
    expect(await screen.findByText('A cobrança já foi paga e não pode ser removida.')).toBeTruthy();
    expect(asked[0]).toMatch(/O lançamento de origem deixa de ter boleto\.$/);
    expect(screen).toHavePathname('/cobrancas/501');
    server.on({ 'DELETE /financial/charges/501': undefined });
    await press('Cancelar cobrança');
    await waitFor(() => expect(screen).toHavePathname('/inicio'));
  });

  test('só para consulta: a segunda via continua, sem nada que altere', async () => {
    await open(PATH, DETAIL, READ_ONLY);
    expect(await screen.findByLabelText('Compartilhar cobrança')).toBeTruthy();
    expect(screen.getByLabelText('Copiar link de pagamento')).toBeTruthy();
    for (const label of [
      'Enviar por e-mail',
      'Alterar vencimento',
      'Marcar como paga',
      'Adicionar anotação',
      'Cancelar cobrança',
    ])
      expect(screen.queryByLabelText(label)).toBeNull();
  });

  test('link de pagamento de cartão não vai por e-mail', async () => {
    await open(PATH, {
      'GET /financial/charges/501/detail': detail({ billingType: 'CREDIT_CARD', printable: false }),
    });
    expect(await screen.findByLabelText('Marcar como paga')).toBeTruthy();
    expect(screen.queryByLabelText('Enviar por e-mail')).toBeNull();
    expect(screen.queryByLabelText('Abrir boleto')).toBeNull();
  });

  test('cobrança contestada não oferece o link antigo', async () => {
    await open(PATH, { 'GET /financial/charges/501/detail': detail({ ...DISPUTED, id: '501' }) });
    expect(await screen.findByText('Contestada pelo cliente')).toBeTruthy();
    expect(screen.queryByLabelText('Compartilhar cobrança')).toBeNull();
    expect(screen.queryByLabelText('Abrir página de pagamento')).toBeNull();
  });
});

describe('conta que só tem a listagem', () => {
  const PATH = '/cobrancas/pay_1?conta=a-1';
  const list = (find: () => Charge[]) => ({ 'GET /financial/charges': () => chargesPage(find()) });

  test('acha a cobrança na listagem e não oferece o que a conta não tem', async () => {
    await open(
      PATH,
      list(() => [PAID, charge()]),
    );
    expect(await screen.findByText('R$ 1.250,00')).toBeTruthy();
    expect(screen.getByText('Valor líquido')).toBeTruthy();
    expect(screen.getByText('R$ 1.248,01')).toBeTruthy();
    expect(screen.getByLabelText('Alterar vencimento')).toBeTruthy();
    for (const label of ['Marcar como paga', 'Enviar por e-mail', 'Adicionar anotação'])
      expect(screen.queryByLabelText(label)).toBeNull();
    // O código interno desta conta não diz nada à pessoa.
    expect(screen.queryByText('pay_1')).toBeNull();
    await press('Abrir o contato');
    expect(screen).toHavePathname('/contatos/p-marina');
    expect(server.missing).toEqual([]);
  });

  test('percorre as páginas até achar', async () => {
    await open(PATH, {
      'GET /financial/charges': ({ query }: ServerRequest) =>
        query.get('page') === '2'
          ? chargesPage([charge()], { total: 150 })
          : chargesPage([PAID], { total: 150 }),
    });
    expect(await screen.findByText('Vence em 27/12/2026')).toBeTruthy();
    expect(server.sent('GET /financial/charges').map(({ query }) => query.get('page'))).toEqual(['1', '2']);
  });

  test('uma cobrança que não existe mais', async () => {
    await open(
      PATH,
      list(() => []),
    );
    expect(await screen.findByText('Registro não encontrado')).toBeTruthy();
  });

  test('altera o vencimento mandando a cobrança inteira, e a acha no vencimento novo', async () => {
    let current = charge();
    await open(PATH, {
      'GET /financial/charges': ({ query }: ServerRequest) =>
        chargesPage(!query.get('from') || query.get('from') === current.dueDate ? [current] : []),
      'PUT /financial/charges/pay_1': ({ body }: ServerRequest) =>
        (current = charge({ dueDate: (body as { dueDate: string }).dueDate })),
    });
    await press('Alterar vencimento');
    await pickDay(/30 de dezembro/, 'Salvar para 30/12/2026');
    expect(await screen.findByText('Vence em 30/12/2026')).toBeTruthy();
    expect(server.sent('PUT /financial/charges/pay_1')[0].body).toEqual({
      accountId: 'a-1',
      dueDate: '2026-12-30',
      billingType: 'BOLETO',
      value: '1250.00',
      description: 'Honorários de dezembro',
      interestPct: 1,
      fine: { type: 'PERCENTAGE', value: 2 },
      discount: { type: 'PERCENTAGE', value: 0, dueDateLimitDays: 0 },
      postalService: false,
    });
    await waitFor(() =>
      expect(Object.fromEntries(server.sent('GET /financial/charges').at(-1)!.query)).toMatchObject({
        from: '2026-12-30',
        to: '2026-12-30',
      }),
    );
  });

  test('a cobrança de um lançamento não muda por aqui', async () => {
    await open(
      PATH,
      list(() => [charge({ origin: 'entry', editable: false })]),
    );
    expect(await screen.findByLabelText('Cancelar cobrança')).toBeTruthy();
    expect(screen.queryByLabelText('Alterar vencimento')).toBeNull();
  });
});

test('sem a conta no endereço, usa a principal', async () => {
  await open('/cobrancas/pay_1', { 'GET /financial/charges': chargesPage([charge()]) });
  expect(await screen.findByText('R$ 1.250,00')).toBeTruthy();
  expect(server.sent('GET /financial/charges')[0].query.get('accountId')).toBe('a-1');
});

test('quem não tem o financeiro não busca nada', async () => {
  await open(
    '/cobrancas/501?conta=a-2',
    {},
    {
      me: person({ membership: { canAccessFinancial: false } as never }),
    },
  );
  expect(await screen.findByText('Acesso restrito')).toBeTruthy();
  expect(server.sent('GET /financial/charges/501/detail')).toEqual([]);
});
