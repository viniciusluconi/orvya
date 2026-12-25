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

/** Antes da primeira pergunta, o Android 13 já diz "negada": enquanto ele ainda deixa perguntar, ela não foi recusada. */
const answerOf = ({ status, canAskAgain }: Notifications.NotificationPermissionsStatus): Permission =>
  status === 'denied' && canAskAgain ? 'undetermined' : status;

export const iphone: typeof contract = {
  platform: 'ANDROID',
  addressOf: () => '/me/devices/android/current',
  // O emulador entra pelos testes de tela, que falam com o servidor de mentira.
  supported: Device.isDevice || !!process.env.EXPO_PUBLIC_ORVYA_URL?.startsWith('http://localhost'),

  permission: async () => answerOf(await Notifications.getPermissionsAsync()),
  ask: async () => {
    // Sem um canal criado, o Android 13 nem mostra a pergunta.
    await prepareNotices();
    return answerOf(await Notifications.requestPermissionsAsync());
  },

  token: async () => {
    await prepareNotices();
    await quiet(Notifications.registerTaskAsync(TASK));
    // O emulador dos testes não tem o serviço do Google: quem entrega o aviso é o servidor de mentira.
    if (!Device.isDevice) return 'aparelho-ficticio-do-emulador-1234567890';
    return String((await Notifications.getDevicePushTokenAsync()).data);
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
