import type { iphone as native, Permission } from './iphone';

// Prévia no navegador, só para desenvolvimento: imita a pergunta da permissão; nenhum aviso chega.
export type { Permission };

const KEY = 'orvya:previa-avisos';
const nothing = async () => undefined;
const never = () => () => undefined;

export const iphone: typeof native = {
  platform: 'IOS',
  addressOf: (token) => `/me/devices/${token}`,
  supported: true,
  permission: async () => (window.localStorage.getItem(KEY) as Permission | null) ?? 'undetermined',
  ask: async () => {
    window.localStorage.setItem(KEY, 'granted');
    return 'granted';
  },
  token: () => Promise.reject(new Error('Sem avisos no navegador')),
  onToken: never,
  environment: async () => 'sandbox',
  unregister: nothing,
  takeTap: () => null,
  onTap: never,
  whileOpen: () => undefined,
  badge: nothing,
  dismiss: nothing,
  dismissAll: nothing,
};
