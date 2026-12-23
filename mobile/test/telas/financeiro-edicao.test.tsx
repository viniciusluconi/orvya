import { Stack } from 'expo-router';
import type { ComponentType } from 'react';
import { fireEvent, openScreen, Refusal, screen, server, waitFor } from '../telas';
import {
  CHARGE,
  choose,
  day,
  entry,
  freezeToday,
  LISTS,
  RENT,
  save,
  SETTLED,
  SUGGESTIONS,
  TRANSFER,
  typeIn,
} from '../dados/financeiro';
import { EditEntryScreen, NewEntryScreen } from '@/features/financeiro/EntryFormScreens';
import type { EntryDetail } from '@/features/financeiro/entries';
import { EntryScreen } from '@/features/financeiro/EntryScreen';

const layout = Stack as ComponentType;
const OTHERS = { others: ['inicio'] };

beforeEach(freezeToday);
afterEach(() => jest.useRealTimers());

describe('edição', () => {
  const openEdit = (record: EntryDetail, answers: Record<string, unknown> = {}) =>
    openScreen(
      `/financeiro/lancamentos/${record.id}/editar`,
      { _layout: layout, 'financeiro/lancamentos/[id]/editar': EditEntryScreen },
      {
        ...LISTS,
        ...SUGGESTIONS,
        [`GET /financial/entries/${record.id}`]: record,
        [`PUT /financial/entries/${record.id}`]: record,
        ...answers,
      },
      OTHERS,
    );
  const sent = (id = 'l-1') => server.sent(`PUT /financial/entries/${id}`)[0]?.body;

  test('envia só o que mudou', async () => {
    await openEdit(entry());
    await screen.findByLabelText('Valor');
    expect(screen.getByLabelText('Valor').props.value).toBe('1.500,00');
    await typeIn('Descrição', 'Honorários de dezembro, revisados');
    await save();
    expect(await screen.findByText('O lançamento foi alterado.')).toBeTruthy();
    expect(sent()).toEqual({ description: 'Honorários de dezembro, revisados', scope: 'this' });
  });

  test('ao fechar, o lançamento por baixo já aparece alterado', async () => {
    await openScreen(
      '/financeiro/lancamentos/l-1',
      {
        _layout: layout,
        'financeiro/lancamentos/[id]': EntryScreen,
        'financeiro/lancamentos/[id]/editar': EditEntryScreen,
      },
      {
        ...LISTS,
        'GET /financial/entries/l-1': entry(),
        'PUT /financial/entries/l-1': () => {
          // A nova busca nem chega: quem mostra a mudança é a resposta da gravação.
          server.on({ 'GET /financial/entries/l-1': () => new Promise(() => {}) });
          return entry({ description: 'Honorários revisados' });
        },
      },
      OTHERS,
    );
    await fireEvent.press(await screen.findByLabelText('Editar'));
    await screen.findByLabelText('Valor');
    await typeIn('Descrição', 'Honorários revisados');
    await save();
    expect(await screen.findByText('O lançamento foi alterado.')).toBeTruthy();
    expect(screen).toHavePathname('/financeiro/lancamentos/l-1');
    expect(await screen.findByText('Honorários revisados')).toBeTruthy();
    expect(screen.queryByText('Honorários de dezembro')).toBeNull();
  });

  test('sem nenhuma mudança, fecha sem enviar', async () => {
    await openEdit(entry());
    await screen.findByLabelText('Valor');
    await save();
    await waitFor(() => expect(screen).toHavePathname('/inicio'));
    expect(sent()).toBeUndefined();
  });

  test('o processo que a pessoa não pode ver continua ligado', async () => {
    await openEdit(entry({ matterId: 'm-oculto', matter: null }));
    expect(await screen.findByText('Processo restrito')).toBeTruthy();
    await typeIn('Descrição', 'Outra descrição');
    await save();
    await waitFor(() => expect(sent()).toEqual({ description: 'Outra descrição', scope: 'this' }));
  });

  test('campo apagado não passa', async () => {
    await openEdit(entry());
    await screen.findByLabelText('Valor');
    await typeIn('Valor', '');
    await fireEvent.press(screen.getByLabelText('Limpar Recebida de'));
    await save();
    expect(await screen.findByText('Valor, Recebida de')).toBeTruthy();
    expect(screen.getAllByText('Obrigatório')).toHaveLength(2);
    expect(sent()).toBeUndefined();
  });

  test('desmarcar a baixa e mudar só a data dela', async () => {
    await openEdit({ ...SETTLED, id: 'l-1' });
    await screen.findByLabelText('Recebida em');
    await fireEvent.press(screen.getByLabelText('Recebida em'));
    await fireEvent.press(await screen.findByTestId('day-2026-12-08'));
    await save();
    await waitFor(() => expect(sent()).toEqual({ settledAt: '2026-12-08', scope: 'this' }));
  });

  test('na série mensal, pergunta se vale para os próximos', async () => {
    await openEdit(RENT);
    await screen.findByLabelText('Valor');
    await typeIn('Valor', '2600,00');
    await fireEvent.press(screen.getByLabelText('Este e os próximos em aberto'));
    await save();
    await waitFor(() => expect(sent('l-3')).toEqual({ value: '2600.00', scope: 'following' }));
  });

  test('sem mudar nada neste, os próximos em aberto recebem o que ele tem', async () => {
    await openEdit({ ...RENT, matterId: 'm-oculto', matter: null });
    await screen.findByLabelText('Valor');
    await fireEvent.press(screen.getByLabelText('Este e os próximos em aberto'));
    await save();
    // A baixa e o vencimento são de cada um, e o processo que a pessoa não pode ver não vai.
    await waitFor(() =>
      expect(sent('l-3')).toEqual({
        kind: 'STANDALONE',
        counterpartId: 'p-imobiliaria',
        description: 'Aluguel do escritório',
        value: '2500',
        documentNumber: null,
        categoryId: 'k-aluguel',
        costCenterId: null,
        accountId: 'a-caixa',
        scope: 'following',
      }),
    );
  });

  test('com cobrança em aberto, trava o que o servidor não deixa mudar', async () => {
    await openEdit(entry({ ...CHARGE }));
    expect(await screen.findByText(/^Este lançamento tem uma cobrança em aberto/)).toBeTruthy();
    expect(screen.getByLabelText('Valor').props.editable).toBe(false);
    for (const label of ['Recebida de, obrigatório', 'A receber em, obrigatório', 'Conta, obrigatório'])
      expect(screen.getByLabelText(label)).toBeDisabled();
    expect(screen.queryByLabelText('Situação')).toBeNull();
    expect(screen.getByLabelText('Descrição').props.editable).toBe(true);
  });

  test('gerado por fatura: valor, contato e tipo seguem a fatura', async () => {
    await openEdit(entry({ billId: 'f-1', bill: { id: 'f-1', number: 12 } }));
    expect(
      await screen.findByText('Lançamento gerado pela fatura nº 12. Valor e contato seguem a fatura.'),
    ).toBeTruthy();
    expect(screen.getByLabelText('Valor').props.editable).toBe(false);
    expect(screen.getByLabelText('Recebida de, obrigatório')).toBeDisabled();
    expect(screen.getByLabelText('Honorário')).toBeDisabled();
    expect(screen.getByLabelText('A receber em, obrigatório')).toBeEnabled();
  });

  test('a recusa por cobrança em aberto explica sem nomes técnicos', async () => {
    await openEdit(entry(), {
      'PUT /financial/entries/l-1': new Refusal(
        409,
        'ENTRY_HAS_CHARGE',
        'Há lançamentos futuros com cobrança ativa ou gerados por fatura. Cancele as cobranças ou altere somente este lançamento.',
      ),
    });
    await screen.findByLabelText('Valor');
    await typeIn('Valor', '10,00');
    await save();
    expect(await screen.findByText(/^Há lançamentos futuros com cobrança em aberto/)).toBeTruthy();
  });

  test('transferência não abre para edição', async () => {
    await openEdit({ ...TRANSFER, dueDate: day('2026-12-22') });
    expect(await screen.findByText('Transferências não podem ser editadas')).toBeTruthy();
    expect(screen.queryByText('Salvar')).toBeNull();
    // A folha continua com por onde sair.
    await fireEvent.press(screen.getByText('Cancelar'));
    expect(screen).toHavePathname('/inicio');
  });
});

