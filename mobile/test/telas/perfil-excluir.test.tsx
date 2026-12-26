import { DeleteAccountScreen } from '@/features/perfil/DeleteAccountScreen';
import { answerAlert, clearDevice, deletion, deviceValues, holdDialogs, openApp } from '../dados/perfil';
import { keyboardKeeps } from '../dados/teclado';
import {
  act,
  fireEvent,
  ME,
  openScreen,
  person,
  Refusal,
  screen,
  server,
  testRouter,
  waitFor,
} from '../telas';

jest.mock('expo-network', () => ({ addNetworkStateListener: () => ({ remove: () => undefined }) }));

const POST = 'POST /me/account-deletion';
const OWNER = { ...deletion, mode: 'REQUEST', ownedOffices: [{ id: 't-silva', name: 'Silva Advocacia' }] };
const LAST_ADMIN = {
  code: 'LAST_ADMIN',
  message:
    'Você é o único administrador ativo de Silva Advocacia. Defina outro administrador em Configurações › Usuários antes de excluir a conta.',
  tenantId: 't-silva',
  tenantName: 'Silva Advocacia',
};
const BLOCKED = { ...deletion, mode: 'BLOCKED', reasons: [LAST_ADMIN] };

const openDeletion = (preview: object, answers = {}, me = ME) =>
  openScreen(
    '/perfil/excluir-conta',
    { 'perfil/excluir-conta': DeleteAccountScreen },
    { 'GET /me/account-deletion': preview, ...answers },
    { me, others: ['perfil', 'configuracoes/usuarios', 'suporte', 'recuperar-senha', 'agenda'] },
  );

const confirm = async (value: string, field = 'senha-atual') => {
  await fireEvent.changeText(await screen.findByTestId(field), value);
  await fireEvent.press(screen.getByTestId('confirmar'));
};

beforeEach(() => {
  clearDevice();
  holdDialogs();
});

test('exclusão imediata: explica, pede a senha, mostra a recusa e volta à entrada', async () => {
  deviceValues('@/lib/storage').set('ultimo-acesso', { method: 'password', email: 'carla@exemplo.com.br' });
  await openApp(
    {
      'GET /me/account-deletion': deletion,
      [POST]: new Refusal(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
        fieldErrors: [{ path: 'password', message: 'Senha incorreta.' }],
      }),
    },
    { signedIn: true },
  );
  await waitFor(() => expect(screen).toHavePathname('/agenda'));
  await testRouter.push('/perfil');
  await fireEvent.press(await screen.findByText('Excluir minha conta'));
  expect(await screen.findByText(/excluída agora e você sairá de todos os aparelhos/)).toBeTruthy();
  expect(screen.getByText(/que passa a um administrador/)).toBeTruthy();
  await fireEvent.changeText(screen.getByTestId('motivo'), '  Mudei de escritório.  ');
  await fireEvent.press(screen.getByTestId('continuar'));
  await fireEvent.press(await screen.findByTestId('confirmar'));
  expect(screen.getByText('Informe sua senha atual.')).toBeTruthy();
  await confirm('errada');
  expect(await screen.findByText('Senha incorreta.')).toBeTruthy();
  server.on({ [POST]: { status: 'DELETED' } });
  await confirm('segredo');
  expect(await screen.findByText('Sua conta foi excluída.')).toBeTruthy();
  expect(server.sent(POST)[1].body).toEqual({ password: 'segredo', reason: 'Mudei de escritório.' });
  await waitFor(() => expect(screen).toHavePathname('/boas-vindas'));
  // Nem o acesso nem o e-mail da conta que não existe mais ficam no aparelho.
  expect(deviceValues('expo-secure-store').has('sessao')).toBe(false);
  expect(screen.queryByText('Continuar como')).toBeNull();
});

test('ao escrever o motivo, o botão continua à vista acima do teclado', async () => {
  await openDeletion(deletion);
  await screen.findByTestId('motivo');
  expect(await keyboardKeeps('Continuar')).toBe(true);
});

