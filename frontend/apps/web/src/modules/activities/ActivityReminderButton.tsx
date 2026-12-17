import { Icon, IconButton } from '@orvya/ui';
import type { ActivityDetail } from './api';
import { activityReminderUrl } from './reminder';

/**
 * Abre direto a página do WhatsApp com o lembrete; a escolha entre o app e o WhatsApp Web fica com o próprio WhatsApp. No
 * botão só de ícone do app (redondo e cinza), como o X do modal ao lado (desde 17/12/2026).
 */
export function ActivityReminderButton({ activity }: { activity: ActivityDetail }) {
  return (
    <IconButton
      label="Lembrar pelo WhatsApp"
      onClick={() => window.open(activityReminderUrl(activity), '_blank', 'noopener,noreferrer')}
    >
      <Icon name="whatsapp" />
    </IconButton>
  );
}
