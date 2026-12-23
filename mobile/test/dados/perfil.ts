import { renderRouter } from 'expo-router/testing-library';
import { Stack } from 'expo-router';
import { ActionSheetIOS, Alert, type AlertButton } from 'react-native';
import RootLayout from '@/app/_layout';
import { SideMenu } from '@/features/menu/SideMenu';
import RestrictedLayout from '@/app/acesso-restrito/_layout';
import RestrictedScreen from '@/app/acesso-restrito';
import SignInScreen from '@/app/entrar';
import OpeningScreen from '@/app/index';
import { DeleteAccountScreen } from '@/features/perfil/DeleteAccountScreen';
import { ProfileScreen } from '@/features/perfil/ProfileScreen';
import { CodeStep } from '@/features/perfil/recovery/CodeStep';
import { EmailStep } from '@/features/perfil/recovery/EmailStep';
import { PasswordStep } from '@/features/perfil/recovery/PasswordStep';
import { RecoveryLayout } from '@/features/perfil/recovery/RecoveryLayout';
import type { Me } from '@/lib/me';
import { secureStore } from '@/lib/secure-store';
import { act, ME } from '../telas';
import { server, type ServerAnswer } from '../servidor';

const Blank = () => null;

/**
 * Abre o app pela raiz de verdade, com as guardas de acesso: entrada, recuperação de senha, acesso restrito e app. Sem
 * `signedIn`, não há sessão guardada no aparelho.
 */
export async function openApp(
  answers: Record<string, ServerAnswer> = {},
  { signedIn = false, me = ME }: { signedIn?: boolean; me?: Me } = {},
) {
  server.on({
    'GET /auth/me': me,
    'GET /public/settings': { googleLoginEnabled: false },
    'GET /alerts/counts': { unread: 0 },
    'GET /me/privacy': privacy,
    'GET /captain/status': { available: false },
    'POST /auth/logout': undefined,
    ...answers,
  });
  deviceValues('@/lib/storage').set('instalado', true);
  if (signedIn) await secureStore.set('sessao', 'sessao-ficticia-para-os-testes-123');
  return renderRouter(
    {
      _layout: RootLayout,
      index: OpeningScreen,
      entrar: SignInScreen,
      // Antes do acesso restrito de propósito: a tela sem guarda não pode ser a que abre sozinha.
      'recuperar-senha/_layout': RecoveryLayout,
      'recuperar-senha/index': EmailStep,
      'recuperar-senha/codigo': CodeStep,
      'recuperar-senha/nova-senha': PasswordStep,
      'acesso-restrito/_layout': RestrictedLayout,
      'acesso-restrito/index': RestrictedScreen,
      'acesso-restrito/excluir-conta': DeleteAccountScreen,
      '(app)/_layout': { default: Stack, unstable_settings: { anchor: 'inicio' } } as never,
      '(app)/inicio': Blank,
      '(app)/menu': SideMenu,
      '(app)/perfil/index': ProfileScreen,
      '(app)/perfil/excluir-conta': DeleteAccountScreen,
      '(app)/suporte': Blank,
    },
    { initialUrl: '/' },
  );
}

/** O que os substitutos do aparelho guardaram: preferências (`@/lib/storage`) e Keychain (`expo-secure-store`). */
export const deviceValues = (module: '@/lib/storage' | 'expo-secure-store') =>
  (jest.requireMock(module) as { __values: Map<string, unknown> }).__values;

/** Aparelho recém-instalado, para um teste não herdar o que o anterior guardou. */
export function clearDevice() {
  deviceValues('@/lib/storage').clear();
  deviceValues('expo-secure-store').clear();
}

/** Segura os alertas e os menus do sistema, para o teste responder com `answerAlert` e `chooseInMenu`. */
export function holdDialogs() {
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  jest.spyOn(ActionSheetIOS, 'showActionSheetWithOptions').mockImplementation(() => undefined);
}

/** Toca num botão do último alerta. */
export const answerAlert = (label: string) =>
  act(async () => {
    const buttons = (Alert.alert as jest.Mock).mock.lastCall?.[2] as AlertButton[];
    buttons.find((button) => button.text === label)?.onPress?.();
  });

/** Opções do último menu aberto. */
export const menuOptions = () =>
  (ActionSheetIOS.showActionSheetWithOptions as jest.Mock).mock.lastCall?.[0].options as string[];

export const chooseInMenu = (label: string) =>
  act(async () => {
    const [, choose] = (ActionSheetIOS.showActionSheetWithOptions as jest.Mock).mock.lastCall as [
      object,
      (index: number) => void,
    ];
    choose(menuOptions().indexOf(label));
  });

export const privacy = { adMeasurementOptOut: false, since: null };

/** Preferências de uma conta nova, como o servidor as cria. */
export const preferences = {
  userId: 'u-carla',
  timezone: 'America/Sao_Paulo',
  notificationPrefs: {
    dailyDigest: 'BUSINESS_DAYS',
    dailyReport: 'BUSINESS_DAYS',
    email: {
      tasks: true,
      deadlines: true,
      hearings: true,
      events: true,
      publications: true,
      movements: false,
    },
    inApp: {
      tasks: true,
      deadlines: true,
      hearings: true,
      events: true,
      publications: true,
      movements: true,
    },
  },
  widgetsConfig: {},
};

export const accesses = [
  {
    id: 'aaaaaaaaaaaaaaaa',
    ip: '203.0.113.7',
    userAgent: 'Orvya/2.0.0 (iPhone 15; iOS 18.2)',
    createdAt: '2026-12-20T12:00:00.000Z',
    lastSeenAt: '2026-12-22T15:00:00.000Z',
    current: true,
  },
  {
    id: 'bbbbbbbbbbbbbbbb',
    ip: '203.0.113.8',
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    createdAt: '2026-12-18T12:00:00.000Z',
    lastSeenAt: '2026-12-21T15:00:00.000Z',
    current: false,
  },
  {
    id: 'cccccccccccccccc',
    ip: null,
    userAgent:
      'Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
    createdAt: '2026-12-10T12:00:00.000Z',
    lastSeenAt: '2026-12-11T15:00:00.000Z',
    current: false,
  },
];

export const deletion = { mode: 'IMMEDIATE', reasons: [], ownedOffices: [], requiresPassword: true };

/** Pedido de recuperação: código por uma hora e novo envio depois de um minuto. */
export const resetChallenge = () => ({
  token: 'pedido-ficticio-de-recuperacao-0123456789',
  expiresAt: new Date(Date.now() + 60 * 60_000).toISOString(),
  resendAt: new Date(Date.now() + 60_000).toISOString(),
});
