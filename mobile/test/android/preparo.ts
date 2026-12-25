// O que só existe no aparelho: a parte nativa do app (modules/orvya-android).
jest.mock('@/android/native', () => ({
  orvya: { showMenu: jest.fn(async () => -1), hideFromRecents: jest.fn(async () => undefined) },
}));

// A lista suspensa é do sistema: nos testes das telas, vale a mesma imitação do iPhone (test/menu.tsx).
jest.mock('@/components/NativeMenu', () => jest.requireActual('../../src/components/NativeMenu.tsx'));

jest.mock('@react-native-community/datetimepicker', () => ({
  __esModule: true,
  default: () => null,
  DateTimePickerAndroid: { open: jest.fn() },
}));

// A porta dos avisos é conferida à parte (test/android/avisos.test.ts): nas telas, vale um aparelho que não os recebe.
jest.mock('@/features/notificacoes/iphone', () => jest.requireActual('../../src/features/notificacoes/iphone.ts'));

jest.mock('expo-notifications', () => ({
  getPermissionsAsync: jest.fn(async () => ({ status: 'undetermined' })),
  addPushTokenListener: jest.fn(() => ({ remove: () => undefined })),
  addNotificationResponseReceivedListener: jest.fn(() => ({ remove: () => undefined })),
  getLastNotificationResponse: jest.fn(() => null),
  setNotificationHandler: jest.fn(),
  getBadgeCountAsync: jest.fn(async () => 0),
  setBadgeCountAsync: jest.fn(async () => true),
  dismissNotificationAsync: jest.fn(async () => undefined),
  dismissAllNotificationsAsync: jest.fn(async () => undefined),
}));