test('conta sem senha confirma digitando o e-mail', async () => {
  await openDeletion(
    { ...deletion, requiresPassword: false },
    {
      [POST]: new Refusal(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
        fieldErrors: [{ path: 'confirmEmail', message: 'Digite o e-mail da sua conta para confirmar.' }],
      }),
    },
    person({ user: { hasPassword: false, google: { email: null, linkedAt: null } } }),
  );
  expect(await screen.findByText('A conexão com a sua conta Google.')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('continuar'));
  expect(screen.queryByText('Não sei minha senha')).toBeNull();
  await confirm('outra@exemplo.com.br', 'email-de-confirmacao');
  expect(await screen.findByText('Digite o e-mail da sua conta para confirmar.')).toBeTruthy();
  expect(server.sent(POST)[0].body).toEqual({ confirmEmail: 'outra@exemplo.com.br' });
});

test('titular de escritório envia um pedido, a conta continua ativa e o aparelho lembra a data', async () => {
  await openDeletion(OWNER, { [POST]: { status: 'REQUESTED' } });
  expect(await screen.findByText(/Você é titular de Silva Advocacia\./)).toBeTruthy();
  expect(screen.getByText(/A exclusão é concluída em até 15 dias\./)).toBeTruthy();
  expect(screen.queryByText('O que continua com o escritório')).toBeNull();
  await fireEvent.press(screen.getByTestId('continuar'));
  await confirm('segredo');
  expect(await screen.findByText('Pedido recebido')).toBeTruthy();
  expect(screen.getByText(/Enviamos a confirmação para carla@exemplo\.com\.br/)).toBeTruthy();
  expect(deviceValues('@/lib/storage').get('pedido-de-exclusao')).toMatchObject({ userId: 'u-carla' });
});

test('pedido já enviado deste aparelho aparece com a data, e o de outra pessoa não', async () => {
  const request = { userId: 'u-carla', at: '2026-12-20T15:00:00.000Z' };
  deviceValues('@/lib/storage').set('pedido-de-exclusao', request);
  await openDeletion(OWNER);
  expect(await screen.findByText('Pedido enviado em 20/12/2026')).toBeTruthy();
  await act(async () => screen.unmount());
  deviceValues('@/lib/storage').set('pedido-de-exclusao', { ...request, userId: 'u-outra' });
  await openDeletion(OWNER);
  expect(await screen.findByText(/Você é titular de/)).toBeTruthy();
  expect(screen.queryByText('Pedido enviado em 20/12/2026')).toBeNull();
});

test('único administrador vê o motivo e o caminho, sem o botão de excluir', async () => {
  await openDeletion(BLOCKED);
  expect(await screen.findByText('Ainda não é possível excluir a conta')).toBeTruthy();
  expect(screen.getByText(LAST_ADMIN.message)).toBeTruthy();
  expect(screen.queryByTestId('continuar')).toBeNull();
  await fireEvent.press(screen.getByText('Abrir Usuários e acessos'));
  await waitFor(() => expect(screen).toHavePathname('/configuracoes/usuarios'));
});

test('situação que mudou entre a abertura e a confirmação atualiza a tela', async () => {
  await openDeletion(deletion, {
    [POST]: new Refusal(422, 'LAST_ADMIN', LAST_ADMIN.message, { reasons: [LAST_ADMIN] }),
  });
  await fireEvent.press(await screen.findByTestId('continuar'));
  server.on({ 'GET /me/account-deletion': BLOCKED });
  await confirm('segredo');
  expect(await screen.findByText('Ainda não é possível excluir a conta')).toBeTruthy();
});

test('quem não sabe a senha recebe um código, depois de avisado de que sai de todos os aparelhos', async () => {
  await openDeletion(deletion);
  await fireEvent.press(await screen.findByTestId('continuar'));
  await fireEvent.press(await screen.findByText('Não sei minha senha'));
  await answerAlert('Continuar');
  await waitFor(() => expect(screen).toHavePathname('/recuperar-senha'));
  expect(server.sent(POST)).toEqual([]);
});

test('sem resposta do servidor, a tela mostra o erro e tenta de novo', async () => {
  await openDeletion(new Refusal(400, 'BAD_REQUEST', 'Falha de teste.'));
  expect(await screen.findByText('Falha de teste.')).toBeTruthy();
  server.on({ 'GET /me/account-deletion': deletion });
  await fireEvent.press(screen.getByText('Tentar novamente'));
  expect(await screen.findByTestId('continuar')).toBeTruthy();
});
