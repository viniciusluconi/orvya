import { router, Stack, type Href } from 'expo-router';
import { Alert, Linking, Text, View, type AlertButton } from 'react-native';
import AppLayout, { unstable_settings } from '@/app/(app)/_layout';
import { useUnsavedGuard } from '@/components/FormScreen';
import { NotificationsScreen } from '@/features/notificacoes/NotificationsScreen';
import { useAuth } from '@/lib/auth';
import type { Me } from '@/lib/me';
import { storage } from '@/lib/storage';
import {
  alert,
  deadline,
  discontinued,
  followAppState,
  inbox,
  phone,
  pushPayload,
} from '../dados/notificacoes';
import { chooseFromMenus } from '../menu';
import { freezeToday } from '../relogio';
import { act, fireEvent, ME, openScreen, Refusal, screen, server, waitFor } from '../telas';

jest.mock('expo-device', () => ({ isDevice: true }));
jest.mock(
  'expo-notifications',
  () => jest.requireActual<typeof import('../dados/notificacoes')>('../dados/notificacoes').expoNotifications,
);
const mockEnvironment = jest.fn<Promise<string | null>, []>();
jest.mock('expo-application', () => ({
  nativeApplicationVersion: '1.0.0',
  nativeBuildVersion: '7',
  getIosPushNotificationServiceEnvironmentAsync: () => mockEnvironment(),
}));

const OFFICES = [
  ...ME.memberships,
  { tenantId: 't-lima', tenantName: 'Lima Advogados', tenantStatus: 'ACTIVE' as const },
];
const TWO_OFFICES: Me = { ...ME, memberships: OFFICES };
const DEVICE = {
  token: phone.token,
  environment: 'production',
  platform: 'IOS',
  appVersion: '1.0.0 (7)',
};

let app: ReturnType<typeof followAppState>;

/** A pilha de dentro do app, com o que roda por trás dela. */
function Layout() {
  const { signOut, unlock } = useAuth();
  return (
    <>
      <AppLayout />
      <Text onPress={() => void signOut().catch(() => undefined)}>Sair</Text>
      <Text onPress={unlock}>Desbloquear</Text>
    </>
  );
}
function UnsavedForm() {
  useUnsavedGuard(true);
  return <Text>Formulário</Text>;
}
const Blank = () => <View />;

function open(
  url = '/agenda',
  { me = ME, answers = {} }: { me?: Me; answers?: Parameters<typeof openScreen>[2] } = {},
) {
  return openScreen(
    url,
    {
      '(app)/_layout': { default: Layout, unstable_settings } as never,
      '(app)/(abas)/_layout': Stack as never,
      '(app)/(abas)/agenda': Blank,
      '(app)/notificacoes': NotificationsScreen,
      '(app)/atividades/[id]': Blank,
      '(app)/processos/[id]': Blank,
      '(app)/processos/(folha)/novo': UnsavedForm,
    },
    {
      ...inbox([deadline, discontinued]).answers,
      'GET /alerts/a-geral': discontinued,
      'GET /events/stream': undefined,
      'POST /me/devices': undefined,
      'DELETE /me/devices/:token': undefined,
      'POST /auth/logout': undefined,
      ...answers,
    },
    { me },
  );
}
const calls = () => server.requests.map(({ method, path }) => `${method} ${path}`);
const devices = () => server.sent('POST /me/devices').map(({ body }) => body);
const settle = (ms = 0) => act(async () => jest.advanceTimersByTimeAsync(ms));
const leave = async () => {
  await fireEvent.press(screen.getByText('Sair'));
  await waitFor(() => expect(screen.queryByText('Sair')).toBeNull());
};

/** O registro do aparelho vale para o app inteiro: cada teste termina com a saída, e o próximo começa do zero. */
const scenario = (name: string, run: () => Promise<void>) =>
  test(name, async () => {
    await run();
    expect(server.missing).toEqual([]);
    server.offline = false;
    if (screen.queryByText('Sair')) await leave();
  });

