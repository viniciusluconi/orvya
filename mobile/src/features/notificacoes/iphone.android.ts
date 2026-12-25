import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { CHANNEL, prepareNotices, readNotice, TASK } from './androidNotices';
import type { iphone as contract, Permission } from './iphone';

/**
 * Os avisos no Android, com as mesmas funções do iPhone. O servidor manda só a identificação do aviso, pelo Firebase, e quem
 * monta a notificação é o app (androidNotices.ts), também quando está fechado. Num app montado sem o arquivo do Firebase, não
 * há endereço para o servidor, e nenhuma tela oferece ligar os avisos.
 */
export type { Permission };

const quiet = (action: Promise<unknown>) => action.then(() => undefined).catch(() => undefined);
const nothing = async () => undefined;

export const iphone: typeof contract = {
  platform: 'ANDROID',
  addressOf: () => '/me/devices/android/current',
  // O emulador entra pelos testes de tela, que falam com o servidor de mentira.
  supported: Device.isDevice || !!process.env.EXPO_PUBLIC_ORVYA_URL?.startsWith('http://localhost'),

  permission: async () => (await Notifications.getPermissionsAsync()).status,
  ask: async () => {
    // Sem um canal criado, o Android 13 nem mostra a pergunta.
    await prepareNotices();
    return (await Notifications.requestPermissionsAsync()).status;
  },

  token: async () => {
    await prepareNotices();
    const token = String((await Notifications.getDevicePushTokenAsync()).data);
    await quiet(Notifications.registerTaskAsync(TASK));
    return token;
  },
  onToken(listener) {
    const subscription = Notifications.addPushTokenListener(({ data }) => listener(String(data)));
    return () => subscription.remove();
  },
  environment: async () => 'production',
  unregister: async () => {
    await quiet(Notifications.unregisterTaskAsync(TASK));
    await quiet(Notifications.unregisterForNotificationsAsync());
  },

  takeTap() {
    const response = Notifications.getLastNotificationResponse();
    if (!response) return null;
    Notifications.clearLastNotificationResponse();
    return readNotice(response.notification.request.content.data);
  },
  onTap(listener) {
    const subscription = Notifications.addNotificationResponseReceivedListener(listener);
    return () => subscription.remove();
  },

  whileOpen(show) {
    Notifications.setNotificationHandler({
      handleNotification: async ({ request: { content, trigger } }) => {
        // A mensagem do servidor chega aqui sem texto; quem aparece é a notificação que o app monta a partir dela.
        const ours = trigger !== null && 'channelId' in trigger && trigger.channelId === CHANNEL;
        const target = readNotice(content.data);
        const visible = !!content.title && (ours || !!target) && show(target);
        return {
          shouldShowBanner: visible,
          shouldShowList: visible,
          shouldPlaySound: false,
          shouldSetBadge: false,
        };
      },
    });
  },

  // O ponto no ícone é do próprio Android, pelas notificações que ainda estão na barra.
  badge: nothing,
  dismiss: (alertId) => quiet(Notifications.dismissNotificationAsync(alertId)),
  dismissAll: () => quiet(Notifications.dismissAllNotificationsAsync()),
};
