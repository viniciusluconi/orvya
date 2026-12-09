import type { AlertCategory } from '@orvya/shared';
import type { IconName } from '@orvya/ui';
import { APP_NAV_ICONS } from '@/layouts/navIcons';

/**
 * Ícone de cada categoria de notificação: o mesmo na página de notificações e no painel do sino. As movimentações vêm do
 * monitoramento dos processos e usam o ícone do Monitor de buscas, hoje no cabeçalho (29/11/2026).
 */
export const ALERT_ICON: Record<AlertCategory, IconName> = {
  PUBLICATION: 'file-alt',
  MOVEMENT: APP_NAV_ICONS.searches,
  LAWSUIT: 'folder',
  TASK: 'tasks',
  CALENDAR: 'calendar-alt',
  FINANCIAL: 'usd-circle',
  CUSTOMER_PORTAL: 'users',
  INTEGRATION: 'plug',
  OTHER: 'bell',
};