beforeEach(() => {
  freezeToday();
  phone.reset();
  mockEnvironment.mockReset().mockResolvedValue(null);
  for (const key of ['avisos-de', 'convite-avisos', 'bloqueio-biometrico']) storage.remove(key);
  app = followAppState();
});
afterEach(() => jest.restoreAllMocks());

describe('permissão', () => {
  beforeEach(() => {
    phone.permission = 'undetermined';
  });

  scenario('nada é perguntado na abertura; o convite fica nas Notificações', async () => {
    await open();
    await settle(5_000);
    expect(phone.permission).toBe('undetermined');
    expect(devices()).toEqual([]);
    await act(async () => router.navigate('/notificacoes' as Href));
    expect(await screen.findByText('Receba os avisos neste iPhone')).toBeTruthy();
    await fireEvent.press(screen.getByText('Ativar notificações'));
    await waitFor(() => expect(devices()).toEqual([DEVICE]));
    expect(screen.queryByText('Receba os avisos neste iPhone')).toBeNull();
  });

  scenario('quem recusa vê como ligar depois, nos Ajustes, e a volta ao app já vale', async () => {
    const settings = jest.spyOn(Linking, 'openSettings').mockResolvedValue();
    phone.answer = 'denied';
    await open('/notificacoes');
    await fireEvent.press(await screen.findByText('Ativar notificações'));
    expect(await screen.findByText('As notificações estão desligadas no iPhone.')).toBeTruthy();
    expect(devices()).toEqual([]);
    await fireEvent.press(screen.getByText('Abrir Ajustes'));
    expect(settings).toHaveBeenCalledTimes(1);
    phone.permission = 'granted';
    await act(async () => app('active'));
    await waitFor(() => expect(devices()).toEqual([DEVICE]));
    expect(screen.queryByText('As notificações estão desligadas no iPhone.')).toBeNull();
  });

  scenario('"Agora não" vale por um mês', async () => {
    await open('/notificacoes');
    await fireEvent.press(await screen.findByText('Agora não'));
    expect(screen.queryByText('Receba os avisos neste iPhone')).toBeNull();
    expect(phone.permission).toBe('undetermined');
    await leave();
    await open('/notificacoes');
    await screen.findByText('Hoje');
    expect(screen.queryByText('Receba os avisos neste iPhone')).toBeNull();
    await leave();
    storage.set('convite-avisos', Date.now() - 31 * 86_400_000);
    await open('/notificacoes');
    expect(await screen.findByText('Receba os avisos neste iPhone')).toBeTruthy();
  });
});

describe('registro do aparelho', () => {
  scenario('com permissão, registra ao entrar e a cada endereço novo', async () => {
    await open();
    await waitFor(() => expect(devices()).toEqual([DEVICE]));
    await act(async () => app('active'));
    expect(devices()).toHaveLength(1);
    await act(async () => phone.renew('ef'.repeat(32)));
    await waitFor(() => expect(devices().at(-1)).toEqual({ ...DEVICE, token: 'ef'.repeat(32) }));
    expect(devices()).toHaveLength(2);
  });

  scenario('um build de desenvolvimento usa o serviço de testes da Apple', async () => {
    mockEnvironment.mockResolvedValue('development');
    await open();
    await waitFor(() => expect(devices()).toEqual([{ ...DEVICE, environment: 'sandbox' }]));
  });

  scenario('sem conseguir registrar, tenta de novo quando o app volta à frente', async () => {
    await open('/agenda', { answers: { 'POST /me/devices': new Refusal(503, 'ERRO', 'Em manutenção.') } });
    await waitFor(() => expect(devices()).toHaveLength(1));
    // É conveniência: a pessoa não vê erro.
    expect(screen.queryByText('Em manutenção.')).toBeNull();
    server.on({ 'POST /me/devices': undefined });
    await act(async () => app('active'));
    await waitFor(() => expect(devices()).toHaveLength(2));
    await act(async () => app('active'));
    expect(devices()).toHaveLength(2);
  });

  scenario('avisos desligados nos Ajustes com a sessão fechada não voltam na próxima entrada', async () => {
    await open();
    await waitFor(() => expect(devices()).toHaveLength(1));
    await leave();
    phone.permission = 'denied';
    await open();
    await settle(1_000);
    expect(devices()).toHaveLength(1);
  });

  scenario('quem acessa a conta pelo suporte não recebe os avisos dela', async () => {
    await open('/agenda', { me: { ...ME, impersonation: { mode: 'READ_ONLY' } as Me['impersonation'] } });
    await settle(1_000);
    expect(devices()).toEqual([]);
  });
});

