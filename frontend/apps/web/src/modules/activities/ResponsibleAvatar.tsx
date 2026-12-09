import { Avatar, Icon } from '@orvya/ui';
import type { Activity } from './api';

/** Avatar do responsável: o usuário ou, para atividades de equipe, o ícone de grupo com o nome da equipe (o mesmo `Avatar`). */
export function ResponsibleAvatar({
  activity,
  name,
  meId,
  size,
}: {
  activity: Pick<Activity, 'responsibleId' | 'responsibleTeam'>;
  name: (id: string) => string;
  meId: string;
  size?: 'sm' | 'default';
}) {
  if (!activity.responsibleTeam)
    return (
      <Avatar size={size} name={name(activity.responsibleId ?? '')} me={activity.responsibleId === meId} />
    );
  return (
    <Avatar
      size={size}
      name={activity.responsibleTeam.name}
      icon={<Icon name="users" size={size === 'sm' ? 'xs' : 'sm'} />}
    />
  );
}
