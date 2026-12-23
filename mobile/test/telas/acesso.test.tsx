import * as AppleAuthentication from 'expo-apple-authentication';
import { Alert } from 'react-native';
import { answerAlert, clearDevice, deletion, deviceValues, holdDialogs, openApp } from '../dados/perfil';
import { act, fireEvent, ME, person, Refusal, screen, server, testRouter, waitFor } from '../telas';

// A entrada só termina com o cookie da sessão na resposta, que o servidor de mentira não tem como mandar.
jest.mock('@/lib/transport', () => ({
  ...jest.requireActual('../servidor'),
  sessionCookie: () => 'sessao-ficticia-para-os-testes-456',
}));
jest.mock('expo-network', () => ({ addNetworkStateListener: () => ({ remove: () => undefined }) }));
jest.mock('expo-apple-authentication', () => ({
  isAvailableAsync: jest.fn(async () => true),
  signInAsync: jest.fn(),
  AppleAuthenticationScope: { EMAIL: 1 },
  AppleAuthenticationButtonType: { CONTINUE: 1 },
  AppleAuthenticationButtonStyle: { BLACK: 2 },
  AppleAuthenticationButton: ({ onPress }: { onPress: () => void }) => {
    const { Text } = jest.requireActual('react-native');
    return <Text onPress={onPress}>Continuar com a Apple</Text>;
  },
}));

const EXPIRED = 'Sua sessão terminou. Entre de novo para continuar de onde parou.';
const OFFLINE = 'Sem conexão com o servidor. Verifique sua internet e tente novamente.';
const LOGIN = { 'POST /auth/login': { redirectTo: '/app/workspace' } };
const appleSignIn = AppleAuthentication.signInAsync as jest.Mock;

const fill = async (email: string, password: string) => {
  await fireEvent.changeText(await screen.findByTestId('email'), email);
  await fireEvent.changeText(screen.getByTestId('senha'), password);
};
const enter = () => fireEvent.press(screen.getByTestId('entrar'));

/** Abre o app com a sessão guardada e vai à aba Mais. */
const openMore = async (answers = {}) => {
  await openApp(answers, { signedIn: true });
  await waitFor(() => expect(screen).toHavePathname('/inicio'));
  await testRouter.push('/mais');
};

beforeEach(() => {
  clearDevice();
  appleSignIn.mockReset();
  holdDialogs();
});
afterEach(() => {
  delete process.env.EXPO_PUBLIC_APPLE_SIGN_IN;
});

