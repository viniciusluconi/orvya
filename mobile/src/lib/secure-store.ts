import * as SecureStore from 'expo-secure-store';

/**
 * Chaves do iPhone (Keychain). O item só abre com o aparelho desbloqueado e não vai para outro aparelho pelo backup.
 */
const OPTIONS: SecureStore.SecureStoreOptions = {
  keychainService: 'net.orvya.ios.app',
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

export const secureStore = {
  get: (key: string) => SecureStore.getItemAsync(key, OPTIONS),
  set: (key: string, value: string) => SecureStore.setItemAsync(key, value, OPTIONS),
  remove: (key: string) => SecureStore.deleteItemAsync(key, OPTIONS),
};
