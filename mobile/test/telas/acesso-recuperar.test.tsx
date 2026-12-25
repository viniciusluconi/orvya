import { router } from 'expo-router';
import { clearDevice, deviceValues, openApp, resetChallenge } from '../dados/perfil';
import { keyboardKeeps } from '../dados/teclado';
import { act, fireEvent, Refusal, screen, server, waitFor } from '../telas';
import { PASSWORD_TIPS } from '@/features/perfil/recovery/passwordTips';

jest.mock('expo-network', () => ({ addNetworkStateListener: () => ({ remove: () => undefined }) }));

const EMAIL = 'carla@exemplo.com.br';
const FORGOT = { 'POST /auth/forgot-password': resetChallenge };
const REFUSED = 'Código inválido ou expirado. Confira os seis dígitos ou solicite um novo código.';

/** Da entrada até a tela do código, com o e-mail já digitado no login. */
const askCode = async (answers = {}) => {
  await openApp({ ...FORGOT, ...answers });
  await fireEvent.changeText(await screen.findByTestId('email'), ` ${EMAIL.toUpperCase()} `);
  await fireEvent.press(screen.getByText('Esqueceu a senha?'));
  await fireEvent.press(await screen.findByText('Enviar código por e-mail'));
  await screen.findByText('Digite o código');
};
const typeCode = (code: string) => fireEvent.changeText(screen.getByTestId('codigo'), code);
const typePassword = async (password: string, confirmation = password) => {
  await fireEvent.changeText(await screen.findByTestId('nova-senha'), password);
  await fireEvent.changeText(screen.getByTestId('confirmar-senha'), confirmation);
};
const save = () => fireEvent.press(screen.getByText('Salvar nova senha'));

beforeEach(clearDevice);
afterEach(() => jest.useRealTimers());

test('do e-mail do login à nova senha, e de volta à entrada com o e-mail preenchido', async () => {
  await askCode({ 'POST /auth/reset-password/code': undefined });
  expect(server.sent('POST /auth/forgot-password').map((request) => request.body)).toEqual([
    { email: EMAIL },
  ]);
  expect(screen.getByText(EMAIL)).toBeTruthy();
  // Colado com espaço no meio: os seis números bastam para seguir.
  await typeCode('012 345');
  expect(await screen.findByText('Criar nova senha')).toBeTruthy();
  await typePassword('Nova-Senha-7');
  await save();
  expect(await screen.findByText('Senha redefinida. Entre com a nova senha.')).toBeTruthy();
  expect(server.sent('POST /auth/reset-password/code')[0].body).toEqual({
    token: resetChallenge().token,
    code: '012345',
    password: 'Nova-Senha-7',
  });
  expect(screen).toHavePathname('/entrar');
  expect(screen.getByTestId('email').props.value).toBe(EMAIL);
  expect(server.missing).toEqual([]);
});

test('com o teclado aberto, o botão de cada etapa continua à vista', async () => {
  await openApp(FORGOT);
  await fireEvent.press(await screen.findByText('Esqueceu a senha?'));
  await fireEvent.changeText(await screen.findByTestId('email-da-conta'), EMAIL);
  expect(await keyboardKeeps('Enviar código por e-mail')).toBe(true);
  await fireEvent.press(screen.getByText('Enviar código por e-mail'));
  await screen.findByText('Digite o código');
  expect(await keyboardKeeps('Continuar')).toBe(true);
  await typeCode('123456');
  await screen.findByText('Criar nova senha');
  expect(await keyboardKeeps('Salvar nova senha')).toBe(true);
});

test('e-mail vazio ou inválido não chega ao servidor', async () => {
  await openApp(FORGOT);
  await fireEvent.press(await screen.findByText('Esqueceu a senha?'));
  await fireEvent.press(await screen.findByText('Enviar código por e-mail'));
  expect(screen.getByText('Informe o e-mail da sua conta.')).toBeTruthy();
  await fireEvent.changeText(screen.getByTestId('email-da-conta'), 'carla@');
  await fireEvent.press(screen.getByText('Enviar código por e-mail'));
  expect(screen.getByText('Confira o e-mail digitado.')).toBeTruthy();
  expect(server.sent('POST /auth/forgot-password')).toEqual([]);
  await fireEvent.press(screen.getByText('Voltar ao login'));
  await waitFor(() => expect(screen).toHavePathname('/entrar'));
});

test('sem conexão avisa e deixa tentar de novo', async () => {
  await openApp(FORGOT);
  await fireEvent.press(await screen.findByText('Esqueceu a senha?'));
  await fireEvent.changeText(await screen.findByTestId('email-da-conta'), EMAIL);
  server.offline = true;
  await fireEvent.press(screen.getByText('Enviar código por e-mail'));
  expect(
    await screen.findByText('Sem conexão com o servidor. Verifique sua internet e tente novamente.'),
  ).toBeTruthy();
  server.offline = false;
  await fireEvent.press(screen.getByText('Enviar código por e-mail'));
  expect(await screen.findByText('Digite o código')).toBeTruthy();
});

