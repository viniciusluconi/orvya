import { Stack } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import * as Clipboard from 'expo-clipboard';
import type { ComponentType } from 'react';
import { Share } from 'react-native';
import { chooseFromMenus, openedMenus } from '../menu';
import { fireEvent, openScreen, person, Refusal, screen, server, waitFor } from '../telas';
import {
  answerAlert,
  BANK,
  CHARGE,
  day,
  entry,
  freezeToday,
  LISTS,
  SETTLED,
  TRANSFER,
} from '../dados/financeiro';
import { EntryScreen } from '@/features/financeiro/EntryScreen';
import type { EntryDetail } from '@/features/financeiro/entries';
import { openFile } from '@/lib/files';

jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));
jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn(async () => ({ type: 'opened' })) }));
jest.mock('@/lib/files', () => ({
  ...jest.requireActual('@/lib/files'),
  openFile: jest.fn(async () => undefined),
}));

const open = (record: EntryDetail | Refusal, answers: Record<string, unknown> = {}, options = {}) =>
  openScreen(
    '/financeiro/lancamentos/l-1',
    { _layout: Stack as ComponentType, 'financeiro/lancamentos/[id]': EntryScreen },
    { ...LISTS, 'GET /financial/entries/l-1': record, ...answers },
    {
      others: [
        'agenda',
        'historico',
        'contatos/[id]',
        'contatos/[id]/editar',
        'processos/[id]',
        'financeiro/faturas/[id]',
        'financeiro/lancamentos/[id]/editar',
      ],
      ...options,
    },
  );

const CHARGING = { id: BANK.id, name: BANK.name, chargeEnabled: true };

beforeEach(freezeToday);
afterEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
  jest.useRealTimers();
});

describe('dados do lançamento', () => {
  test('mostra valor, situação e dados, e leva ao contato e ao processo', async () => {
    await open(
      entry({
        ...SETTLED,
        id: 'l-1',
        matterId: 'm-1',
        matter: { id: 'm-1', title: 'Marina Duarte x Banco Exemplo' },
        recurrenceGroupId: 'serie-1',
      }),
    );
    expect(await screen.findByText('Consulta inicial')).toBeTruthy();
    expect(screen.getByText('R$ 320,50')).toBeTruthy();
    expect(screen.getByText('Recebida')).toBeTruthy();
    expect(screen.getByText('Vencimento 05/12/2026')).toBeTruthy();
    expect(screen.getByText('07/12/2026')).toBeTruthy();
    for (const value of ['Caixa do escritório', 'Honorário', 'Honorários', 'Cível', 'NF 88', 'Mensal'])
      expect(screen.getByText(value)).toBeTruthy();
    await fireEvent.press(screen.getByText('Marina Duarte x Banco Exemplo'));
    expect(screen).toHavePathname('/processos/m-1');
    expect(server.missing).toEqual([]);
  });

  test('transferência: explica e só deixa excluir', async () => {
    chooseFromMenus('Histórico');
    await open({ ...TRANSFER, id: 'l-1' });
    expect(
      await screen.findByText(
        'Transferências são sempre realizadas. Para alterar a transferência, exclua-a e crie outra.',
      ),
    ).toBeTruthy();
    expect(screen.queryByLabelText('Editar')).toBeNull();
    expect(screen.queryByText('Desfazer baixa')).toBeNull();
    await fireEvent.press(screen.getByLabelText('Mais ações'));
    expect(openedMenus).toMatchObject([{ options: ['Histórico', 'Excluir'], destructive: ['Excluir'] }]);
    expect(screen).toHavePathname('/historico');
    expect(screen).toHaveSearchParams({
      registro: 'ENTRY',
      id: 'l-1',
      titulo: 'Reforço de caixa (para Banco Exemplo)',
    });
  });

  test('gerado por fatura: leva à fatura e não oferece excluir', async () => {
    chooseFromMenus();
    await open(entry({ billId: 'f-1', bill: { id: 'f-1', number: 12 } }));
    expect(
      await screen.findByText(
        'Lançamento gerado por uma fatura. A baixa segue as regras da fatura vinculada.',
      ),
    ).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Mais ações'));
    expect(openedMenus.map(({ options }) => options)).toEqual([['Histórico']]);
    await fireEvent.press(screen.getByText('Nº 12'));
    expect(screen).toHavePathname('/financeiro/faturas/f-1');
  });

  test('em escritório só para consulta não há nenhuma alteração', async () => {
    chooseFromMenus();
    await open(entry({ account: CHARGING }), {}, { me: person({ tenant: { readOnly: true } }) });
    expect(await screen.findByText('Honorários de dezembro')).toBeTruthy();
    expect(screen.getByText('Nenhum anexo.')).toBeTruthy();
    for (const action of ['Marcar como recebida', 'Emitir boleto/Pix', 'Adicionar anexo'])
      expect(screen.queryByText(action)).toBeNull();
    expect(screen.queryByLabelText('Editar')).toBeNull();
    await fireEvent.press(screen.getByLabelText('Mais ações'));
    expect(openedMenus.map(({ options }) => options)).toEqual([['Histórico']]);
  });

  test('lançamento que não existe mais e falta de acesso', async () => {
    await open(new Refusal(404, 'NOT_FOUND', 'Lançamento não encontrado.'));
    expect(await screen.findByText('Registro não encontrado')).toBeTruthy();
  });

  test('sem permissão, mostra o motivo do servidor', async () => {
    await open(new Refusal(403, 'FORBIDDEN', 'Você não tem permissão para esta ação.'));
    expect(await screen.findByText('Sem acesso')).toBeTruthy();
    expect(screen.getByText('Você não tem permissão para esta ação.')).toBeTruthy();
  });
});

