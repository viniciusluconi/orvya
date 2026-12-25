import * as Clipboard from 'expo-clipboard';
import * as LocalAuthentication from 'expo-local-authentication';
import type { ComponentType } from 'react';
import { NameForm } from '@/features/perfil/NameForm';
import { PasswordForm } from '@/features/perfil/PasswordForm';
import { PhoneForm } from '@/features/perfil/PhoneForm';
import { ProfileScreen } from '@/features/perfil/ProfileScreen';
import { pickPhotos, takePhoto } from '@/lib/files';
import { openExternalLink } from '@/lib/links';
import type { Me } from '@/lib/me';
import { requestAppleCredential } from '@/lib/sign-in';
import { answerAlert, clearDevice, deviceValues, holdDialogs, preferences, privacy } from '../dados/perfil';
import { chooseFromMenus, openedMenus } from '../menu';
import { fireEvent, ME, openScreen, person, Refusal, screen, server, waitFor } from '../telas';

jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));
jest.mock('expo-local-authentication', () => ({
  AuthenticationType: { FINGERPRINT: 1, FACIAL_RECOGNITION: 2 },
  hasHardwareAsync: jest.fn(async () => true),
  isEnrolledAsync: jest.fn(async () => false),
  supportedAuthenticationTypesAsync: jest.fn(async () => [2]),
  authenticateAsync: jest.fn(async () => ({ success: true })),
}));
jest.mock('@/lib/links', () => ({
  ...jest.requireActual('@/lib/links'),
  openExternalLink: jest.fn(async () => undefined),
}));
jest.mock('@/lib/files', () => ({
  clearOpenedFiles: jest.fn(),
  pickPhotos: jest.fn(),
  takePhoto: jest.fn(),
  appendFile: (form: FormData, field: string, file: { name: string }) =>
    form.append(field, new Blob(['foto']), file.name),
}));
jest.mock('@/lib/sign-in', () => ({
  ...jest.requireActual('@/lib/sign-in'),
  appleSignInAvailable: async () => process.env.EXPO_PUBLIC_APPLE_SIGN_IN === '1',
  requestAppleCredential: jest.fn(),
}));

const PHOTO = { uri: 'file:///foto.jpg', name: 'foto.jpg', mime: 'image/jpeg', size: 200_000 };
const GOOGLE = { email: 'carla.google@exemplo.com.br', linkedAt: '2026-11-03T15:20:00.000Z' };

const openProfile = (user: Partial<Me['user']> = {}, answers = {}) =>
  openScreen(
    '/perfil',
    {
      'perfil/index': ProfileScreen as ComponentType,
      'perfil/nome': NameForm,
      'perfil/celular': PhoneForm,
      'perfil/senha': PasswordForm,
    },
    { 'GET /me/privacy': privacy, ...answers },
    {
      me: person({ user }),
      others: ['perfil/notificacoes', 'perfil/acessos', 'perfil/excluir-conta', 'recuperar-senha'],
    },
  );

const button = (name: string) => screen.findByRole('button', { name });

beforeEach(() => {
  clearDevice();
  holdDialogs();
});
afterEach(() => {
  delete process.env.EXPO_PUBLIC_APPLE_SIGN_IN;
});

test('mostra os dados da pessoa e leva a cada parte do perfil', async () => {
  await openProfile({ phone: '45999991234', google: GOOGLE });
  expect(await screen.findByText('(45) 99999-1234')).toBeTruthy();
  expect(screen.getByText('carla@exemplo.com.br')).toBeTruthy();
  expect(screen.getByText('Para alterar, procure o suporte.')).toBeTruthy();
  expect(screen.getByText('carla.google@exemplo.com.br')).toBeTruthy();
  expect(screen.getByText('Conectada em 03/11/2026, 12:20')).toBeTruthy();
  // Sem o recurso na assinatura do app e sem conexão feita antes, o ID Apple não aparece.
  expect(screen.queryByText('ID Apple')).toBeNull();
  await fireEvent.press(screen.getByText('Excluir minha conta'));
  await waitFor(() => expect(screen).toHavePathname('/perfil/excluir-conta'));
  expect(server.missing).toEqual([]);
});