describe('entrada com e-mail e senha', () => {
  test('entra, guarda o acesso no Keychain e abre o app', async () => {
    await openApp(LOGIN);
    expect(await screen.findByText('Entrar no Orvya')).toBeTruthy();
    expect(screen.queryByText(EXPIRED)).toBeNull();
    await fill('  Carla@Exemplo.com.br ', 'segredo');
    await enter();
    await waitFor(() => expect(screen).toHavePathname('/inicio'));
    expect(server.sent('POST /auth/login').map((request) => request.body)).toEqual([
      { email: 'carla@exemplo.com.br', password: 'segredo', remember: true },
    ]);
    expect(deviceValues('expo-secure-store').get('sessao')).toBe('sessao-ficticia-para-os-testes-456');
    expect(deviceValues('@/lib/storage').get('ultimo-acesso')).toEqual({
      method: 'password',
      email: 'carla@exemplo.com.br',
    });
    expect(server.missing).toEqual([]);
  });

  test('sem manter conectado, nada fica guardado no aparelho', async () => {
    await openApp(LOGIN);
    await fill('carla@exemplo.com.br', 'segredo');
    await fireEvent.press(screen.getByText('Manter conectado neste aparelho'));
    await enter();
    await waitFor(() => expect(screen).toHavePathname('/inicio'));
    expect(server.sent('POST /auth/login')[0].body).toMatchObject({ remember: false });
    expect(deviceValues('expo-secure-store').has('sessao')).toBe(false);
    expect(deviceValues('@/lib/storage').get('ultimo-acesso')).toEqual({ method: 'password' });
  });

  test('campo vazio e e-mail inválido não chegam ao servidor', async () => {
    await openApp(LOGIN);
    await screen.findByTestId('email');
    await enter();
    expect(screen.getByText('Informe seu e-mail.')).toBeTruthy();
    expect(screen.getByText('Informe sua senha.')).toBeTruthy();
    await fill('carla@', 'segredo');
    expect(screen.queryByText('Informe sua senha.')).toBeNull();
    await enter();
    expect(screen.getByText('Confira o e-mail digitado.')).toBeTruthy();
    expect(server.sent('POST /auth/login')).toEqual([]);
  });

  test('senha recusada aparece no campo, some ao digitar e não apaga o e-mail', async () => {
    await openApp({
      'POST /auth/login': new Refusal(401, 'INVALID_CREDENTIALS', 'E-mail ou senha inválidos'),
    });
    await fill('carla@exemplo.com.br', 'errada');
    await enter();
    expect(await screen.findByText('E-mail ou senha inválidos')).toBeTruthy();
    expect(screen.queryByText(EXPIRED)).toBeNull();
    expect(screen.getByTestId('email').props.value).toBe('carla@exemplo.com.br');
    await fireEvent.changeText(screen.getByTestId('senha'), 'outra');
    expect(screen.queryByText('E-mail ou senha inválidos')).toBeNull();
    expect(deviceValues('expo-secure-store').has('sessao')).toBe(false);
  });

  test('muitas tentativas mostram o texto do servidor', async () => {
    const message = 'Muitas tentativas. Aguarde alguns minutos antes de tentar novamente.';
    await openApp({ 'POST /auth/login': new Refusal(429, 'ACCOUNT_LOCKED', message) });
    await fill('carla@exemplo.com.br', 'segredo');
    await enter();
    expect(await screen.findByText(message)).toBeTruthy();
  });

  test('sem conexão avisa, mantém o que foi digitado e entra quando a internet volta', async () => {
    await openApp(LOGIN);
    await fill('carla@exemplo.com.br', 'segredo');
    server.offline = true;
    await enter();
    expect(await screen.findByText(OFFLINE)).toBeTruthy();
    expect(screen.getByTestId('email').props.value).toBe('carla@exemplo.com.br');
    expect(screen.getByTestId('senha').props.value).toBe('segredo');
    server.offline = false;
    await enter();
    await waitFor(() => expect(screen).toHavePathname('/inicio'));
  });

  test('tocar de novo enquanto entra não envia outra vez', async () => {
    let finish: (answer: object) => void = () => undefined;
    await openApp({ 'POST /auth/login': () => new Promise((resolve) => (finish = resolve)) });
    await fill('carla@exemplo.com.br', 'segredo');
    await enter();
    await enter();
    await fireEvent(screen.getByTestId('senha'), 'submitEditing');
    await act(async () => finish({ redirectTo: '/app/workspace' }));
    await waitFor(() => expect(screen).toHavePathname('/inicio'));
    expect(server.sent('POST /auth/login')).toHaveLength(1);
  });

  test('oferece continuar com o último e-mail, e trocar', async () => {
    deviceValues('@/lib/storage').set('ultimo-acesso', { method: 'password', email: 'carla@exemplo.com.br' });
    await openApp(LOGIN);
    expect(await screen.findByText('Continuar como')).toBeTruthy();
    expect(screen.queryByTestId('email')).toBeNull();
    await fireEvent.press(screen.getByText('Trocar'));
    expect(screen.getByTestId('email').props.value).toBe('');
    expect(deviceValues('@/lib/storage').has('ultimo-acesso')).toBe(false);
  });
});

describe('Apple e Google', () => {
  test('a Apple só aparece quando o app foi assinado com o recurso; o Google, quando o servidor liga', async () => {
    await openApp({ 'GET /public/settings': { googleLoginEnabled: true } });
    expect(await screen.findByText('Continuar com o Google')).toBeTruthy();
    expect(screen.queryByText('Continuar com a Apple')).toBeNull();
  });

  test('desistir na folha da Apple não mostra erro', async () => {
    process.env.EXPO_PUBLIC_APPLE_SIGN_IN = '1';
    appleSignIn.mockRejectedValue({ code: 'ERR_REQUEST_CANCELED' });
    await openApp({ 'POST /auth/apple/app/start': { nonce: 'n1', clientId: 'net.orvya.ios' } });
    await fireEvent.press(await screen.findByText('Continuar com a Apple'));
    await waitFor(() => expect(appleSignIn).toHaveBeenCalledWith(expect.objectContaining({ nonce: 'n1' })));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(server.sent('POST /auth/apple/app/token')).toEqual([]);
    expect(screen).toHavePathname('/entrar');
  });

  test('conta que ainda não está ligada indica o caminho do app, e não a página do web', async () => {
    process.env.EXPO_PUBLIC_APPLE_SIGN_IN = '1';
    appleSignIn.mockResolvedValue({ identityToken: 'credencial', authorizationCode: null });
    await openApp({
      'POST /auth/apple/app/start': { nonce: 'n1', clientId: 'net.orvya.ios' },
      'POST /auth/apple/app/token': new Refusal(422, 'APPLE_LOGIN_FAILED', 'Meu perfil › Identificação', {
        reason: 'sem-conta',
      }),
    });
    await fireEvent.press(await screen.findByText('Continuar com a Apple'));
    expect(
      await screen.findByText(
        'Não há conta Orvya ligada a este ID Apple. Entre com e-mail e senha e conecte a Apple em Meu perfil.',
      ),
    ).toBeTruthy();
  });
});

