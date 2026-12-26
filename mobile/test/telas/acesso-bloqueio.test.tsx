import * as LocalAuthentication from 'expo-local-authentication';
import { Text } from 'react-native';
import { useToast } from '@/components/Toast';
import { useAuth } from '@/lib/auth';
import { followAppState } from '../dados/notificacoes';
import { answerAlert, clearDevice, deviceValues, holdDialogs, openApp } from '../dados/perfil';
import { act, fireEvent, openScreen, screen, server, waitFor } from '../telas';

jest.mock('expo-network', () => ({ addNetworkStateListener: () => ({ remove: () => undefined }) }));
jest.mock('expo-local-authentication', () => ({
  AuthenticationType: { FINGERPRINT: 1, FACIAL_RECOGNITION: 2 },
  hasHardwareAsync: jest.fn(async () => true),
  isEnrolledAsync: jest.fn(async () => true),
  supportedAuthenticationTypesAsync: jest.fn(async () => [2]),
  authenticateAsync: jest.fn(),
}));

const LOCKED = 'O Orvya está bloqueado';
const authenticate = LocalAuthentication.authenticateAsync as jest.Mock;
let appState: ReturnType<typeof followAppState>;

/** A pergunta do iPhone tira o app da frente e o devolve com a resposta. */
const answerFaceId = (success: boolean) =>
  authenticate.mockImplementation(async () => {
    appState('inactive');
    setTimeout(() => appState('active'));
    return { success };
  });
const wait = (ms: number) => act(async () => jest.advanceTimersByTimeAsync(ms));
const leaveFor = async (ms: number) => {
  await act(async () => {
    appState('inactive');
    appState('background');
  });
  await wait(ms);
  await act(async () => appState('active'));
  await wait(100);
};

beforeEach(() => {
  clearDevice();
  holdDialogs();
  authenticate.mockReset();
  appState = followAppState();
  deviceValues('@/lib/storage').set('bloqueio-biometrico', true);
});
afterEach(() => jest.restoreAllMocks());

test('quem cancela o Face ID chega aos botões, sem outra pergunta sozinha', async () => {
  answerFaceId(false);
  await openApp({}, { signedIn: true });
  await wait(1000);
  expect(screen.getByText(LOCKED)).toBeTruthy();
  expect(authenticate).toHaveBeenCalledTimes(1);

  answerFaceId(true);
  await fireEvent.press(screen.getByText('Desbloquear com Face ID'));
  await wait(100);
  expect(screen.queryByText(LOCKED)).toBeNull();
  expect(authenticate).toHaveBeenCalledTimes(2);
  expect(screen).toHavePathname('/agenda');
});

test('sem sessão guardada, o Face ID não é pedido', async () => {
  answerFaceId(false);
  await openApp();
  expect(await screen.findByText('Entrar no Orvya')).toBeTruthy();
  await leaveFor(120_000);
  expect(authenticate).not.toHaveBeenCalled();
});

test('a volta depois de um minuto fora bloqueia e pergunta uma vez; antes disso, não', async () => {
  answerFaceId(true);
  await openApp({}, { signedIn: true });
  await wait(100);
  expect(authenticate).toHaveBeenCalledTimes(1);
  await leaveFor(30_000);
  expect(authenticate).toHaveBeenCalledTimes(1);

  answerFaceId(false);
  await leaveFor(61_000);
  expect(screen.getByText(LOCKED)).toBeTruthy();
  expect(authenticate).toHaveBeenCalledTimes(2);
  // Outra saída, ainda bloqueado: a volta pergunta de novo.
  await leaveFor(1000);
  expect(authenticate).toHaveBeenCalledTimes(3);
});

test('aparelho que ficou sem código não prende a pessoa do lado de fora', async () => {
  authenticate.mockResolvedValue({ success: false, error: 'passcode_not_set' });
  await openApp({}, { signedIn: true });
  await wait(100);
  expect(screen.queryByText(LOCKED)).toBeNull();
  expect(screen).toHavePathname('/agenda');
});

test('sair pelo bloqueio pergunta antes e encerra o acesso no servidor', async () => {
  answerFaceId(false);
  await openApp({}, { signedIn: true });
  await wait(100);
  await fireEvent.press(screen.getByText('Sair da conta'));
  expect(screen.getByText(LOCKED)).toBeTruthy();
  expect(server.sent('POST /auth/logout')).toEqual([]);
  await answerAlert('Sair');
  expect(await screen.findByTestId('boas-vindas-entrar')).toBeTruthy();
  expect(server.sent('POST /auth/logout')).toHaveLength(1);
  expect(screen.queryByText(LOCKED)).toBeNull();
});

function Notices() {
  const toast = useToast();
  const { unlock } = useAuth();
  return (
    <>
      <Text onPress={() => toast.info('Parcela de Maria Souza vencida', { sticky: true })}>avisar</Text>
      <Text onPress={unlock}>desbloquear</Text>
    </>
  );
}

test('bloqueado, os avisos do app esperam o desbloqueio', async () => {
  await openScreen('/', { index: Notices });
  await waitFor(() => expect(screen.getByText('avisar')).toBeTruthy());
  await fireEvent.press(screen.getByText('desbloquear'));
  await fireEvent.press(screen.getByText('avisar'));
  expect(screen.getByText('Parcela de Maria Souza vencida')).toBeTruthy();
  await leaveFor(61_000);
  expect(screen.queryByText('Parcela de Maria Souza vencida')).toBeNull();
  await fireEvent.press(screen.getByText('desbloquear'));
  expect(screen.getByText('Parcela de Maria Souza vencida')).toBeTruthy();
});