describe('dados pessoais', () => {
  test('o nome é salvo sem apagar o apelido, e a tela mostra o novo', async () => {
    await openProfile({ nickname: 'Carlinha' }, { 'PUT /me/profile': {} });
    await fireEvent.press(await button('Alterar nome'));
    await fireEvent.changeText(await screen.findByTestId('nome'), 'C');
    await fireEvent.press(screen.getByText('Salvar'));
    expect(screen.getByText('Informe seu nome.')).toBeTruthy();
    server.on({ 'GET /auth/me': person({ user: { name: 'Carla Mendes Prado' } }) });
    await fireEvent.changeText(screen.getByTestId('nome'), ' Carla Mendes Prado ');
    await fireEvent.press(screen.getByText('Salvar'));
    await waitFor(() => expect(screen).toHavePathname('/perfil'));
    expect(server.sent('PUT /me/profile').map((request) => request.body)).toEqual([
      { name: 'Carla Mendes Prado', nickname: 'Carlinha' },
    ]);
    expect(await screen.findByLabelText('Nome, Carla Mendes Prado')).toBeTruthy();
    expect(screen.getByText('Perfil atualizado.')).toBeTruthy();
  });

  test('o celular vai só com os números; telefone fixo e recusa do servidor ficam no campo', async () => {
    await openProfile({}, { 'PUT /auth/phone': { phone: '45999991234' } });
    await fireEvent.press(await button('Informar celular'));
    await fireEvent.changeText(await screen.findByTestId('celular'), '4533334444');
    await fireEvent.press(screen.getByText('Salvar celular'));
    expect(screen.getByText('Informe um celular válido com DDD, como (45) 99999-9999.')).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('celular'), '+55 45 99999-1234');
    expect(screen.getByTestId('celular').props.value).toBe('(45) 99999-1234');
    server.on({
      'PUT /auth/phone': new Refusal(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
        fieldErrors: [{ path: 'phone', message: 'Celular em uso.' }],
      }),
    });
    await fireEvent.press(screen.getByText('Salvar celular'));
    expect(await screen.findByText('Celular em uso.')).toBeTruthy();
    server.on({ 'PUT /auth/phone': { phone: '45999991234' } });
    await fireEvent.press(screen.getByText('Salvar celular'));
    expect(await screen.findByText('Celular salvo.')).toBeTruthy();
    expect(server.sent('PUT /auth/phone')[1].body).toEqual({ phone: '45999991234' });
  });
});

describe('senha', () => {
  const type = async (current: string, next: string, confirmation = next) => {
    await fireEvent.changeText(await screen.findByTestId('senha-atual'), current);
    await fireEvent.changeText(screen.getByTestId('nova-senha'), next);
    await fireEvent.changeText(screen.getByTestId('confirmar-senha'), confirmation);
    await fireEvent.press(screen.getByText('Salvar'));
  };

  test('confere antes de enviar, mostra a recusa no campo e avisa que os outros acessos terminaram', async () => {
    await openProfile(
      {},
      {
        'PUT /auth/password': new Refusal(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
          fieldErrors: [{ path: 'currentPassword', message: 'Senha atual incorreta.' }],
        }),
      },
    );
    await fireEvent.press(await button('Alterar senha'));
    await type('', 'abc');
    expect(screen.getByText('Informe a senha atual')).toBeTruthy();
    expect(screen.getByText('A senha deve ter pelo menos 6 caracteres.')).toBeTruthy();
    await type('atual', 'Nova-Senha-7', 'Nova-Senha-8');
    expect(screen.getByText('As senhas não conferem.')).toBeTruthy();
    expect(server.sent('PUT /auth/password')).toEqual([]);
    await type('errada', 'Nova-Senha-7');
    expect(await screen.findByText('Senha atual incorreta.')).toBeTruthy();
    server.on({ 'PUT /auth/password': undefined });
    await type('atual', 'Nova-Senha-7');
    expect(await screen.findByText('Senha alterada. Os outros acessos foram encerrados.')).toBeTruthy();
    expect(server.sent('PUT /auth/password')[1].body).toEqual({
      currentPassword: 'atual',
      newPassword: 'Nova-Senha-7',
      confirm: 'Nova-Senha-7',
    });
  });

  test('quem não lembra a atual fecha o formulário e recebe um código, depois de avisado', async () => {
    await openProfile();
    await fireEvent.press(await button('Alterar senha'));
    await fireEvent.press(await screen.findByText('Não sei minha senha'));
    await waitFor(() => expect(screen).toHavePathname('/perfil'));
    await answerAlert('Continuar');
    await waitFor(() =>
      expect(screen).toHavePathnameWithParams('/recuperar-senha?email=carla%40exemplo.com.br'),
    );
  });

  test('conta criada só com o Google define a senha pelo código', async () => {
    await openProfile({ hasPassword: false, google: GOOGLE });
    await fireEvent.press(await button('Definir senha'));
    await answerAlert('Cancelar');
    expect(screen).toHavePathname('/perfil');
    // Desconectar também depende da senha: em vez de um campo sem resposta possível, o caminho para criar uma.
    await fireEvent.press(await button('Desconectar conta Google'));
    expect(screen.queryByText('Desconectar conta Google')).toBeNull();
    await answerAlert('Continuar');
    await waitFor(() => expect(screen).toHavePathname('/recuperar-senha'));
  });
});