test('código incompleto não avança; o recusado volta à tela dele sem perder a senha digitada', async () => {
  await askCode({ 'POST /auth/reset-password/code': new Refusal(422, 'RESET_CODE_INVALID', REFUSED) });
  await typeCode('123');
  await fireEvent.press(screen.getByText('Continuar'));
  expect(screen.getByText('Digite os seis números do código.')).toBeTruthy();
  await typeCode('111111');
  await typePassword('Nova-Senha-7');
  await save();
  expect(await screen.findByText(REFUSED)).toBeTruthy();
  expect(screen).toHavePathname('/recuperar-senha/codigo');
  await typeCode('222222');
  expect((await screen.findByTestId('nova-senha')).props.value).toBe('Nova-Senha-7');
});

test('senha curta e confirmação diferente ficam no campo, sem ir ao servidor', async () => {
  await askCode();
  await typeCode('123456');
  await typePassword('abc', 'abd');
  await save();
  expect(screen.getByText('A senha deve ter pelo menos 6 caracteres.')).toBeTruthy();
  await typePassword('abcdef', 'abcdeg');
  await save();
  expect(screen.getByText('As senhas não conferem.')).toBeTruthy();
  expect(server.sent('POST /auth/reset-password/code')).toEqual([]);
});

test('reenvia só depois de um minuto; o código anterior sai do campo', async () => {
  jest.useFakeTimers();
  await askCode();
  await typeCode('12');
  expect(screen.getByText('Reenviar em 60 s')).toBeTruthy();
  await fireEvent.press(screen.getByText('Reenviar em 60 s'));
  expect(server.sent('POST /auth/forgot-password')).toHaveLength(1);
  await act(async () => jest.advanceTimersByTime(61_000));
  await fireEvent.press(screen.getByText('Reenviar código'));
  expect(await screen.findByText('Pedimos um novo código. Ele chega em instantes.')).toBeTruthy();
  expect(server.sent('POST /auth/forgot-password')).toHaveLength(2);
  expect(screen.getByTestId('codigo').props.value).toBe('');
  expect(screen.getByText('Reenviar em 60 s')).toBeTruthy();
});

test('código vencido pede outro e não deixa continuar', async () => {
  jest.useFakeTimers();
  await askCode();
  expect(screen.getByText('O código vale por 1 hora.')).toBeTruthy();
  await act(async () => jest.advanceTimersByTime(61 * 60_000));
  expect(screen.getByText('O código venceu. Peça outro abaixo.')).toBeTruthy();
  await typeCode('123456');
  expect(screen).toHavePathname('/recuperar-senha/codigo');
});

test('quem volta para conferir o e-mail segue com o código já enviado', async () => {
  await askCode();
  await fireEvent.press(screen.getByText('Corrigir e-mail'));
  await waitFor(() => expect(screen).toHavePathname('/recuperar-senha'));
  await fireEvent.press(screen.getByText('Enviar código por e-mail'));
  await waitFor(() => expect(screen).toHavePathname('/recuperar-senha/codigo'));
  // O servidor recusaria outro pedido no mesmo minuto.
  expect(server.sent('POST /auth/forgot-password')).toHaveLength(1);
});

test('a tela do código aberta sem um pedido volta ao começo', async () => {
  await openApp(FORGOT);
  await screen.findByTestId('email');
  await act(async () => router.push('/recuperar-senha/nova-senha'));
  await waitFor(() => expect(screen).toHavePathname('/recuperar-senha'));
});

test('com a sessão aberta, vale só o e-mail da conta, e salvar encerra o acesso deste aparelho', async () => {
  await openApp({ ...FORGOT, 'POST /auth/reset-password/code': undefined }, { signedIn: true });
  await waitFor(() => expect(screen).toHavePathname('/agenda'));
  await act(async () => router.push('/recuperar-senha?email=outra@exemplo.com.br'));
  const field = await screen.findByTestId('email-da-conta');
  expect(field.props.value).toBe(EMAIL);
  expect(field.props.editable).toBe(false);
  await fireEvent.press(screen.getByText('Enviar código por e-mail'));
  await screen.findByText('Digite o código');
  expect(screen.queryByText('Corrigir e-mail')).toBeNull();
  await typeCode('123456');
  await typePassword('Nova-Senha-7');
  await save();
  expect(await screen.findByText('Senha redefinida. Entre com a nova senha.')).toBeTruthy();
  await waitFor(() => expect(screen).toHavePathname('/entrar'));
  expect(screen.getByTestId('email').props.value).toBe(EMAIL);
  expect(deviceValues('expo-secure-store').has('sessao')).toBe(false);
});

test('dicas de senha forte, como no web', () => {
  const met = (password: string) => PASSWORD_TIPS.filter((tip) => tip.met(password)).map((tip) => tip.label);
  expect(met('')).toEqual([]);
  expect(met('abcd')).toEqual([]);
  expect(met('Çedilha')).toEqual(['Maiúsculas e minúsculas', 'Nada de 123456']);
  expect(met('x9876')).toEqual(['Números']);
  expect(met('Kx7#mQ2p')).toHaveLength(4);
});
