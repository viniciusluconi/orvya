import { usePushPermission } from '@/features/notificacoes/push';
import { NoticesScreen } from '@/features/perfil/NoticesScreen';
import { clearDevice, preferences } from '../dados/perfil';
import {
  act,
  fireEvent,
  ME,
  openScreen,
  person,
  Refusal,
  screen,
  server,
  waitFor,
  type ServerRequest,
} from '../telas';

jest.mock('@/features/notificacoes/push', () => ({
  usePushPermission: jest.fn(() => ({ status: 'granted', request: jest.fn() })),
}));
const permission = usePushPermission as jest.Mock;

const BOTH = 'Receber por email e na área de notificações';
const ALERTS = 'Receber apenas na área de notificações';

/** Servidor que junta o que recebe ao que já tinha, como o de verdade. */
const saving = () => {
  let current = structuredClone(preferences) as { notificationPrefs: Record<string, unknown> };
  return ({ body }: ServerRequest) => {
    const { notificationPrefs } = body as { notificationPrefs: Record<string, unknown> };
    const merged = { ...current.notificationPrefs };
    for (const [key, value] of Object.entries(notificationPrefs))
      merged[key] = typeof value === 'object' ? { ...(merged[key] as object), ...value } : value;
    current = { ...current, notificationPrefs: merged };
    return current;
  };
};

const openNotices = (answers = {}, me = ME) =>
  openScreen(
    '/perfil/notificacoes',
    { 'perfil/notificacoes': NoticesScreen },
    {
      'GET /me/preferences': preferences,
      'PUT /me/preferences': saving(),
      'GET /me/email-status': { blocked: false },
      ...answers,
    },
    { me },
  );

const openNotice = async (label: string) =>
  fireEvent.press(await screen.findByRole('button', { name: label }));
const sent = () =>
  server
    .sent('PUT /me/preferences')
    .map((request) => (request.body as { notificationPrefs: unknown }).notificationPrefs);

beforeEach(() => {
  clearDevice();
  permission.mockReturnValue({ status: 'granted', request: jest.fn() });
});

test('lista cada aviso com a escolha atual', async () => {
  await openNotices();
  expect(await screen.findByText('Andamentos')).toBeTruthy();
  expect(screen.getAllByText('E-mail, notificações e celular').length).toBeGreaterThan(0);
  expect(screen.getAllByText('Por e-mail, em dias úteis')).toHaveLength(2);
  expect(screen.getByText('Assinatura digital')).toBeTruthy();
  expect(screen.getByText('Pagamentos de boletos')).toBeTruthy();
  expect(server.missing).toEqual([]);
});

test('outro perfil não vê os avisos que nunca recebe', async () => {
  await openNotices(
    {},
    person({
      membership: { profile: 'SUPERVISED_LAWYER', canAccessFinancial: false, canAccessHonoraries: false },
      features: { odsign: false },
    }),
  );
  expect(await screen.findByText('Andamentos')).toBeTruthy();
  expect(screen.queryByText('Pagamentos de boletos')).toBeNull();
  expect(screen.queryByText('Assinatura digital')).toBeNull();
  expect(screen.getByText('Cliente visualizou')).toBeTruthy();
});

