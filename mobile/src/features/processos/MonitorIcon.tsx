import { Icon } from '@/components/Icon';
import { monitorLook } from './rules';
import type { MatterListItem } from './types';

/** Situação do vínculo com o tribunal: ativo em verde, com problema em amarelo e desligado em cinza. */
export function MonitorIcon({
  matter,
  size = 14,
}: {
  matter: Pick<MatterListItem, 'isMonitored' | 'monitorStatus'>;
  size?: number;
}) {
  const { icon, color, label } = monitorLook(matter);
  return <Icon name={icon} size={size} color={color} label={label} />;
}
