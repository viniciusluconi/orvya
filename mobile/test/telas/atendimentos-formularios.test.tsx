import { onlineManager } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import { Alert } from 'react-native';
import { consultation, NOTES } from '../dados/atendimentos';
import { fireEvent, openScreen, person, Refusal, screen, server, waitFor } from '../telas';
import {
  EditConsultationScreen,
  NewConsultationScreen,
} from '@/features/atendimentos/ConsultationFormScreen';
import { EditNoteScreen, NewNoteScreen } from '@/features/atendimentos/NoteFormScreen';

const SUGGESTIONS = {
  'GET /suggest': ({ query }: { query: URLSearchParams }) =>
    query.get('type') === 'matter'
      ? [{ id: 'm1', label: 'Marina Prates x Banco Lagoa Clara', sublabel: 'Ficha 0007' }]
      : [
          { id: 'c1', label: 'Marina Prates', sublabel: 'Cliente' },
          { id: 'c2', label: 'Otávio Lemos', sublabel: null },
        ],
};

const press = async (name: string | RegExp) => fireEvent.press(await screen.findByRole('button', { name }));
const type = (label: string, text: string) => fireEvent.changeText(screen.getByLabelText(label), text);

afterEach(() => jest.restoreAllMocks());

describe('atendimento novo', () => {
  const open = (url = '/atendimentos/novo', answers = {}) =>
    openScreen(
      url,
      // "Cancelar" fica na barra de navegação da pilha.
      { _layout: Stack, 'atendimentos/novo': NewConsultationScreen },
      { ...SUGGESTIONS, ...answers },
      { others: ['inicio', 'atendimentos/[id]/index'] },
    );

  test('confere os obrigatórios antes de enviar', async () => {
    await open();
    await press('Salvar');
    expect(await screen.findByText('Informe ao menos um cliente')).toBeTruthy();
    expect(screen.getAllByText('Obrigatório')).toHaveLength(2);
    expect(screen.getByText('Clientes, Assunto, Primeiro registro')).toBeTruthy();
    expect(server.requests.filter(({ method }) => method === 'POST')).toEqual([]);
  });

  test('envia clientes, assunto, processo e o primeiro registro, e abre o atendimento', async () => {
    await open('/atendimentos/novo', { 'POST /consultations': consultation({ id: 'a9' }) });
    await press('Clientes, obrigatório');
    await fireEvent.press(await screen.findByText('Marina Prates'));
    await fireEvent.press(await screen.findByText('Otávio Lemos'));
    await press('Concluir');
    await type('Assunto', 'Revisão de contrato');
    await press('Processo');
    await fireEvent.press(await screen.findByText('Marina Prates x Banco Lagoa Clara'));
    await type('Primeiro registro', 'Cliente ligou.\nQuer rever o reajuste.');
    await press('Salvar');
    await waitFor(() => expect(screen).toHavePathname('/atendimentos/a9'));
    expect(server.sent('POST /consultations')[0].body).toEqual({
      clientIds: ['c1', 'c2'],
      subject: 'Revisão de contrato',
      matterId: 'm1',
      noteHtml: '<p>Cliente ligou.</p><p>Quer rever o reajuste.</p>',
    });
    expect(server.missing).toEqual([]);
  });

  test('de um contato, já vem com ele e volta para ele depois de salvar', async () => {
    await open('/atendimentos/novo?contato=c1&contatoNome=Marina%20Prates', {
      'POST /consultations': consultation(),
    });
    expect(await screen.findByLabelText('Remover Marina Prates')).toBeTruthy();
    await type('Assunto', 'Retorno');
    await type('Primeiro registro', 'Combinado novo encontro.');
    await press('Salvar');
    // Sem tela anterior no teste, voltar leva ao Início.
    await waitFor(() => expect(screen).toHavePathname('/inicio'));
    expect(server.sent('POST /consultations')[0].body).toMatchObject({ clientIds: ['c1'], matterId: null });
  });

  test('a recusa de um campo aparece nele, e nada do que foi escrito se perde', async () => {
    await open('/atendimentos/novo?contato=c1&contatoNome=Marina%20Prates', {
      'POST /consultations': new Refusal(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
        fieldErrors: [{ path: 'clientIds', message: 'Cliente não encontrado' }],
      }),
    });
    await screen.findByLabelText('Assunto');
    await type('Assunto', 'Retorno');
    await type('Primeiro registro', 'Combinado novo encontro.');
    await press('Salvar');
    expect(await screen.findByText('Cliente não encontrado')).toBeTruthy();
    expect(screen.getByLabelText('Assunto').props.value).toBe('Retorno');
    expect(screen.getByLabelText('Primeiro registro').props.value).toBe('Combinado novo encontro.');
  });

  test('sem internet, avisa, mantém o texto e deixa salvar de novo', async () => {
    await open('/atendimentos/novo?contato=c1&contatoNome=Marina%20Prates', {
      'POST /consultations': consultation({ id: 'a9' }),
    });
    await screen.findByLabelText('Assunto');
    await type('Assunto', 'Retorno');
    await type('Primeiro registro', 'Combinado novo encontro.');
    server.offline = true;
    onlineManager.setOnline(false);
    await press('Salvar');
    expect(
      await screen.findByText('Sem conexão com o servidor. Verifique sua internet e tente novamente.'),
    ).toBeTruthy();
    expect(screen.getByLabelText('Assunto').props.value).toBe('Retorno');
    server.offline = false;
    onlineManager.setOnline(true);
    await press('Salvar');
    await waitFor(() => expect(server.sent('POST /consultations')).toHaveLength(1));
  });

  test('sair com texto escrito pergunta antes', async () => {
    await open();
    await screen.findByLabelText('Assunto');
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await type('Assunto', 'Rascunho');
    await press('Cancelar');
    expect(alert.mock.calls[0][0]).toBe('Descartar alterações?');
    expect(screen).toHavePathname('/atendimentos/novo');
  });
});

