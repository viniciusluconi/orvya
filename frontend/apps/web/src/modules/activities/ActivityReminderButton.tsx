import { Dropdown, Icon, IconButton } from '@orvya/ui';
import { modalIconHoverColor } from '@orvya/ui/lib/utils';
import type { ActivityDetail } from './api';
import { activityReminderUrl } from './reminder';

export function ActivityReminderButton({ activity }: { activity: ActivityDetail }) {
  const open = (target: 'web' | 'app') => window.open(activityReminderUrl(activity, target), '_blank', 'noopener,noreferrer');
  return (
    <Dropdown
      align="end"
      trigger={(props) => (
        <IconButton label="Lembrar" title="Lembrar pelo WhatsApp" className={modalIconHoverColor} {...props}>
          <span aria-hidden="true" className="inline-block size-4 shrink-0 bg-current" style={{
            mask: 'url(/whatsapp.svg) center / contain no-repeat',
            WebkitMask: 'url(/whatsapp.svg) center / contain no-repeat',
          }} />
        </IconButton>
      )}
      items={[
        { label: 'WhatsApp Web', icon: <Icon name="travel_explore" />, onClick: () => open('web') },
        { label: 'WhatsApp App (Windows)', icon: <Icon name="desktop_windows" />, onClick: () => open('app') },
      ]}
    />
  );
}
