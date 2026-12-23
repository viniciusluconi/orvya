import * as Haptics from 'expo-haptics';

/** Retorno tátil discreto. Aparelho sem o recurso, ou com ele desligado, simplesmente não vibra. */
const quiet = (action: Promise<unknown>) => void action.catch(() => undefined);

export const haptics = {
  /** Troca de aba, opção marcada, item escolhido. */
  selection: () => quiet(Haptics.selectionAsync()),
  /** Toque numa ação importante. */
  tap: () => quiet(Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)),
  success: () => quiet(Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)),
  warning: () => quiet(Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning)),
  error: () => quiet(Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)),
};