describe('edição do atendimento', () => {
  const open = (answers = {}) =>
    openScreen(
      '/atendimentos/a1/editar',
      { 'atendimentos/[id]/editar': EditConsultationScreen },
      { ...SUGGESTIONS, ...answers },
      { others: ['inicio'] },
    );

  test('abre com os dados atuais e grava sem mexer no responsável', async () => {
    await open({
      'GET /consultations/a1': consultation({
        matterId: 'm1',
        matter: { id: 'm1', title: 'Marina x Banco', type: 'LAWSUIT' },
      }),
      'PUT /consultations/a1': consultation(),
    });
    expect((await screen.findByLabelText('Assunto')).props.value).toBe('Revisão de contrato de aluguel');
    expect(screen.queryByLabelText('Primeiro registro')).toBeNull();
    await press('Limpar Processo');
    await type('Assunto', 'Contrato de aluguel');
    await press('Salvar');
    await waitFor(() => expect(screen).toHavePathname('/inicio'));
    // Tirar o processo desliga o vínculo.
    expect(server.sent('PUT /consultations/a1')[0].body).toEqual({
      clientIds: ['c1'],
      subject: 'Contrato de aluguel',
      matterId: null,
    });
  });

  test('quem não pode editar vê o motivo no lugar do formulário', async () => {
    await open({
      'GET /consultations/a1': consultation({ permissions: { canEdit: false, canDelete: false } }),
    });
    expect(await screen.findByText('Você não tem permissão para editar este atendimento.')).toBeTruthy();
    expect(screen.queryByLabelText('Assunto')).toBeNull();
  });
});

