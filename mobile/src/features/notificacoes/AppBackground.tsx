import { useLiveUpdates } from './liveUpdates';
import { useBadge, usePushDevice } from './push';
import { useNotificationTaps } from './useNotificationTaps';

/**
 * O que acontece por trás das telas com a sessão aberta: notificações em tempo real, avisos no iPhone (registro do aparelho,
 * toque no aviso, número no ícone) e a atualização das áreas que mudaram.
 */
export function AppBackground() {
  useLiveUpdates();
  usePushDevice();
  useBadge();
  useNotificationTaps();
  return null;
}
