import { Icon, IconButton } from '@orvya/ui';
import type { ActivityDetail } from './api';
import { activityReminderUrl } from './reminder';

/**
 * Abre direto a página do WhatsApp com o lembrete; a escolha entre o app e o WhatsApp Web fica com o próprio WhatsApp.
 * Ícone pequeno no alto à direita do título do modal (24/12/2026, pedido do dono): cinza escuro, num círculo de 18 px
 * em cinza claro, com uma camada invisível que aumenta a área de clique.
 */
export function ActivityReminderButton({ activity }: { activity: ActivityDetail }) {
  return (
    <IconButton
      label="Lembrar pelo WhatsApp"
      className="no-fill relative size-4.5! min-w-0 rounded-full! border-0 bg-[color-mix(in_srgb,var(--foreground)_10%,var(--background))]! p-0 text-secondary-foreground! after:absolute after:-inset-1 after:content-[''] hover:opacity-85 pointer-coarse:after:-inset-2.5 [&_:is(svg,[data-symbol])]:size-3!"
      onClick={() => window.open(activityReminderUrl(activity), '_blank', 'noopener,noreferrer')}
    >
      <Icon name="whatsapp" />
    </IconButton>
  );
}