describe('baixa e exclusão', () => {
  test('dá baixa na data e na conta escolhidas e mostra o resultado', async () => {
    await open(entry(), {
      'POST /financial/entries/l-1/settle': () => {
        const settled = entry({ settled: true, status: 'settled', settledAt: day('2026-12-22') });
        server.on({ 'GET /financial/entries/l-1': settled });
        return settled;
      },
    });
    await fireEvent.press(await screen.findByText('Marcar como recebida'));
    await fireEvent.press(await screen.findByLabelText('Conta'));
    await fireEvent.press(await screen.findByText('Banco Exemplo'));
    await fireEvent.press(screen.getByText('Confirmar recebimento'));
    expect(await screen.findByText('Baixa registrada.')).toBeTruthy();
    expect(await screen.findByText('Desfazer baixa')).toBeTruthy();
    expect(server.sent('POST /financial/entries/l-1/settle')[0].body).toEqual({
      date: '2026-12-22',
      accountId: 'a-banco',
    });
  });

  test('a baixa que outra pessoa deu enquanto a folha estava aberta não é trocada', async () => {
    await open(entry(), { 'POST /financial/entries/l-1/settle': entry() });
    await fireEvent.press(await screen.findByText('Marcar como recebida'));
    const confirm = await screen.findByText('Confirmar recebimento');
    server.on({
      'GET /financial/entries/l-1': entry({
        settled: true,
        status: 'settled',
        settledAt: day('2026-12-10'),
      }),
    });
    await fireEvent.press(confirm);
    expect(await screen.findByText('Este lançamento já foi baixado, com a data de 10/12/2026.')).toBeTruthy();
    expect(server.sent('POST /financial/entries/l-1/settle')).toEqual([]);
    // A folha sai, e a tela mostra a baixa que vale.
    expect(await screen.findByText('Desfazer baixa')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('Confirmar recebimento')).toBeNull());
  });

  test('a baixa que dá certo na segunda tentativa não deixa a falha na tela', async () => {
    await open(entry(), {
      'POST /financial/entries/l-1/settle': new Refusal(503, 'SERVICE_UNAVAILABLE', 'Fora do ar.'),
    });
    await fireEvent.press(await screen.findByText('Marcar como recebida'));
    await fireEvent.press(await screen.findByText('Confirmar recebimento'));
    expect(await screen.findByText(/^O servidor está indisponível/)).toBeTruthy();
    server.on({ 'POST /financial/entries/l-1/settle': entry({ settled: true, status: 'settled' }) });
    await fireEvent.press(screen.getByText('Confirmar recebimento'));
    expect(await screen.findByText('Baixa registrada.')).toBeTruthy();
    expect(screen.queryByText(/^O servidor está indisponível/)).toBeNull();
  });

  test('sem a resposta da baixa, a tela mostra o que ficou gravado, e repetir não grava de novo', async () => {
    await open(entry(), {
      'POST /financial/entries/l-1/settle': () => {
        const settled = entry({ settled: true, status: 'settled', settledAt: day('2026-12-22') });
        server.on({ 'GET /financial/entries/l-1': settled });
        throw new TypeError('Network request failed');
      },
    });
    await fireEvent.press(await screen.findByText('Marcar como recebida'));
    await fireEvent.press(await screen.findByText('Confirmar recebimento'));
    expect(await screen.findByText(/^Sem conexão com o servidor/)).toBeTruthy();
    expect(await screen.findByText('Desfazer baixa')).toBeTruthy();
    await fireEvent.press(screen.getByText('Confirmar recebimento'));
    expect(await screen.findByText('Este lançamento já foi baixado, com a data de 22/12/2026.')).toBeTruthy();
    expect(server.sent('POST /financial/entries/l-1/settle')).toHaveLength(1);
  });

  test('desfazer a baixa pergunta antes', async () => {
    const asked = answerAlert('Desfazer baixa');
    await open(entry({ ...SETTLED, id: 'l-1' }), {
      'POST /financial/entries/l-1/unsettle': () => {
        server.on({ 'GET /financial/entries/l-1': entry() });
        return entry();
      },
    });
    await fireEvent.press(await screen.findByText('Desfazer baixa'));
    expect(await screen.findByText('Baixa desfeita.')).toBeTruthy();
    expect(asked[0]).toContain('O lançamento voltará a ficar em aberto');
    expect(await screen.findByText('Marcar como recebida')).toBeTruthy();
  });

  test('excluir sai da tela; recusado, fica e explica', async () => {
    chooseFromMenus('Excluir', 'Excluir');
    answerAlert('Excluir');
    await open(entry(), {
      'DELETE /financial/entries/l-1': new Refusal(
        409,
        'ENTRY_HAS_PAID_CHARGE',
        'Lançamento com cobrança paga não pode ser excluído.',
      ),
    });
    await fireEvent.press(await screen.findByLabelText('Mais ações'));
    expect(await screen.findByText('Lançamento com cobrança paga não pode ser excluído.')).toBeTruthy();
    expect(screen).toHavePathname('/financeiro/lancamentos/l-1');
    server.on({ 'DELETE /financial/entries/l-1': undefined });
    await fireEvent.press(screen.getByLabelText('Mais ações'));
    await waitFor(() => expect(screen).toHavePathname('/agenda'));
    expect(server.sent('DELETE /financial/entries/l-1')[1].query.get('scope')).toBe('this');
  });
});