describe('transferência', () => {
  const openTransfer = (answers: Record<string, unknown> = {}) =>
    openScreen(
      '/financeiro/lancamentos/novo?tipo=transferencia',
      { _layout: layout, 'financeiro/lancamentos/novo': NewEntryScreen },
      { ...LISTS, ...answers },
      OTHERS,
    );
  const fill = async () => {
    await choose('Conta de origem, obrigatório', 'Caixa do escritório');
    await choose('Conta de destino, obrigatório', 'Banco Exemplo');
    await typeIn('Valor', '400,00');
    await typeIn('Descrição', 'Reforço de caixa');
  };

  test('registra entre as contas, com a própria pessoa como responsável', async () => {
    await openTransfer({ 'POST /financial/transfers': {} });
    await screen.findByLabelText('Conta de origem, obrigatório');
    expect(screen.getByText('Carla Mendes (eu)')).toBeTruthy();
    await fill();
    await fireEvent.press(screen.getByText('Confirmar'));
    expect(await screen.findByText('A transferência foi registrada.')).toBeTruthy();
    expect(server.sent('POST /financial/transfers')[0].body).toEqual({
      fromAccountId: 'a-caixa',
      toAccountId: 'a-banco',
      date: '2026-12-22',
      value: '400.00',
      documentNumber: null,
      description: 'Reforço de caixa',
      responsibleId: 'u-carla',
    });
    await waitFor(() => expect(screen).toHavePathname('/inicio'));
  });

  test('origem e destino precisam ser diferentes', async () => {
    await openTransfer();
    await screen.findByLabelText('Conta de origem, obrigatório');
    await fill();
    await choose('Conta de destino, obrigatório', 'Caixa do escritório');
    await fireEvent.press(screen.getByText('Confirmar'));
    expect(await screen.findByText('A conta de destino deve ser diferente da conta de origem')).toBeTruthy();
    expect(server.sent('POST /financial/transfers')).toEqual([]);
  });

  test('salvar e adicionar outra mantém as contas e limpa o resto', async () => {
    await openTransfer({ 'POST /financial/transfers': {} });
    await screen.findByLabelText('Conta de origem, obrigatório');
    await fill();
    await fireEvent.press(screen.getByText('Salvar e adicionar outra'));
    expect(await screen.findByText('A transferência foi registrada.')).toBeTruthy();
    expect(screen).toHavePathname('/financeiro/lancamentos/novo');
    expect(screen.getByLabelText('Descrição').props.value).toBe('');
    expect(screen.getByLabelText('Valor').props.value).toBe('');
    expect(screen.getByLabelText('Conta de destino, obrigatório').props.accessibilityValue.text).toBe(
      'Banco Exemplo',
    );
  });
});
