import { renderRouter } from 'expo-router/testing-library';
import { Alert, type AlertButton } from 'react-native';
import { secureStore } from '@/lib/secure-store';
import { storage } from '@/lib/storage';
import { phone, pushPayload } from '../dados/notificacoes';
import { act, fireEvent, ME, person, Refusal, screen, server, waitFor, type ServerRequest } from '../telas';

// O app com as rotas da pasta, carregadas quando cada tela abre: as de dentro só existem depois da entrada.
jest.mock('expo-network', () => ({ addNetworkStateListener: () => ({ remove: () => undefined }) }));
jest.mock('expo-device', () => ({ isDevice: true }));
jest.mock(
  'expo-notifications',
  () => jest.requireActual<typeof import('../dados/notificacoes')>('../dados/notificacoes').expoNotifications,
);

async function start() {
  storage.set('instalado', true);
  storage.set('avisos-de', 'u-carla');
  await secureStore.set('sessao', 'sessao-ficticia-para-os-testes-123');
  phone.reset();
  Object.assign(phone, { badge: 4, delivered: ['a-prazo'] });
  await renderRouter('src/app', { initialUrl: '/' });
}

test('sessão vencida com o app fechado: o número e os avisos do iPhone somem já na abertura', async () => {
  server.on({
    'GET /auth/me': new Refusal(401, 'UNAUTHENTICATED'),
    'GET /public/settings': { googleLoginEnabled: false },
  });
  await start();
  expect(await screen.findByText('Entrar no Orvya')).toBeTruthy();
  expect(phone).toMatchObject({ badge: 0, delivered: [], registered: true });
});

test('quem sai na abertura, sem internet, deixa de receber avisos neste iPhone', async () => {
  jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => {
    (buttons as AlertButton[]).find(({ text }) => text === 'Sair')?.onPress?.();
  });
  server.offline = true;
  await start();
  await act(async () => fireEvent.press(await screen.findByText('Sair')));
  expect(await screen.findByTestId('boas-vindas-entrar')).toBeTruthy();
  expect(phone).toMatchObject({ badge: 0, delivered: [], registered: false });
  expect(storage.get('avisos-de')).toBeUndefined();
});

test('o aviso de um escritório suspenso não prende a pessoa nele', async () => {
  const both = {
    memberships: [
      ...ME.memberships,
      { tenantId: 't-lima', tenantName: 'Lima Advocacia', tenantStatus: 'SUSPENDED' as const },
    ],
  };
  const inLima = {
    ...person({
      membership: { profile: 'SUPERVISED_LAWYER', isAdmin: false },
      tenant: { id: 't-lima', name: 'Lima Advocacia', readOnly: true, status: 'SUSPENDED' },
    }),
    ...both,
  };
  server.on({
    'GET /auth/me': { ...ME, ...both },
    'POST /auth/switch-tenant': ({ body }: ServerRequest) =>
      server.on({
        'GET /auth/me': (body as { tenantId: string }).tenantId === 't-lima' ? inLima : { ...ME, ...both },
      }),
  });
  await start();
  await waitFor(() => expect(screen).toHavePathname('/agenda'));
  await act(async () => phone.tap(pushPayload({ tenantId: 't-lima' })));
  expect(await screen.findByText('Acesso bloqueado')).toBeTruthy();
  await fireEvent.press(screen.getByText('Silva Advocacia'));
  await waitFor(() => expect(screen).toHavePathname('/agenda'));
  await act(async () => jest.advanceTimersByTimeAsync(1000));
  expect(screen).toHavePathname('/agenda');
  expect(server.sent('POST /auth/switch-tenant').map(({ body }) => body)).toEqual([
    { tenantId: 't-lima' },
    { tenantId: 't-silva' },
  ]);
});