describe('contas conectadas', () => {
  const confirmWith = async (password: string) => {
    await fireEvent.changeText(await screen.findByTestId('senha-atual'), password);
    await fireEvent.press(screen.getByTestId('confirmar'));
  };

  test('desconectar o Google pede a senha e mostra a recusa no campo', async () => {
    await openProfile(
      { google: GOOGLE },
      {
        'DELETE /auth/google/link': new Refusal(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
          fieldErrors: [{ path: 'password', message: 'Senha incorreta.' }],
        }),
      },
    );
    await fireEvent.press(await button('Desconectar conta Google'));
    await confirmWith('');
    expect(screen.getByText('Informe sua senha atual.')).toBeTruthy();
    await confirmWith('errada');
    expect(await screen.findByText('Senha incorreta.')).toBeTruthy();
    server.on({ 'DELETE /auth/google/link': undefined, 'GET /auth/me': ME });
    await confirmWith('segredo');
    expect(await screen.findByText('Conta Google desconectada.')).toBeTruthy();
    expect(server.sent('DELETE /auth/google/link')[1].body).toEqual({ password: 'segredo' });
    await waitFor(() => expect(screen.queryByText('Conta Google')).toBeNull());
  });

  test('conexão alterada em outro aparelho atualiza a linha em vez de falar em recarregar a página', async () => {
    await openProfile(
      { apple: { email: null, linkedAt: null } },
      { 'DELETE /auth/apple/link': new Refusal(409, 'APPLE_LINK_CHANGED', 'Atualize a tela') },
    );
    expect(await screen.findByText('Conectado')).toBeTruthy();
    await fireEvent.press(await button('Desconectar ID Apple'));
    await confirmWith('segredo');
    expect(await screen.findByText('A conta conectada mudou. Confira e tente de novo.')).toBeTruthy();
  });

  test('conectar a Apple só com o recurso no app; desistir na folha dela não envia nada', async () => {
    process.env.EXPO_PUBLIC_APPLE_SIGN_IN = '1';
    const credential = requestAppleCredential as jest.Mock;
    credential.mockResolvedValueOnce(null);
    await openProfile({}, { 'POST /auth/apple/link': { apple: { email: null, linkedAt: null } } });
    await fireEvent.press(await button('Conectar ID Apple'));
    await confirmWith('segredo');
    await waitFor(() => expect(credential).toHaveBeenCalledTimes(1));
    expect(server.sent('POST /auth/apple/link')).toEqual([]);
    expect(screen.getByTestId('senha-atual').props.value).toBe('segredo');
    credential.mockResolvedValueOnce({ identityToken: 'credencial', authorizationCode: 'codigo' });
    await fireEvent.press(screen.getByTestId('confirmar'));
    expect(await screen.findByText('ID Apple conectado. Os outros acessos foram encerrados.')).toBeTruthy();
    expect(server.sent('POST /auth/apple/link')[0].body).toEqual({
      identityToken: 'credencial',
      authorizationCode: 'codigo',
      password: 'segredo',
    });
  });
});