describe('registros', () => {
  const routes = {
    'atendimentos/[id]/registros/novo': NewNoteScreen,
    'atendimentos/[id]/registros/[registro]': EditNoteScreen,
  };
  const open = (url: string, answers = {}) => openScreen(url, routes, answers, { others: ['inicio'] });

  test('sem mexer na data, vale a hora do servidor', async () => {
    await open('/atendimentos/a1/registros/novo', { 'POST /consultations/a1/notes': consultation() });
    await screen.findByLabelText('Registro');
    await press('Salvar');
    expect(await screen.findByText('Obrigatório')).toBeTruthy();
    await type('Registro', 'Reunião por vídeo.');
    await press('Salvar');
    await waitFor(() => expect(screen).toHavePathname('/inicio'));
    expect(server.sent('POST /consultations/a1/notes')[0].body).toEqual({
      contentHtml: '<p>Reunião por vídeo.</p>',
    });
  });

  test('quem demora a escrever grava a hora que está na tela, e não a do envio', async () => {
    // 23h55 em São Paulo: o envio, meia hora depois, já cairia no dia seguinte.
    jest.useFakeTimers({ advanceTimers: true, now: Date.parse('2026-12-23T02:55:30.500Z') });
    try {
      await open('/atendimentos/a1/registros/novo', { 'POST /consultations/a1/notes': consultation() });
      await screen.findByLabelText('Registro');
      expect(screen.getByLabelText('Data, obrigatório').props.accessibilityValue.text).toContain(
        '22/12/2026',
      );
      expect(screen.getByLabelText('Hora, obrigatório').props.accessibilityValue.text).toBe('23:55');
      await type('Registro', 'Plantão.');
      jest.setSystemTime(Date.parse('2026-12-23T03:25:00.000Z'));
      await press('Salvar');
      await waitFor(() => expect(server.sent('POST /consultations/a1/notes')).toHaveLength(1));
      expect(server.sent('POST /consultations/a1/notes')[0].body).toEqual({
        contentHtml: '<p>Plantão.</p>',
        occurredAt: '2026-12-23T02:55:30.500Z',
      });
    } finally {
      jest.useRealTimers();
    }
  });

  test('uma conversa de outro dia vai com a data escolhida, no fuso do escritório', async () => {
    await open('/atendimentos/a1/registros/n1', {
      'GET /consultations/a1': consultation(),
      'PUT /consultations/a1/notes/n1': consultation(),
    });
    expect((await screen.findByLabelText('Registro')).props.value).toBe('Primeira conversa por telefone.');
    expect(screen.getByLabelText('Data, obrigatório').props.accessibilityValue.text).toContain('14/12/2026');
    expect(screen.getByLabelText('Hora, obrigatório').props.accessibilityValue.text).toBe('10:05');
    await press('Data, obrigatório');
    await fireEvent.press(await screen.findByTestId('day-2026-12-11'));
    await press('Salvar');
    await waitFor(() => expect(server.sent('PUT /consultations/a1/notes/n1')).toHaveLength(1));
    expect(server.sent('PUT /consultations/a1/notes/n1')[0].body).toEqual({
      contentHtml: '<p>Primeira conversa por telefone.</p>',
      occurredAt: '2026-12-11T13:05:00.000Z',
    });
  });

  test('registro excluído por outra pessoa, ou de outra pessoa, não abre para edição', async () => {
    await open('/atendimentos/a1/registros/n7', { 'GET /consultations/a1': consultation() });
    expect(await screen.findByText('Registro não encontrado')).toBeTruthy();
  });

  test('o registro de outra pessoa mostra o motivo', async () => {
    await open('/atendimentos/a1/registros/n1', {
      'GET /consultations/a1': consultation({
        notes: [NOTES[0], { ...NOTES[1], permissions: { canEdit: false, canDelete: false } }],
      }),
    });
    expect(await screen.findByText('Você não tem permissão para editar este registro.')).toBeTruthy();
  });
});

test.each(['/atendimentos/novo', '/atendimentos/a1/registros/novo'])(
  'escritório só para consulta: %s diz por quê antes de a pessoa escrever',
  async (url) => {
    await openScreen(
      url,
      { 'atendimentos/novo': NewConsultationScreen, 'atendimentos/[id]/registros/novo': NewNoteScreen },
      {},
      { me: person({ tenant: { readOnly: true } }) },
    );
    expect(await screen.findByText('Escritório em modo somente leitura')).toBeTruthy();
    expect(screen.queryByLabelText(/^(Registro|Primeiro registro)$/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Salvar' })).toBeDisabled();
  },
);
