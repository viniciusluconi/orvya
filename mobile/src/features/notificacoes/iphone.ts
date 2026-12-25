import * as Application from 'expo-application';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { readPush, type PushTarget } from './pushRules';

/**
 * Única porta do app para os avisos do sistema (expo-notifications). O Android tem a dele, em `iphone.android.ts`, com as
 * mesmas funções, e a prévia no navegador usa `iphone.web.ts`, que só imita a permissão.
 */
export type Permission = 'granted' | 'denied' | 'undetermined';

const quiet = (action: Promise<unknown>) => action.then(() => undefined).catch(() => undefined);

export const iphone = {
  platform: 'IOS' as 'IOS' | 'ANDROID',
  /** Onde o servidor tira este aparelho da lista. */
  addressOf: (token: string) => `/me/devices/${token}`,

  /** O simulador só recebe os avisos dos testes de tela, que o próprio Mac envia (`simulador/rodar.sh`). */
  supported: Device.isDevice || !!process.env.EXPO_PUBLIC_ORVYA_URL?.startsWith('http://localhost'),

  permission: async (): Promise<Permission> => (await Notifications.getPermissionsAsync()).status,
  ask: async (): Promise<Permission> =>
    (
      await Notifications.requestPermissionsAsync({
        ios: { allowAlert: true, allowBadge: true, allowSound: true },
      })
    ).status,

  /** Endereço deste iPhone na Apple, sem intermediários. */
  token: async () => String((await Notifications.getDevicePushTokenAsync()).data),
  /** A Apple pode trocar o endereço com o app aberto. Também é chamado a cada `token()`. */
  onToken(listener: (token: string) => void) {
    const subscription = Notifications.addPushTokenListener(({ data }) => listener(String(data)));
    return () => subscription.remove();
  },
  /**
   * Serviço da Apple em que o endereço vale. Só um build assinado para desenvolvimento usa o de testes; no TestFlight e na
   * App Store não há perfil dentro do app, e a leitura volta vazia.
   */
  environment: async (): Promise<'production' | 'sandbox'> =>
    (await Application.getIosPushNotificationServiceEnvironmentAsync().catch(() => null)) === 'development'
      ? 'sandbox'
      : 'production',
  /** Deixa de receber avisos neste aparelho até o próximo registro. */
  unregister: () => quiet(Notifications.unregisterForNotificationsAsync()),

  /** Aviso tocado que ainda não foi aberto: o que abriu o app ou o que foi tocado na tela de entrada. Sai uma vez só. */
  takeTap(): PushTarget | null {
    const response = Notifications.getLastNotificationResponse();
    if (!response) return null;
    Notifications.clearLastNotificationResponse();
    return readPush(response.notification);
  },
  onTap(listener: () => void) {
    const subscription = Notifications.addNotificationResponseReceivedListener(listener);
    return () => subscription.remove();
  },

  /** Aviso que chega com o app aberto. `show` decide se ele aparece; nunca toca som, e o número do ícone sempre muda. */
  whileOpen(show: (target: PushTarget | null) => boolean) {
    Notifications.setNotificationHandler({
      handleNotification: async (notification) => {
        const visible = show(readPush(notification));
        return {
          shouldShowBanner: visible,
          shouldShowList: visible,
          shouldPlaySound: false,
          shouldSetBadge: true,
        };
      },
    });
  },

  /** Muda o número do ícone a partir do atual. */
  badge: (next: (current: number) => number) =>
    quiet(
      Notifications.getBadgeCountAsync().then((current) => Notifications.setBadgeCountAsync(next(current))),
    ),
  /** Tira da Central de Notificações o aviso já lido no app: o servidor usa o id da notificação como o do aviso. */
  dismiss: (alertId: string) => quiet(Notifications.dismissNotificationAsync(alertId)),
  dismissAll: () => quiet(Notifications.dismissAllNotificationsAsync()),
};
