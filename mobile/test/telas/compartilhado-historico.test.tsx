import { Alert } from 'react-native';
import { fireEvent, openScreen, person, Refusal, screen, server, waitFor } from '../telas';
import { HISTORY, historyItem } from '../dados/compartilhado';
import HistoryScreen from '@/app/(app)/historico';

const URL = '/historico?registro=CONTACT&id=c-1&titulo=Marina%20Torres';

const open = (answers: Record<string, unknown> = {}, options = {}, url = URL) =>
  openScreen(url, { historico: HistoryScreen }, { 'GET /history/CONTACT/c-1': HISTORY, ...answers }, options);

const answerAlert = (label: string) =>
  jest
    .spyOn(Alert, 'alert')
    .mockImplementation((_title, _message, buttons) =>
      buttons?.find((button) => button.text === label)?.onPress?.(),
    );

afterEach(() => jest.restoreAllMocks());

test('mostra o registro e cada alteração: antes, depois, quando, quem e por onde', async () => {
  await open();
  expect(await screen.findByText('Marina Torres Dias')).toBeTruthy();
  // O nome do registro no topo e o valor de antes.
  expect(screen.getAllByText('Marina Torres')).toHaveLength(2);
  expect(screen.getAllByText('20/12/2026, 12:00 · Rafael Prado').length).toBeGreaterThan(0);
  // Pelo Assistente em nome de alguém; pela importação, sem pessoa.
  expect(screen.getByText('20/12/2026, 12:00 · Rafael Prado · Assistente')).toBeTruthy();
  expect(screen.getByText('20/12/2026, 12:00 · Importação')).toBeTruthy();
  expect(screen.getByText('(vazio)')).toBeTruthy();
  expect(screen.getByText('Restaurado')).toBeTruthy();
  expect(screen.getByText('Cadastro')).toBeTruthy();
  expect(
    screen.getByLabelText(
      'Apelido, restaurado. De vazio para Mari. 20/12/2026, 12:00, Rafael Prado · Assistente',
    ),
  ).toBeTruthy();
  expect(server.missing).toEqual([]);
});

test('filtra por campo', async () => {
  await open();
  await screen.findByText('Marina Torres Dias');
  await fireEvent.press(screen.getByLabelText('Campo'));
  await fireEvent.press(await screen.findByRole('menuitem', { name: 'Telefones' }));
  await waitFor(() => expect(screen.queryByText('Marina Torres Dias')).toBeNull());
  expect(screen.getByText('(11) 90000-0002')).toBeTruthy();
});

test('troca os códigos do servidor pelo nome que a ficha mostra', async () => {
  await open({
    'GET /history/CONTACT/c-1': [
      historyItem({
        field: 'maritalStatus',
        label: 'Estado civil',
        beforeText: 'SINGLE',
        afterText: 'MARRIED',
      }),
      historyItem({
        auditId: 'a-9',
        field: 'cnjNumber',
        label: 'Número CNJ',
        beforeText: null,
        afterText: '00012345620268260100',
      }),
    ],
  });
  expect(await screen.findByText('Solteiro(a)')).toBeTruthy();
  expect(screen.getByText('Casado(a)')).toBeTruthy();
  expect(screen.getByText('0001234-56.2026.8.26.0100')).toBeTruthy();
});

test('um texto longo aparece cortado até a pessoa pedir', async () => {
  const note = 'Ligar antes de enviar a correspondência. '.repeat(20);
  await open({
    'GET /history/CONTACT/c-1': [
      historyItem({ field: 'comments', label: 'Observações', beforeText: null, afterText: note }),
    ],
  });
  expect((await screen.findByText(note)).props.numberOfLines).toBe(6);
  await fireEvent.press(screen.getByText('Ver mais'));
  expect(screen.getByText(note).props.numberOfLines).toBeUndefined();
  expect(screen.getByText('Ver menos')).toBeTruthy();
});

test('restaura depois de confirmar e atualiza o histórico', async () => {
  await open({ 'POST /history/CONTACT/c-1/restore': [] });
  await screen.findByText('Marina Torres Dias');
  // A alteração da importação e o cadastro não voltam pelo histórico.
  expect(screen.getAllByText('Restaurar')).toHaveLength(2);
  const alert = answerAlert('Restaurar');
  await fireEvent.press(screen.getByLabelText('Restaurar Nome: voltar a Marina Torres'));
  expect(await screen.findByText('Nome restaurado.')).toBeTruthy();
  expect(alert).toHaveBeenCalledWith(
    'Restaurar nome?',
    'O campo volta a "Marina Torres". A restauração também fica no histórico.',
    expect.anything(),
    expect.anything(),
  );
  expect(server.sent('POST /history/CONTACT/c-1/restore').map((request) => request.body)).toEqual([
    { auditId: 'a-1', field: 'name' },
  ]);
  await waitFor(() => expect(server.sent('GET /history/CONTACT/c-1')).toHaveLength(2));
});

test('desistir na pergunta não altera nada', async () => {
  await open();
  await screen.findByText('Marina Torres Dias');
  answerAlert('Cancelar');
  await fireEvent.press(screen.getByLabelText('Restaurar Nome: voltar a Marina Torres'));
  expect(server.requests.filter((request) => request.method !== 'GET')).toEqual([]);
});

test('recusa do servidor: mostra o motivo', async () => {
  await open({
    'POST /history/CONTACT/c-1/restore': new Refusal(
      422,
      'HISTORY_SAME_VALUE',
      'O campo já está com esse valor.',
    ),
  });
  await screen.findByText('Marina Torres Dias');
  answerAlert('Restaurar');
  await fireEvent.press(screen.getByLabelText('Restaurar Nome: voltar a Marina Torres'));
  expect(await screen.findByText('O campo já está com esse valor.')).toBeTruthy();
});

test('escritório só para consulta: lê, sem restaurar', async () => {
  await open({}, { me: person({ tenant: { readOnly: true } }) });
  await screen.findByText('Marina Torres Dias');
  expect(screen.queryByText('Restaurar')).toBeNull();
});

test('sem alterações, avisa que não há registro', async () => {
  await open({ 'GET /history/CONTACT/c-1': [] });
  expect(await screen.findByText('Nenhuma alteração registrada.')).toBeTruthy();
});

test('lançamento sem permissão do financeiro', async () => {
  await open(
    { 'GET /history/ENTRY/l-1': new Refusal(403, 'FORBIDDEN', 'Você não tem permissão para esta ação.') },
    {},
    '/historico?registro=ENTRY&id=l-1',
  );
  expect(await screen.findByText('Sem acesso')).toBeTruthy();
});

test('endereço incompleto não consulta o servidor', async () => {
  await open({}, {}, '/historico?registro=OUTRO&id=c-1');
  expect(await screen.findByText('Registro não encontrado')).toBeTruthy();
  expect(server.requests.filter((request) => request.path.startsWith('/history'))).toEqual([]);
});