describe('fim do acesso', () => {
  test('sessão vencida na abertura volta à entrada com o aviso', async () => {
    deviceValues('@/lib/storage').set('ultimo-acesso', { method: 'password', email: 'carla@exemplo.com.br' });
    await openApp({ 'GET /auth/me': new Refusal(401, 'UNAUTHENTICATED') }, { signedIn: true });
    expect(await screen.findByText(EXPIRED)).toBeTruthy();
    expect(screen.getByText('carla@exemplo.com.br')).toBeTruthy();
    expect(deviceValues('expo-secure-store').has('sessao')).toBe(false);
  });

  test('sessão encerrada com o app aberto também volta à entrada com o aviso', async () => {
    await openMore({ 'GET /me/privacy': new Refusal(401, 'UNAUTHENTICATED') });
    await fireEvent.press(await screen.findByLabelText('Meu perfil, Carla Mendes'));
    expect(await screen.findByText(EXPIRED)).toBeTruthy();
    expect(screen).toHavePathname('/entrar');
  });

  test('falta de internet na abertura não derruba o acesso', async () => {
    server.offline = true;
    await openApp({}, { signedIn: true });
    expect(await screen.findByText('Você está sem conexão')).toBeTruthy();
    server.offline = false;
    await fireEvent.press(screen.getByText('Tentar novamente'));
    await waitFor(() => expect(screen).toHavePathname('/inicio'));
    expect(deviceValues('expo-secure-store').has('sessao')).toBe(true);
  });

  test('sair pergunta, encerra no servidor e não fala em sessão terminada', async () => {
    await openMore();
    await fireEvent.press(await screen.findByText('Sair'));
    expect(server.sent('POST /auth/logout')).toEqual([]);
    await answerAlert('Sair');
    expect(await screen.findByText('Entrar no Orvya')).toBeTruthy();
    expect(server.sent('POST /auth/logout')).toHaveLength(1);
    expect(screen.queryByText(EXPIRED)).toBeNull();
    expect(deviceValues('expo-secure-store').has('sessao')).toBe(false);
  });

  test('sair sem internet oferece encerrar só neste aparelho', async () => {
    await openMore();
    await screen.findByText('Sair');
    server.offline = true;
    await fireEvent.press(screen.getByText('Sair'));
    await answerAlert('Sair');
    await waitFor(() =>
      expect(Alert.alert).toHaveBeenLastCalledWith(
        'Você está sem conexão',
        expect.any(String),
        expect.any(Array),
        expect.anything(),
      ),
    );
    await answerAlert('Sair mesmo assim');
    expect(await screen.findByText('Entrar no Orvya')).toBeTruthy();
    expect(deviceValues('expo-secure-store').has('sessao')).toBe(false);
  });
});

describe('acesso restrito', () => {
  const suspended = person({
    membership: { profile: 'SUPERVISED_LAWYER', isAdmin: false },
    tenant: { readOnly: true, status: 'SUSPENDED' },
  });

  test('escritório suspenso explica, deixa trocar de escritório e entrar no outro', async () => {
    const both = {
      ...suspended,
      memberships: [
        ...ME.memberships,
        { tenantId: 't-lima', tenantName: 'Lima Advocacia', tenantStatus: 'ACTIVE' },
      ],
    };
    await openApp({ 'POST /auth/switch-tenant': undefined }, { signedIn: true, me: both });
    expect(await screen.findByText('Acesso bloqueado')).toBeTruthy();
    server.on({
      'GET /auth/me': { ...ME, tenant: { ...ME.tenant, id: 't-lima', name: 'Lima Advocacia' } },
    });
    await fireEvent.press(screen.getByText('Lima Advocacia'));
    await waitFor(() => expect(screen).toHavePathname('/inicio'));
    expect(server.sent('POST /auth/switch-tenant')[0].body).toEqual({ tenantId: 't-lima' });
  });

  test('quem administra o escritório em modo de consulta entra no app', async () => {
    await openApp({}, { signedIn: true, me: person({ tenant: { readOnly: true, status: 'SUSPENDED' } }) });
    await waitFor(() => expect(screen).toHavePathname('/inicio'));
  });

  test('conta do Portal do Cliente vai para o navegador, mas pode ser excluída pelo app', async () => {
    await openApp(
      { 'GET /me/account-deletion': deletion },
      {
        signedIn: true,
        me: { ...ME, sessionKind: 'PORTAL', tenant: null, membership: null, memberships: [] },
      },
    );
    expect(await screen.findByText('Acesso pelo navegador')).toBeTruthy();
    await fireEvent.press(screen.getByText('Excluir minha conta'));
    expect(await screen.findByText('O que é excluído')).toBeTruthy();
    // Cliente não responde por nada no escritório.
    expect(screen.queryByText(/sob sua responsabilidade/)).toBeNull();
    expect(server.missing).toEqual([]);
  });
});
