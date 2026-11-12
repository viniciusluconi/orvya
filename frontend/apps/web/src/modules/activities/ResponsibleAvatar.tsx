import { Avatar, Icon, Tooltip } from '@orvya/ui';
import { Avatar as ShadAvatar, AvatarFallback } from '@orvya/ui/shadcn/avatar';
import type { Activity } from './api';

/** Avatar do responsável: o usuário ou, para atividades de equipe, um ícone de grupo com o nome da equipe. */
export function ResponsibleAvatar({ activity, name, meId, size }: { activity: Pick<Activity, 'responsibleId' | 'responsibleTeam'>; name: (id: string) => string; meId: string; size?: 'sm' | 'default' }) {
  if (!activity.responsibleTeam) return <Avatar size={size} name={name(activity.responsibleId ?? '')} me={activity.responsibleId === meId} />;
  const label = `Equipe ${activity.responsibleTeam.name}`;
  return (
    <Tooltip content={label}><ShadAvatar size={size} role="img" aria-label={label}>
      <AvatarFallback><Icon name="group" size={size === 'sm' ? 'xs' : 'sm'} /></AvatarFallback>
    </ShadAvatar></Tooltip>
  );
}
