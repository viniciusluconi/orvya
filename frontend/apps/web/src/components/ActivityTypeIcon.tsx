import type { ActivityType } from '@orvya/shared';
import { Icon, type IconName } from '@orvya/ui';
import type { ComponentProps } from 'react';

/** Ícone de cada tipo de atividade (agenda e CRM). Tarefa usa a prancheta para não parecer a ação de concluir. */
const TYPE_ICON: Record<ActivityType, IconName> = {
  TASK: 'assignment',
  EVENT: 'calendar_today',
  DEADLINE: 'timer',
  HEARING: 'gavel',
  RECORD: 'description',
};

export function ActivityTypeIcon({ type, ...props }: { type: ActivityType } & Omit<ComponentProps<typeof Icon>, 'name'>) {
  return <Icon name={TYPE_ICON[type]} {...props} />;
}
