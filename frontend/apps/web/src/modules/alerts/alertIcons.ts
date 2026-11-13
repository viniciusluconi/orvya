import type { AlertCategory } from '@orvya/shared';
import type { IconName } from '@orvya/ui';

/** Ícone de cada categoria de notificação: o mesmo na página de notificações e no painel do sino. */
export const ALERT_ICON: Record<AlertCategory, IconName> = {
  PUBLICATION: 'description',
  MOVEMENT: 'trending_up',
  LAWSUIT: 'folder',
  TASK: 'checklist',
  CALENDAR: 'calendar_month',
  FINANCIAL: 'paid',
  CUSTOMER_PORTAL: 'group',
  INTEGRATION: 'power',
  OTHER: 'notifications',
};
