import { Icon, Tooltip } from '@orvya/ui';
import { closeButtonClass, cn } from '@orvya/ui/lib/utils';
import { buttonVariants } from '@orvya/ui/shadcn/button';
import type { ActivityDetail } from './api';
import { activityReminderUrl } from './reminder';

/** Abre direto a página do WhatsApp com o lembrete; a escolha entre o app e o WhatsApp Web fica com o próprio WhatsApp. */
export function ActivityReminderButton({ activity }: { activity: ActivityDetail }) {
  return (
    <Tooltip content="Lembrar pelo WhatsApp">
      <button
        type="button"
        aria-label="Lembrar"
        className={cn(buttonVariants({ variant: 'ghost', size: 'icon-sm' }), closeButtonClass)}
        onClick={() => window.open(activityReminderUrl(activity), '_blank', 'noopener,noreferrer')}
      >
        <Icon name="whatsapp" size="md" />
      </button>
    </Tooltip>
  );
}