describe('saída', () => {
  scenario('o servidor tira o aparelho antes do fim da sessão, e o iPhone fica limpo', async () => {
    phone.delivered = ['a-prazo'];
    await open();
    await waitFor(() => expect(devices()).toHaveLength(1));
    await waitFor(() => expect(phone.badge).toBe(2));
    await leave();
    expect(calls().slice(-2)).toEqual([`DELETE /me/devices/${phone.token}`, 'POST /auth/logout']);
    expect(phone).toMatchObject({ badge: 0, delivered: [], registered: true });
    expect(storage.get('avisos-de')).toBeUndefined();
  });

  scenario('uma falha ao tirar o aparelho não impede a saída, e ele deixa de receber avisos', async () => {
    await open('/agenda', { answers: { 'DELETE /me/devices/:token': new Refusal(500) } });
    await waitFor(() => expect(devices()).toHaveLength(1));
    await leave();
    expect(calls().at(-1)).toBe('POST /auth/logout');
    expect(phone.registered).toBe(false);
  });

  scenario('sem resposta, a saída espera no máximo 3 segundos', async () => {
    await open('/agenda', {
      answers: { 'DELETE /me/devices/:token': () => new Promise(() => undefined) },
    });
    await waitFor(() => expect(devices()).toHaveLength(1));
    await fireEvent.press(screen.getByText('Sair'));
    await settle(2_900);
    expect(server.sent('POST /auth/logout')).toHaveLength(0);
    await settle(200);
    expect(server.sent('POST /auth/logout')).toHaveLength(1);
    expect(screen.queryByText('Sair')).toBeNull();
  });

  scenario('se a saída falhar, o aparelho volta a ser registrado', async () => {
    await open('/agenda', { answers: { 'POST /auth/logout': new Refusal(503) } });
    await waitFor(() => expect(devices()).toHaveLength(1));
    await fireEvent.press(screen.getByText('Sair'));
    await waitFor(() => expect(server.sent('POST /auth/logout')).toHaveLength(1));
    expect(devices()).toHaveLength(1);
    await act(async () => app('active'));
    await waitFor(() => expect(devices()).toHaveLength(2));
    server.on({ 'POST /auth/logout': undefined });
  });

  scenario('com a sessão vencida, os avisos continuam chegando para a mesma pessoa', async () => {
    await open();
    await waitFor(() => expect(devices()).toHaveLength(1));
    server.on({ 'GET /alerts/counts': new Refusal(401, 'UNAUTHENTICATED', 'Sua sessão expirou.') });
    await settle(61_000);
    await waitFor(() => expect(screen.queryByText('Sair')).toBeNull());
    expect(phone).toMatchObject({ badge: 0, registered: true });
    expect(storage.get('avisos-de')).toBe('u-carla');

    // Se quem entrar depois for outra pessoa, o que chegou nesse meio-tempo sai do iPhone.
    Object.assign(phone, { badge: 9, delivered: ['a-prazo'] });
    await open('/agenda', { me: { ...TWO_OFFICES, user: { ...ME.user, id: 'u-paulo' } } });
    await waitFor(() => expect(storage.get('avisos-de')).toBe('u-paulo'));
    await settle(100);
    expect(phone).toMatchObject({ badge: 2, delivered: [] });
  });
});