describe('cobrança do cliente', () => {
  const charged = (changes: Partial<EntryDetail> = {}) =>
    entry({ accountId: BANK.id, account: CHARGING, ...CHARGE, ...changes });

  test('copia os códigos, compartilha o link e abre o boleto e a página', async () => {
    const share = jest
      .spyOn(Share, 'share')
      .mockResolvedValue({ action: 'sharedAction', activityType: undefined });
    await open(charged());
    expect(await screen.findByText('Aguardando pagamento')).toBeTruthy();
    // Com a cobrança em aberto o servidor recusa a baixa: a tela explica em vez de oferecer.
    expect(screen.queryByText('Marcar como recebida')).toBeNull();
    expect(
      screen.getByText(
        'Este lançamento tem uma cobrança em aberto. Ele será baixado quando o pagamento for confirmado.',
      ),
    ).toBeTruthy();

    await fireEvent.press(screen.getByLabelText('Copiar linha digitável'));
    expect(await screen.findByText('Linha digitável copiada.')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Copiar pix copia e cola'));
    expect(await screen.findByText('Código Pix copiado.')).toBeTruthy();
    expect((Clipboard.setStringAsync as jest.Mock).mock.calls).toEqual([
      [CHARGE.identificationField],
      [CHARGE.pixPayload],
    ]);

    await fireEvent.press(screen.getByText('Compartilhar cobrança'));
    expect(share.mock.calls[0][0]).toEqual({
      // Sem o vencimento: o da cobrança de um lançamento atrasado é outro.
      message: `Olá! Segue o link para pagamento (R$\u00a01.500,00): ${CHARGE.chargeUrl}`,
    });

    await fireEvent.press(screen.getByText('Ver boleto'));
    expect(openFile).toHaveBeenCalledWith(
      expect.objectContaining({
        path: '/financial/charges/boletos',
        query: { accountId: 'a-banco', ids: 'cob-1' },
      }),
    );
    await fireEvent.press(screen.getByText('Abrir página de pagamento'));
    expect(WebBrowser.openBrowserAsync).toHaveBeenCalledWith(CHARGE.chargeUrl);
  });

  test('o Pix vencido não é oferecido, e a página que não abre avisa', async () => {
    await open(charged({ pixExpiresAt: '2026-12-22T02:59:59.000Z' }));
    expect(await screen.findByLabelText('Copiar linha digitável')).toBeTruthy();
    expect(screen.queryByLabelText('Copiar pix copia e cola')).toBeNull();
    (WebBrowser.openBrowserAsync as jest.Mock).mockRejectedValueOnce(new Error('sem navegador'));
    await fireEvent.press(screen.getByText('Abrir página de pagamento'));
    expect(await screen.findByText('Não foi possível abrir a página.')).toBeTruthy();
  });

  test('sem o boleto no servidor, abre o endereço dele', async () => {
    const { ApiError } = jest.requireActual<typeof import('@/lib/errors')>('@/lib/errors');
    (openFile as jest.Mock).mockRejectedValueOnce(new ApiError(422, 'BOLETO_UNAVAILABLE', 'Nenhum boleto.'));
    await open(charged());
    await fireEvent.press(await screen.findByText('Ver boleto'));
    await waitFor(() => expect(WebBrowser.openBrowserAsync).toHaveBeenCalledWith(CHARGE.boletoUrl));
  });

  test('cancela a cobrança e volta a poder dar baixa ou emitir outra', async () => {
    answerAlert('Cancelar cobrança');
    await open(charged(), {
      'DELETE /financial/entries/l-1/charge': () => {
        server.on({ 'GET /financial/entries/l-1': charged({ chargeStatus: 'CANCELED' }) });
      },
      'POST /financial/entries/l-1/charge': {},
    });
    await fireEvent.press(await screen.findByText('Cancelar cobrança'));
    expect(await screen.findByText('Cobrança cancelada.')).toBeTruthy();
    expect(await screen.findByText('Marcar como recebida')).toBeTruthy();
    expect(screen.queryByLabelText('Copiar linha digitável')).toBeNull();
    expect(screen.queryByText('Compartilhar cobrança')).toBeNull();
    await fireEvent.press(screen.getByText('Emitir boleto/Pix'));
    expect(await screen.findByText('Cobrança emitida.')).toBeTruthy();
    expect(server.sent('POST /financial/entries/l-1/charge')[0].body).toEqual({ billingType: 'UNDEFINED' });
  });

  test('só volta a oferecer a emissão depois de mostrar a cobrança nova', async () => {
    let arrive = () => {};
    await open(entry({ accountId: BANK.id, account: CHARGING }), {
      'POST /financial/entries/l-1/charge': () => {
        server.on({
          'GET /financial/entries/l-1': () =>
            new Promise<EntryDetail>((resolve) => (arrive = () => resolve(charged()))),
        });
        return {};
      },
    });
    const issue = await screen.findByLabelText('Emitir boleto/Pix');
    await fireEvent.press(issue);
    await waitFor(() => expect(server.sent('GET /financial/entries/l-1')).toHaveLength(2));
    // A cobrança já existe no servidor, e a tela ainda não sabe: outro toque não pode emitir de novo.
    await fireEvent.press(issue);
    expect(screen.queryByText('Cobrança emitida.')).toBeNull();
    arrive();
    expect(await screen.findByText('Cobrança emitida.')).toBeTruthy();
    expect(screen.getByLabelText('Copiar linha digitável')).toBeTruthy();
    expect(screen.queryByText('Emitir boleto/Pix')).toBeNull();
    expect(server.sent('POST /financial/entries/l-1/charge')).toHaveLength(1);
  });

  test('enquanto a cobrança é emitida, o mesmo valor não pode ser baixado nem alterado', async () => {
    let finish = () => {};
    await open(entry({ accountId: BANK.id, account: CHARGING }), {
      'POST /financial/entries/l-1/charge': () => new Promise((resolve) => (finish = () => resolve({}))),
    });
    await fireEvent.press(await screen.findByLabelText('Emitir boleto/Pix'));
    for (const action of ['Marcar como recebida', 'Editar', 'Mais ações'])
      expect(screen.getByLabelText(action)).toBeDisabled();
    finish();
    await waitFor(() => expect(screen.getByLabelText('Marcar como recebida')).toBeEnabled());
  });

  test('sem CPF ou CNPJ do cliente, leva ao cadastro dele', async () => {
    await open(entry({ accountId: BANK.id, account: CHARGING }), {
      'POST /financial/entries/l-1/charge': new Refusal(
        422,
        'CONTACT_MISSING_DOCUMENT',
        'Informe o CPF/CNPJ de Marina Duarte para emitir a cobrança.',
        { contactId: 'p-marina', contactName: 'Marina Duarte' },
      ),
    });
    await fireEvent.press(await screen.findByText('Emitir boleto/Pix'));
    expect(
      await screen.findByText('Informe o CPF/CNPJ de Marina Duarte para emitir a cobrança.'),
    ).toBeTruthy();
    await fireEvent.press(screen.getByText('Completar cadastro'));
    expect(screen).toHavePathname('/contatos/p-marina/editar');
  });

  test('falha do serviço de cobrança não mostra nomes técnicos', async () => {
    await open(entry({ accountId: BANK.id, account: CHARGING }), {
      'POST /financial/entries/l-1/charge': new Refusal(422, 'ASAAS_ERROR', 'Asaas: customer.phone invalid'),
    });
    await fireEvent.press(await screen.findByText('Emitir boleto/Pix'));
    expect(
      await screen.findByText('O serviço de cobrança não respondeu agora. Tente novamente em instantes.'),
    ).toBeTruthy();
  });

  test('paga pela cobrança: não desfaz a baixa nem mostra códigos', async () => {
    await open(
      charged({ settled: true, status: 'settled', settledAt: day('2026-12-21'), chargeStatus: 'RECEIVED' }),
    );
    expect(await screen.findByText('Abrir página de pagamento')).toBeTruthy();
    expect(screen.queryByText('Desfazer baixa')).toBeNull();
    expect(screen.queryByLabelText('Copiar linha digitável')).toBeNull();
    expect(screen.queryByText('Cancelar cobrança')).toBeNull();
  });
});

describe('anexos', () => {
  const FILE = { id: 'sha-1', index: 0, name: 'recibo.pdf' };

  test('abre pela posição e exclui pela identificação do arquivo', async () => {
    const asked = answerAlert('Excluir mesmo assim');
    await open(entry({ attachments: [FILE] }), {
      'DELETE /financial/entries/l-1/attachments/sha-1': () => {
        server.on({ 'GET /financial/entries/l-1': entry() });
        return entry();
      },
    });
    await fireEvent.press(await screen.findByLabelText('recibo.pdf'));
    expect(openFile).toHaveBeenCalledWith({
      path: '/financial/entries/l-1/attachments/0',
      name: 'recibo.pdf',
    });
    await fireEvent.press(screen.getByLabelText('Excluir recibo.pdf'));
    expect(await screen.findByText('Documento excluído.')).toBeTruthy();
    expect(asked).toEqual(['Excluir documento? O arquivo "recibo.pdf" será excluído do lançamento.']);
    await waitFor(() => expect(screen.queryByText('recibo.pdf')).toBeNull());
  });

  test('lista desatualizada: explica e busca de novo', async () => {
    answerAlert('Excluir mesmo assim');
    await open(entry({ attachments: [FILE] }), {
      'DELETE /financial/entries/l-1/attachments/sha-1': new Refusal(
        409,
        'ATTACHMENTS_CHANGED',
        'Os anexos foram alterados. Atualize a lista e tente novamente.',
      ),
    });
    await fireEvent.press(await screen.findByLabelText('Excluir recibo.pdf'));
    expect(
      await screen.findByText('Os anexos foram alterados. Atualize a lista e tente novamente.'),
    ).toBeTruthy();
    await waitFor(() => expect(server.sent('GET /financial/entries/l-1').length).toBeGreaterThan(1));
  });
});