test('cada toque grava só o que mudou, no e-mail, na área de notificações e no celular', async () => {
  await openNotices();
  await openNotice('Andamentos');
  expect(await screen.findByText('Novos andamentos dos processos monitorados.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('radio', { name: BOTH }));
  await fireEvent.press(screen.getByRole('checkbox', { name: 'Processos que sou envolvido' }));
  await fireEvent(screen.getByLabelText('Receber no celular'), 'valueChange', false);
  await waitFor(() => expect(sent()).toHaveLength(3));
  expect(sent()).toEqual([
    { email: { movements: true }, inApp: { movements: true } },
    { movementsScope: { involved: true } },
    { push: { movements: false } },
  ]);
  expect(await screen.findByText('E-mail e notificações')).toBeTruthy();
});

test('os eventos da agenda gravam as três chaves juntas também no celular', async () => {
  await openNotices();
  await openNotice('Eventos da agenda');
  await fireEvent(await screen.findByLabelText('Receber no celular'), 'valueChange', false);
  await waitFor(() =>
    expect(sent()).toEqual([{ push: { events: false, hearings: false, deadlines: false } }]),
  );
});

test('com a área de notificações desligada, o celular fica indisponível e explica', async () => {
  await openNotices();
  await openNotice('Publicações');
  await fireEvent.press(
    await screen.findByRole('radio', { name: 'Não receber nem por email nem na área de notificações' }),
  );
  expect(await screen.findByText('Ligue a área de notificações para receber no celular.')).toBeTruthy();
  const phone = screen.getByLabelText('Receber no celular');
  expect(phone.props.disabled).toBe(true);
  expect(phone.props.value).toBe(false);
});

test('resumo diário e novidades são só por e-mail: sem a opção do celular', async () => {
  await openNotices();
  await openNotice('Compromissos do dia (agenda)');
  await fireEvent.press(await screen.findByRole('radio', { name: 'Receber por email todos os dias' }));
  expect(screen.queryByLabelText('Receber no celular')).toBeNull();
  await waitFor(() => expect(sent()).toEqual([{ dailyDigest: 'EVERY_DAY' }]));
});

test('a escolha aparece na hora e volta atrás quando o servidor recusa', async () => {
  let refuse: (refusal: Refusal) => void = () => undefined;
  await openNotices({ 'PUT /me/preferences': () => new Promise((resolve) => (refuse = resolve)) });
  await openNotice('Tarefas delegadas');
  const alerts = () => screen.getByRole('radio', { name: ALERTS });
  await fireEvent.press(alerts());
  await waitFor(() => expect(alerts().props.accessibilityState).toMatchObject({ checked: true }));
  await act(async () => refuse(new Refusal(500, 'INTERNAL', 'Falha de teste.')));
  expect(await screen.findByText('Falha de teste.')).toBeTruthy();
  await waitFor(() => expect(alerts().props.accessibilityState).toMatchObject({ checked: false }));
});

test('falha ao carregar mostra o erro, com tentar de novo', async () => {
  await openNotices({ 'GET /me/preferences': new Refusal(400, 'BAD_REQUEST', 'Falha de teste.') });
  expect(await screen.findByText('Falha de teste.')).toBeTruthy();
  server.on({ 'GET /me/preferences': preferences });
  await fireEvent.press(screen.getByText('Tentar novamente'));
  expect(await screen.findByText('Andamentos')).toBeTruthy();
});

describe('avisos que não chegam', () => {
  test.each([
    ['denied', 'As notificações estão desligadas no iPhone.', 'Abrir Ajustes'],
    ['undetermined', 'Receba os avisos no iPhone', 'Ativar notificações'],
  ])('permissão do iPhone %s', async (status, title, action) => {
    const request = jest.fn();
    permission.mockReturnValue({ status, request });
    await openNotices();
    expect(await screen.findByText(title)).toBeTruthy();
    await fireEvent.press(screen.getByText(action));
    expect(request).toHaveBeenCalledTimes(1);
  });

  test('e-mails voltando: explica e libera de novo', async () => {
    await openNotices({
      'GET /me/email-status': {
        blocked: true,
        reason: 'SOFT_BOUNCE',
        detail: '452 mailbox full',
        since: null,
      },
      'POST /me/email-status/release': { blocked: false },
    });
    expect(
      await screen.findByText(/recusou as últimas mensagens \(caixa cheia ou indisponível\)/),
    ).toBeTruthy();
    expect(screen.queryByText(/452/)).toBeNull();
    await fireEvent.press(screen.getByText('Já corrigi, voltar a enviar'));
    expect(
      await screen.findByText('Pronto. Os próximos e-mails do Orvya voltam a ser enviados.'),
    ).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('Já corrigi, voltar a enviar')).toBeNull());
  });
});