describe('aviso tocado', () => {
  scenario('com o app aberto, abre o registro e marca como lida', async () => {
    await open();
    await waitFor(() => expect(devices()).toHaveLength(1));
    await act(async () => phone.tap(pushPayload()));
    await waitFor(() => expect(screen).toHavePathname('/atividades/t-contestacao'));
    expect(server.sent('POST /alerts/a-prazo/read').map(({ body }) => body)).toEqual([{}]);
  });

  scenario('com o app fechado, abre o registro depois de carregar a pessoa, uma vez só', async () => {
    phone.tap(pushPayload({ link: null, movementMatterId: 'p-souza' }));
    await open();
    await waitFor(() => expect(screen).toHavePathname('/processos/p-souza'));
    expect(screen).toHaveSearchParams({ id: 'p-souza', secao: 'andamentos' });
    await leave();
    await open();
    await settle(1_000);
    expect(screen).toHavePathname('/agenda');
  });

  scenario('sem tela no app, abre as Notificações com o texto', async () => {
    await open();
    await act(async () => phone.tap(pushPayload({ alertId: 'a-geral', link: null })));
    await waitFor(() => expect(screen).toHavePathname('/notificacoes'));
    expect(await screen.findAllByText(/estão preservados até 20\/01\/2027/)).toHaveLength(2);
  });

  scenario('de outro escritório, troca antes de abrir', async () => {
    await open('/notificacoes', {
      me: TWO_OFFICES,
      answers: {
        'POST /auth/switch-tenant': () => {
          server.on({
            'GET /auth/me': {
              ...TWO_OFFICES,
              tenant: { ...ME.tenant!, id: 't-lima', name: 'Lima Advogados' },
            },
          });
        },
      },
    });
    await screen.findByText('Hoje');
    await act(async () => phone.tap(pushPayload({ tenantId: 't-lima' })));
    await waitFor(() => expect(screen).toHavePathname('/atividades/t-contestacao'));
    expect(server.sent('POST /auth/switch-tenant').map(({ body }) => body)).toEqual([{ tenantId: 't-lima' }]);
    expect(screen.getByText('Escritório alterado.')).toBeTruthy();
    expect(screen.getByText('Lima Advogados')).toBeTruthy();
    const order = calls();
    expect(order.indexOf('POST /alerts/a-prazo/read')).toBeGreaterThan(
      order.indexOf('POST /auth/switch-tenant'),
    );
    // As telas do escritório anterior não ficam por baixo.
    await act(async () => router.back());
    expect(screen).toHavePathname('/agenda');
  });

  scenario('com o app bloqueado, espera o desbloqueio; uma folha não aparece por cima dele', async () => {
    storage.set('bloqueio-biometrico', true);
    phone.tap(pushPayload());
    await open();
    await settle(1_000);
    expect(screen).toHavePathname('/agenda');
    await fireEvent.press(screen.getByText('Desbloquear'));
    await waitFor(() => expect(screen).toHavePathname('/atividades/t-contestacao'));

    await act(async () => router.back());
    await act(async () => app('background'));
    await settle(61_000);
    // O toque é entregue antes de o app voltar à frente.
    await act(async () => phone.tap(pushPayload({ link: '/app/matters/p-souza' })));
    await act(async () => app('active'));
    await settle(1_000);
    expect(screen).toHavePathname('/agenda');
    await fireEvent.press(screen.getByText('Desbloquear'));
    await waitFor(() => expect(screen).toHavePathname('/processos/p-souza'));
  });

  scenario('se a troca falhar, fica onde estava e diz o motivo', async () => {
    await open('/agenda', {
      me: TWO_OFFICES,
      answers: { 'POST /auth/switch-tenant': new Refusal(403, 'FORBIDDEN', 'Você não participa mais.') },
    });
    await act(async () => phone.tap(pushPayload({ tenantId: 't-lima' })));
    expect(await screen.findByText('Você não participa mais.')).toBeTruthy();
    expect(screen).toHavePathname('/agenda');
    expect(server.sent('POST /alerts/a-prazo/read')).toHaveLength(0);
  });

  scenario('de um escritório de que a pessoa saiu, abre só a lista', async () => {
    await open();
    await act(async () => phone.tap(pushPayload({ tenantId: 't-antigo' })));
    await waitFor(() => expect(screen).toHavePathname('/notificacoes'));
    expect(server.sent('POST /alerts/a-prazo/read')).toHaveLength(0);
  });

  scenario('de quem usou este iPhone antes, não abre nada', async () => {
    storage.set('avisos-de', 'u-outra');
    phone.permission = 'denied';
    phone.tap(pushPayload());
    await open();
    await settle(1_000);
    expect(screen).toHavePathname('/agenda');
    expect(server.sent('POST /alerts/a-prazo/read')).toHaveLength(0);
  });

  scenario('com um formulário não salvo, pergunta antes de sair dele', async () => {
    const answer = jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => {
      (buttons as AlertButton[]).find(({ style }) => style === 'cancel')?.onPress?.();
    });
    await open('/processos/novo');
    await screen.findByText('Formulário');
    await act(async () => phone.tap(pushPayload()));
    expect(answer).toHaveBeenCalledTimes(1);
    expect(screen).toHavePathname('/processos/novo');
    answer.mockImplementation((_t, _m, buttons) => {
      (buttons as AlertButton[]).find(({ style }) => style !== 'cancel')?.onPress?.();
    });
    await act(async () => phone.tap(pushPayload()));
    await waitFor(() => expect(screen).toHavePathname('/atividades/t-contestacao'));
    // O formulário descartado não fica por baixo.
    await act(async () => router.back());
    expect(screen).toHavePathname('/agenda');
  });
});

