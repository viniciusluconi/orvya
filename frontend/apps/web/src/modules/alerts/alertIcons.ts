import type { AlertCategory } from '@orvya/shared';
import type { IconName } from '@orvya/ui';

/** Ícone de cada categoria de notificação: o mesmo na página de notificações e no painel do sino. */
export const ALERT_ICON: Record<AlertCategory, IconName> = {
  PUBLICATION: 'file-alt',
  MOVEMENT: 'ph-trend-up',
  LAWSUIT: 'folder',
  TASK: 'tasks',
  CALENDAR: 'calendar-alt',
  FINANCIAL: 'usd-circle',
  CUSTOMER_PORTAL: 'users',
  INTEGRATION: 'plug',
  OTHER: 'bell',
};
