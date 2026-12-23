import { Alert } from 'react-native';
import { SessionsScreen } from '@/features/perfil/SessionsScreen';
import { accesses, answerAlert, clearDevice, holdDialogs } from '../dados/perfil';
import { fireEvent, openScreen, Refusal, screen, server, waitFor } from '../telas';

const WINDOWS = 'DELETE /auth/sessions/bbbbbbbbbbbbbbbb';
const IPAD = 'DELETE /auth/sessions/cccccccccccccccc';

const openSessions = (answers = {}) =>
  openScreen(
    '/perfil/acessos',
    { 'perfil/acessos': SessionsScreen },
    { 'GET /auth/sessions': accesses, ...answers },
  );

beforeEach(() => {
  clearDevice();
  holdDialogs();
});

test('separa este aparelho dos outros e não mostra o endereço de rede', async () => {
  await openSessions();
  expect(await screen.findByText('App Orvya no iPhone 15')).toBeTruthy();
  expect(screen.getByText('Em uso agora')).toBeTruthy();
  expect(screen.getByText('Chrome no Windows')).toBeTruthy();
  expect(screen.getByText('Safari no iPad')).toBeTruthy();
  expect(screen.getByText('Entrou em 18/12/2026, 09:00')).toBeTruthy();
  // O acesso em uso termina em "Sair", e não aqui.
  expect(screen.getAllByText('Encerrar')).toHaveLength(2);
  expect(screen.queryByText(/203\.0\.113/)).toBeNull();
  expect(server.missing).toEqual([]);
});

test('encerra um acesso depois de confirmar e atualiza a lista', async () => {
  await openSessions({ [WINDOWS]: undefined });
  await fireEvent.press(await screen.findByLabelText('Encerrar Chrome no Windows'));
  await answerAlert('Cancelar');
  expect(server.sent(WINDOWS)).toEqual([]);
  await fireEvent.press(screen.getByLabelText('Encerrar Chrome no Windows'));
  server.on({ 'GET /auth/sessions': accesses.filter((access) => !access.id.startsWith('b')) });
  await answerAlert('Encerrar');
  expect(await screen.findByText('Acesso encerrado.')).toBeTruthy();
  expect(server.sent(WINDOWS)).toHaveLength(1);
  await waitFor(() => expect(screen.queryByText('Chrome no Windows')).toBeNull());
  // Com um só acesso de fora, o botão de encerrar todos perde o sentido.
  expect(screen.queryByText('Encerrar outros acessos')).toBeNull();
});

test('encerra todos os outros; o que já tinha terminado não conta como falha', async () => {
  await openSessions({
    [WINDOWS]: undefined,
    [IPAD]: new Refusal(404, 'NOT_FOUND', 'Sessão não encontrada.'),
  });
  await fireEvent.press(await screen.findByText('Encerrar outros acessos'));
  expect(Alert.alert).toHaveBeenLastCalledWith(
    'Encerrar outros acessos',
    expect.stringContaining('Encerrar 2 acessos em outros aparelhos?'),
    expect.any(Array),
    expect.anything(),
  );
  await answerAlert('Encerrar');
  expect(await screen.findByText('Os outros acessos foram encerrados.')).toBeTruthy();
});

test('quando só parte termina, diz quantos continuam abertos', async () => {
  await openSessions({ [WINDOWS]: undefined, [IPAD]: new Refusal(500, 'INTERNAL', 'Falhou.') });
  await fireEvent.press(await screen.findByText('Encerrar outros acessos'));
  await answerAlert('Encerrar');
  expect(await screen.findByText('1 de 2 acessos encerrados; 1 continua aberto.')).toBeTruthy();
});

test('sem conexão mostra o aviso e tenta de novo', async () => {
  await openSessions({ 'GET /auth/sessions': new Refusal(400, 'BAD_REQUEST', 'Falha de teste.') });
  expect(await screen.findByText('Falha de teste.')).toBeTruthy();
  server.on({ 'GET /auth/sessions': accesses });
  await fireEvent.press(screen.getByText('Tentar novamente'));
  expect(await screen.findByText('Chrome no Windows')).toBeTruthy();
});