describe('foto', () => {
  /** Abre o menu do botão da foto e escolhe uma opção. */
  const choosePhoto = async (option: string) => {
    chooseFromMenus(option);
    await fireEvent.press(await screen.findByTestId('foto'));
  };

  test('envia a foto escolhida e recusa a grande demais', async () => {
    await openProfile({}, { 'POST /me/photo': { hasPhoto: true } });
    (pickPhotos as jest.Mock).mockResolvedValueOnce([{ ...PHOTO, size: 6 * 1024 * 1024 }]);
    await choosePhoto('Escolher das fotos');
    expect(openedMenus.at(-1)?.options).toEqual(['Tirar foto', 'Escolher das fotos']);
    expect(await screen.findByText('Escolha uma imagem de até 5 MB.')).toBeTruthy();
    expect(server.sent('POST /me/photo')).toEqual([]);
    (takePhoto as jest.Mock).mockResolvedValueOnce([PHOTO]);
    server.on({ 'GET /auth/me': person({ user: { hasPhoto: true } }) });
    await choosePhoto('Tirar foto');
    expect(await screen.findByText('Foto atualizada.')).toBeTruthy();
    expect(takePhoto).toHaveBeenCalledWith({ square: true });
    expect((server.sent('POST /me/photo')[0].body as FormData).get('file')).toBeTruthy();
    expect(await screen.findByText('Alterar foto')).toBeTruthy();
  });

  test('desistir da escolha não faz nada, e a recusa do servidor vira aviso', async () => {
    await openProfile(
      {},
      {
        'POST /me/photo': new Refusal(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
          fieldErrors: [{ path: 'file', message: 'Formato inválido. Envie uma imagem JPG, PNG ou WEBP.' }],
        }),
      },
    );
    (pickPhotos as jest.Mock).mockResolvedValueOnce([]);
    await choosePhoto('Escolher das fotos');
    expect(server.sent('POST /me/photo')).toEqual([]);
    (pickPhotos as jest.Mock).mockResolvedValueOnce([PHOTO]);
    await choosePhoto('Escolher das fotos');
    expect(await screen.findByText('Formato inválido. Envie uma imagem JPG, PNG ou WEBP.')).toBeTruthy();
  });

  test('remover pergunta antes', async () => {
    await openProfile({ hasPhoto: true }, { 'DELETE /me/photo': undefined });
    await choosePhoto('Remover foto');
    expect(openedMenus.at(-1)?.destructive).toEqual(['Remover foto']);
    expect(server.sent('DELETE /me/photo')).toEqual([]);
    server.on({ 'GET /auth/me': ME });
    await answerAlert('Remover');
    expect(await screen.findByText('Foto removida.')).toBeTruthy();
    expect(await screen.findByText('Enviar foto')).toBeTruthy();
  });
});

describe('acesso com Face ID', () => {
  const enrolled = LocalAuthentication.isEnrolledAsync as jest.Mock;
  const authenticate = LocalAuthentication.authenticateAsync as jest.Mock;
  const stored = () => deviceValues('@/lib/storage').get('bloqueio-biometrico');

  test('sem rosto nem digital no aparelho, a opção não aparece', async () => {
    enrolled.mockResolvedValue(false);
    await openProfile();
    expect(await screen.findByText('Acessos')).toBeTruthy();
    expect(screen.queryByText(/^Acesso com/)).toBeNull();
  });

  test('liga e desliga só depois de confirmar a identidade', async () => {
    enrolled.mockResolvedValue(true);
    await openProfile();
    const toggle = await screen.findByLabelText('Acesso com Face ID');
    authenticate.mockResolvedValueOnce({ success: false, error: 'user_cancel' });
    await fireEvent(toggle, 'valueChange', true);
    expect(stored()).toBeUndefined();
    await fireEvent(toggle, 'valueChange', true);
    await waitFor(() => expect(stored()).toBe(true));
    expect(screen.getByLabelText('Acesso com Face ID').props.value).toBe(true);
    await fireEvent(screen.getByLabelText('Acesso com Face ID'), 'valueChange', false);
    await waitFor(() => expect(stored()).toBeUndefined());
  });

  test('ligado e, depois, sem o rosto no aparelho, ainda dá para desligar', async () => {
    enrolled.mockResolvedValue(false);
    deviceValues('@/lib/storage').set('bloqueio-biometrico', true);
    await openProfile();
    const toggle = await screen.findByLabelText('Acesso com Face ID');
    expect(toggle.props.value).toBe(true);
    // Sem nada para conferir no aparelho, a pergunta não teria resposta.
    authenticate.mockResolvedValue({ success: false, error: 'passcode_not_set' });
    await fireEvent(toggle, 'valueChange', false);
    await waitFor(() => expect(stored()).toBeUndefined());
  });
});

