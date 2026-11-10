import { Tooltip } from './Tooltip';
import type { CSSProperties, ReactNode } from 'react';
import { XIcon } from '@orvya/ui/icons';
import { Badge as ShadBadge } from '@orvya/ui/shadcn/badge';
import { Button as ShadButton } from '@orvya/ui/shadcn/button';
import { Avatar as ShadAvatar, AvatarFallback, AvatarImage } from '@orvya/ui/shadcn/avatar';
import { cn } from '@orvya/ui/lib/utils';

export function Chip({
  children,
  onRemove,
  filter,
}: {
  children: ReactNode;
  onRemove?: () => void;
  filter?: boolean;
}) {
  return (
    <ShadBadge
      variant="secondary"
      className={cn('max-w-full', filter && 'tabular-nums', onRemove && "")}
    >
      <span className="truncate">{children}</span>
      {onRemove && (
        <ShadButton
          type="button"
          variant="ghost"
          size="icon-xs"
          className=""
          aria-label={typeof children === 'string' ? `Remover ${children}` : 'Remover seleção'}
          onClick={onRemove}
        >
          <XIcon />
        </ShadButton>
      )}
    </ShadBadge>
  );
}

export type BadgeTone = 'success' | 'danger' | 'warning' | 'caution' | 'info' | 'neutral' | 'primary';

/** Tons do Badge: `neutral` e `primary` usam as variantes shadcn; os demais, tokens Orvya. */
const tones: Record<BadgeTone, { variant: 'default' | 'secondary' | 'destructive' | 'outline'; className?: string }> = {
  success: { variant: 'secondary', className: 'border-emerald-600/25 bg-emerald-50 text-emerald-800 dark:border-emerald-400/30 dark:bg-emerald-500/15 dark:text-emerald-300' },
  danger: { variant: 'destructive', className: 'border-red-600/25 bg-red-50 text-red-800 dark:border-red-400/30 dark:bg-red-500/15 dark:text-red-300' },
  warning: { variant: 'outline', className: 'border-yellow-600/30 bg-yellow-50 text-yellow-900 dark:border-yellow-400/30 dark:bg-yellow-500/15 dark:text-yellow-200' },
  caution: { variant: 'outline', className: 'border-orange-600/30 bg-orange-50 text-orange-900 dark:border-orange-400/30 dark:bg-orange-500/15 dark:text-orange-200' },
  info: { variant: 'secondary', className: 'border-primary-soft-border bg-primary-soft text-primary-soft-foreground' },
  neutral: { variant: 'secondary' },
  primary: { variant: 'default' },
};

export function Badge({
  tone = 'neutral',
  children,
  pill,
  className,
  style,
}: {
  tone?: BadgeTone;
  children: ReactNode;
  pill?: boolean;
  className?: string;
  style?: CSSProperties;
}) {
  const config = tones[tone];
  return (
    <ShadBadge
      variant={config.variant}
      data-tone={tone}
      className={cn(config.className, pill && 'tabular-nums', className)}
      style={style}
    >
      {children}
    </ShadBadge>
  );
}

export function Counter({ value, red, className }: { value: number; red?: boolean; className?: string }) {
  return (
    <ShadBadge
      variant={red ? 'destructive' : 'default'}
      data-slot="counter"
      aria-label={String(value)}
      title={value > 99 ? String(value) : undefined}
      // O vermelho suave do Badge (texto 11 px, ~4:1) fica abaixo de AA: o contador de pendências usa o vermelho sólido.
      className={cn('h-4 w-auto min-w-4 rounded-full border-0 px-1 py-0 text-[11px] leading-none font-normal tabular-nums', red && 'bg-destructive text-white dark:text-background dark:bg-destructive', className)}
    >
      {value > 99 ? '99+' : value}
    </ShadBadge>
  );
}

export function Avatar({
  name,
  me,
  decorative,
  src,
  size,
}: {
  name?: string | null;
  me?: boolean;
  decorative?: boolean;
  src?: string;
  size?: 'sm' | 'default' | 'lg';
}) {
  const initials = avatarInitials(name, me);
  return (
    <Tooltip content={name ?? undefined}><ShadAvatar
      size={size}
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : (name ?? (me ? 'Eu' : 'Usuário'))}
      aria-hidden={decorative || undefined}
    >
      {src && <AvatarImage src={src} alt="" className="object-cover" />}
      <AvatarFallback >{initials}</AvatarFallback>
    </ShadAvatar></Tooltip>
  );
}

export function avatarInitials(name?: string | null, me?: boolean): string {
  return me ? 'EU' : (name ?? '?').split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('');
}
