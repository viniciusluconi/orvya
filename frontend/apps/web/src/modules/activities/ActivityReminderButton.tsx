import { Button, Dropdown, Icon } from '@orvya/ui';
import type { ActivityDetail } from './api';
import { activityReminderUrl } from './reminder';

export function ActivityReminderButton({ activity }: { activity: ActivityDetail }) {
  const open = (target: 'web' | 'app') => window.open(activityReminderUrl(activity, target), '_blank', 'noopener,noreferrer');
  return (
    <Dropdown
      align="end"
      trigger={(props) => (
        <Button variant="outline" icon={
          <span aria-hidden="true" className="inline-block size-4 shrink-0 bg-current" style={{
            mask: 'url(/whatsapp.svg) center / contain no-repeat',
            WebkitMask: 'url(/whatsapp.svg) center / contain no-repeat',
          }} />
        } {...props}>
          Lembrar
        </Button>
      )}
      items={[
        { label: 'WhatsApp Web', icon: <Icon name="travel_explore" size={16} />, onClick: () => open('web') },
        { label: 'WhatsApp App (Windows)', icon: <Icon name="desktop_windows" size={16} />, onClick: () => open('app') },
      ]}
    />
  );
}