describe('aviso que chega com o app aberto', () => {
  const SHOWN = {
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: true,
  };
  const HIDDEN = { ...SHOWN, shouldShowBanner: false, shouldShowList: false };

  scenario('aparece em silêncio e atualiza as notificações', async () => {
    await open();
    await settle(100);
    const before = server.sent('GET /alerts/counts').length;
    let shown: unknown;
    await act(async () => {
      shown = await phone.receive(pushPayload());
    });
    expect(shown).toEqual(SHOWN);
    await waitFor(() => expect(server.sent('GET /alerts/counts').length).toBe(before + 1));
  });

  scenario('na lista ou no próprio registro, só os dados mudam', async () => {
    await open('/notificacoes');
    await screen.findByText('Hoje');
    expect(await phone.receive(pushPayload())).toEqual(HIDDEN);
    await act(async () => router.push('/atividades/t-contestacao' as Href));
    expect(await phone.receive(pushPayload())).toEqual(HIDDEN);
    expect(await phone.receive(pushPayload({ link: '/app/matters/p-souza' }))).toEqual(SHOWN);
    // De outro escritório, a pessoa precisa ver.
    expect(await phone.receive(pushPayload({ tenantId: 't-lima' }))).toEqual(SHOWN);
  });
});

describe('número no ícone', () => {
  scenario('acompanha as não lidas, e a leitura tira o aviso da Central de Notificações', async () => {
    phone.delivered = ['a-prazo', 'a-geral'];
    await open('/notificacoes');
    await waitFor(() => expect(phone.badge).toBe(2));
    await screen.findByText('Hoje');
    await fireEvent.press(screen.getAllByLabelText('Marcar como lida', { includeHiddenElements: true })[0]);
    await waitFor(() => expect(phone.badge).toBe(1));
    expect(phone.delivered).toEqual(['a-geral']);
    chooseFromMenus('Marcar todas como lidas');
    await fireEvent.press(await screen.findByRole('button', { name: 'Mais opções' }));
    await waitFor(() => expect(phone.badge).toBe(0));
    expect(phone.delivered).toEqual([]);
  });

  scenario('com mais de um escritório, só desconta o que foi lido aqui', async () => {
    // O servidor manda a soma de todos: 2 daqui e 5 do outro.
    phone.badge = 7;
    await open('/notificacoes', {
      me: TWO_OFFICES,
      answers: inbox([deadline, alert('outra')]).answers,
    });
    await screen.findByText('Hoje');
    await settle(100);
    expect(phone.badge).toBe(7);
    await fireEvent.press(screen.getAllByLabelText('Marcar como lida', { includeHiddenElements: true })[0]);
    await waitFor(() => expect(phone.badge).toBe(6));
  });
});
