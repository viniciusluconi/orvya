import 'react-native-gesture-handler/jestSetup';
import { configure } from '@testing-library/react-native';
import { resetWindow } from './janela';
import { resetMenus } from './menu';
import { server } from './servidor';

// Numa máquina ocupada, a primeira tela de cada arquivo demora mais de um segundo para compilar e aparecer.
configure({ asyncUtilTimeout: 10_000 });

// Preparo comum dos testes: substitui o que só existe no aparelho e a ida à internet.
jest.mock('@/lib/transport', () => jest.requireActual('./servidor'));

jest.mock('react-native-worklets', () => jest.requireActual('react-native-worklets/src/mock'));
jest.mock('react-native-keyboard-controller', () =>
  jest.requireActual('react-native-keyboard-controller/jest'),
);
jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual('react-native-safe-area-context/jest/mock').default,
  useSafeAreaFrame: () => jest.requireActual<typeof import('./janela')>('./janela').windowFrame(),
}));

// O arrasto depende da camada nativa de gestos. Nos testes a linha fica parada: as mesmas ações estão no toque longo e nas
// ações do VoiceOver.
jest.mock('react-native-gesture-handler/ReanimatedSwipeable', () => ({
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => children,
  SwipeDirection: { LEFT: 'left', RIGHT: 'right' },
}));

// O menu do iPhone é do sistema: nos testes, as opções aparecem na própria tela (ver test/menu.tsx).
jest.mock('@react-native-menu/menu', () => jest.requireActual('./menu'));

// A pesquisa do menu cresce até a tela inteira com a passagem do próprio iOS: nos testes, sobra o botão.
jest.mock('expo-router/build/link/preview/native', () => ({
  ...jest.requireActual('expo-router/build/link/preview/native'),
  LinkZoomTransitionSource: ({ children }: { children: React.ReactNode }) => children,
}));

jest.mock('expo-secure-store', () => {
  const values = new Map<string, string>();
  return {
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
    getItemAsync: jest.fn(async (key: string) => values.get(key) ?? null),
    setItemAsync: jest.fn(async (key: string, value: string) => void values.set(key, value)),
    deleteItemAsync: jest.fn(async (key: string) => void values.delete(key)),
    __values: values,
  };
});

jest.mock('@/lib/storage', () => {
  const values = new Map<string, unknown>();
  return {
    storage: {
      get: (key: string) => values.get(key),
      set: (key: string, value: unknown) => void values.set(key, value),
      remove: (key: string) => void values.delete(key),
    },
    __values: values,
  };
});

jest.mock('expo-haptics', () => ({
  impactAsync: jest.fn(async () => undefined),
  notificationAsync: jest.fn(async () => undefined),
  selectionAsync: jest.fn(async () => undefined),
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Soft: 'soft' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
}));

beforeEach(() => {
  server.reset();
  resetMenus();
  resetWindow();
});