describe('preferências e privacidade', () => {
  test('o fuso escolhido é gravado e recarrega o que estava na tela', async () => {
    await openProfile({}, { 'PUT /me/preferences': { ...preferences, timezone: 'America/Manaus' } });
    await fireEvent.press(await screen.findByText('Fuso horário'));
    const before = server.sent('GET /me/privacy').length;
    server.on({ 'GET /auth/me': { ...ME, preferences: { ...ME.preferences, timezone: 'America/Manaus' } } });
    await fireEvent.press(await screen.findByText('Manaus (AM)'));
    expect(await screen.findByText('Fuso horário atualizado.')).toBeTruthy();
    expect(server.sent('PUT /me/preferences')[0].body).toEqual({ timezone: 'America/Manaus' });
    await waitFor(() => expect(server.sent('GET /me/privacy').length).toBeGreaterThan(before));
  });

  test('o endereço da agenda só é pedido ao abrir a folha, e abre no Calendário', async () => {
    const ical = {
      url: 'https://app.orvya.net/api/v1/ical/abc.ics',
      webcalUrl: 'webcal://app.orvya.net/api/v1/ical/abc.ics',
    };
    await openProfile({}, { 'GET /me/ical-url': ical });
    const entry = await screen.findByText('Agenda no Calendário do iPhone');
    expect(server.sent('GET /me/ical-url')).toEqual([]);
    await fireEvent.press(entry);
    await fireEvent.press(await screen.findByText('Copiar link'));
    expect(Clipboard.setStringAsync).toHaveBeenCalledWith(ical.url);
    await fireEvent.press(screen.getByText('Adicionar ao Calendário'));
    expect(openExternalLink).toHaveBeenCalledWith(ical.webcalUrl);
  });

  test('a escolha de privacidade grava no toque e volta quando o servidor recusa', async () => {
    const since = '2026-12-22T17:30:00.000Z';
    await openProfile({}, { 'PUT /me/privacy': { adMeasurementOptOut: true, since } });
    const label = 'Não usar meus dados na medição de anúncios';
    await fireEvent(await screen.findByLabelText(label), 'valueChange', true);
    expect(await screen.findByText('Seus dados não serão usados na medição de anúncios.')).toBeTruthy();
    expect(server.sent('PUT /me/privacy')[0].body).toEqual({ adMeasurementOptOut: true });
    expect(await screen.findByText(/Escolha registrada em 22\/12\/2026, 14:30/)).toBeTruthy();
    server.on({ 'PUT /me/privacy': new Refusal(500, 'INTERNAL', 'Não foi possível concluir a operação.') });
    await fireEvent(screen.getByLabelText(label), 'valueChange', false);
    expect(await screen.findByText('Não foi possível concluir a operação.')).toBeTruthy();
    expect(screen.getByLabelText(label).props.value).toBe(true);
  });

  test('falha só na privacidade não derruba a tela, e dá para tentar de novo', async () => {
    await openProfile({}, { 'GET /me/privacy': new Refusal(400, 'BAD_REQUEST', 'Falha de teste.') });
    expect(await screen.findByText('Falha de teste.')).toBeTruthy();
    expect(screen.getByText('Contato e acesso')).toBeTruthy();
    server.on({ 'GET /me/privacy': privacy });
    await fireEvent.press(screen.getByText('Tentar novamente'));
    expect(await screen.findByLabelText('Não usar meus dados na medição de anúncios')).toBeTruthy();
  });
});
