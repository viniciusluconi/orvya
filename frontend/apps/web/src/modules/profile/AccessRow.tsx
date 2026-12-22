import type { ReactNode } from 'react';
import { Icon, type IconName } from '@orvya/ui';

/** Linha de Contato e acesso: ícone, rótulo e valor (com observação opcional) à esquerda; a ação à direita. */
export function AccessRow({
  icon,
  logo,
  label,
  value,
  hint,
  action,
}: {
  icon?: IconName;
  /** Logo no lugar do ícone (ex.: Google). */
  logo?: ReactNode;
  label: string;
  value: ReactNode;
  hint?: string;
  action?: ReactNode;
}) {
  return (
    <li className="flex items-center gap-3 border-b border-border py-3 first:pt-0 last:border-b-0 last:pb-0">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
        {logo ?? (icon && <Icon name={icon} />)}
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-xs text-muted-foreground">{label}</div>
        <div className="text-sm text-foreground [overflow-wrap:anywhere]">{value}</div>
        {hint && <div className="text-xs text-muted-foreground">{hint}</div>}
      </div>
      {action}
    </li>
  );
}
