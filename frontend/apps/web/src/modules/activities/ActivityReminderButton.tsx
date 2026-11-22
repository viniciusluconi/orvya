import { Dropdown, Icon, Tooltip } from '@orvya/ui';
import { closeButtonClass, cn } from '@orvya/ui/lib/utils';
import { buttonVariants } from '@orvya/ui/shadcn/button';
import type { ActivityDetail } from './api';
import { activityReminderUrl } from './reminder';

export function ActivityReminderButton({ activity }: { activity: ActivityDetail }) {
  const open = (target: 'web' | 'app') => window.open(activityReminderUrl(activity, target), '_blank', 'noopener,noreferrer');
  return (
    <Dropdown
      align="end"
      trigger={(props) => (
        <Tooltip content="Lembrar pelo WhatsApp">
          <button type="button" aria-label="Lembrar" {...props}
            className={cn(buttonVariants({ variant: 'ghost', size: 'icon-sm' }), closeButtonClass, 'aria-expanded:bg-transparent')}>
            {/* O contorno fino do WhatsApp precisa de um pouco mais de espaço que o X para ter o mesmo peso visual. */}
            <span aria-hidden="true" className="inline-block size-[0.9375rem] shrink-0 bg-current" style={{
              mask: 'url(/whatsapp.svg) center / contain no-repeat',
              WebkitMask: 'url(/whatsapp.svg) center / contain no-repeat',
            }} />
          </button>
        </Tooltip>
      )}
      items={[
        { label: 'WhatsApp Web', icon: <Icon name="travel_explore" />, onClick: () => open('web') },
        { label: 'WhatsApp App (Windows)', icon: <Icon name="desktop_windows" />, onClick: () => open('app') },
      ]}
    />
  );
}
