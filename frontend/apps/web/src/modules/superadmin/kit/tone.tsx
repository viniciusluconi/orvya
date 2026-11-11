import type { ReactNode } from 'react';
import { Badge, type BadgeTone } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';

/**
 * Tons do painel (mesmos papéis do painel de referência): o valor dos indicadores, os selos e as bolinhas de
 * situação usam a mesma escala, sempre por tokens do tema.
 */
export type Tone = 'default' | 'accent' | 'success' | 'warning' | 'danger' | 'muted';

export const TONE_TEXT: Record<Tone, string> = {
  default: 'text-foreground',
  accent: 'text-primary-text',
  success: 'text-success',
  warning: 'text-warning',
  danger: 'text-destructive',
  muted: 'text-muted-foreground',
};

const TONE_BADGE: Record<Tone, BadgeTone> = {
  default: 'neutral',
  accent: 'info',
  success: 'success',
  warning: 'warning',
  danger: 'danger',
  muted: 'neutral',
};

const TONE_DOT: Record<Tone, string> = {
  default: 'bg-muted-foreground',
  accent: 'bg-primary-action',
  success: 'bg-success',
  warning: 'bg-warning',
  danger: 'bg-destructive',
  muted: 'bg-input',
};

/** Selo de situação curto (Ativa, Suspensa, Com erro...). */
export function ToneBadge({ tone = 'default', children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return <Badge tone={TONE_BADGE[tone]} className={className}>{children}</Badge>;
}

/** Bolinha de situação; o texto equivalente fica ao lado ou em `label` para leitores de tela. */
export function StatusDot({ tone, label, className }: { tone: Tone; label?: string; className?: string }) {
  return (
    <span
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn('inline-block size-2 shrink-0 rounded-full', TONE_DOT[tone], className)}
    />
  );
}

/** Círculo com ícone que identifica a entidade da linha (escritório, plano, integração). */
export function IconCircle({ children, size = 'md', active = true, className }: { children: ReactNode; size?: 'md' | 'lg'; active?: boolean; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        'flex shrink-0 items-center justify-center rounded-full',
        size === 'lg' ? 'size-14 [&_:is(svg,[data-symbol])]:size-6.5' : 'size-9 [&_:is(svg,[data-symbol])]:size-4.5',
        active ? 'bg-primary-soft text-primary-soft-foreground' : 'bg-muted text-muted-foreground',
        className,
      )}
    >
      {children}
    </span>
  );
}

/** Iniciais de uma pessoa ou entidade, no mesmo círculo dos avatares do aplicativo. */
export function InitialsAvatar({ name, size = 'md' }: { name: string; size?: 'sm' | 'md' | 'lg' }) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const initials = ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase() || '?';
  return (
    <span
      aria-hidden
      className={cn(
        'flex shrink-0 items-center justify-center rounded-full bg-primary-soft font-semibold text-primary-soft-foreground',
        size === 'sm' && 'size-7 text-xs',
        size === 'md' && 'size-10 text-sm',
        size === 'lg' && 'size-14 text-lg',
      )}
    >
      {initials}
    </span>
  );
}
