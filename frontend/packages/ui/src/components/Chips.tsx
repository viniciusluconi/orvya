import { Tooltip } from './Tooltip';
import type { ComponentProps, ReactNode } from 'react';
import { XIcon } from '@orvya/ui/icons';
import { Badge as ShadBadge } from '@orvya/ui/shadcn/badge';
import { Button as ShadButton } from '@orvya/ui/shadcn/button';
import { Avatar as ShadAvatar, AvatarFallback, AvatarImage } from '@orvya/ui/shadcn/avatar';
import { cn } from '@orvya/ui/lib/utils';

/** O X ocupa 14 px na etiqueta e mantém 18 px de área de clique (26 px nas telas de toque, sem mudar o desenho). */
const REMOVE_BUTTON =
  'relative size-3.5 rounded-xs border-0 p-0 text-inherit before:absolute before:-inset-0.5 pointer-coarse:before:-inset-1.5 hover:text-primary-text [&_:is(svg,[data-symbol])]:size-[11px]';

/**
 * Etiqueta removível, a mesma dos filtros aplicados (`filter`), das seleções de campos e dos vínculos (ex.: o contato
 * do Orvya ligado a um destinatário). O "x" se chama "Remover …" com o texto da etiqueta; `removeLabel` dá outro nome
 * quando a ação é outra (ex.: "Desvincular o contato"). `icon` vai antes do texto.
 */
export function Chip({
  children,
  onRemove,
  filter,
  removeLabel,
  icon,
}: {
  children: ReactNode;
  onRemove?: () => void;
  filter?: boolean;
  removeLabel?: string;
  icon?: ReactNode;
}) {
  return (
    <ShadBadge
      variant="secondary"
      className={cn('max-w-full', filter && 'tabular-nums', onRemove && 'gap-1 pr-1')}
    >
      {icon}
      <span className="truncate">{children}</span>
      {onRemove && (
        <ShadButton
          type="button"
          variant={null}
          size="icon-xs"
          className={REMOVE_BUTTON}
          aria-label={removeLabel ?? (typeof children === 'string' ? `Remover ${children}` : 'Remover seleção')}
          onClick={onRemove}
        >
          <XIcon />
        </ShadButton>
      )}
    </ShadBadge>
  );
}

export type BadgeTone = 'success' | 'danger' | 'warning' | 'caution' | 'info' | 'neutral' | 'primary';

/** O tom define a cor do texto e do contorno do Badge. */
const tones: Record<BadgeTone, { variant: 'default' | 'secondary' | 'destructive' | 'outline'; className?: string }> = {
  success: { variant: 'secondary', className: 'text-success-soft-foreground' },
  danger: { variant: 'destructive' },
  warning: { variant: 'outline', className: 'text-warning-soft-foreground' },
  // A marca tem um só âmbar: atenção e cautela compartilham o tom.
  caution: { variant: 'outline', className: 'text-warning-soft-foreground' },
  info: { variant: 'default' },
  neutral: { variant: 'secondary' },
  primary: { variant: 'default' },
};

export function Badge({
  tone = 'neutral',
  children,
  pill,
  wrap,
  asChild,
  className,
  ...props
}: Omit<ComponentProps<typeof ShadBadge>, 'variant'> & {
  tone?: BadgeTone;
  pill?: boolean;
  /** Rótulo longo pode quebrar sem esticar a superfície. */
  wrap?: boolean;
}) {
  const config = tones[tone];
  return (
    <ShadBadge
      {...props}
      asChild={asChild}
      variant={config.variant}
      data-tone={tone}
      className={cn(config.className, pill && 'tabular-nums', wrap && 'max-w-full whitespace-normal [overflow-wrap:anywhere]',
        asChild && '[&:is(button,a)]:min-h-6 disabled:pointer-events-none disabled:opacity-50', className)}
    >
      {children}
    </ShadBadge>
  );
}

/** Tons da bolinha de situação: os mesmos do Badge, mais `off` (desligado, sem cor). */
export type StatusTone = BadgeTone | 'off';

const DOT: Record<StatusTone, string> = {
  success: 'bg-success',
  warning: 'bg-warning',
  caution: 'bg-warning',
  danger: 'bg-destructive',
  info: 'bg-primary-action',
  primary: 'bg-primary-action',
  neutral: 'bg-muted-foreground',
  off: 'bg-input',
};

/**
 * Bolinha de situação (serviços, integrações, abas). Nunca sozinha: o texto equivalente fica ao lado ou em `label`,
 * lido pelos leitores de tela.
 */
export function StatusDot({ tone, label, className }: { tone: StatusTone; label?: string; className?: string }) {
  return (
    <span
      data-slot="status-dot"
      data-tone={tone}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn('inline-block size-2 shrink-0 rounded-full', DOT[tone], className)}
    />
  );
}

/**
 * Círculo com o ícone que identifica a entidade da linha ou do cabeçalho (escritório, plano, integração, contato).
 * Decorativo: o nome da entidade fica no texto ao lado. `active={false}` usa o cinza (registro inativo ou excluído).
 */
export function EntityIcon({ children, size = 'md', active = true, className }: { children: ReactNode; size?: 'sm' | 'md' | 'lg'; active?: boolean; className?: string }) {
  return (
    <span
      aria-hidden
      data-slot="entity-icon"
      className={cn(
        'flex shrink-0 items-center justify-center rounded-full',
        size === 'sm' && 'size-7 [&_:is(svg,[data-symbol])]:size-4',
        size === 'md' && 'size-9.5 [&_:is(svg,[data-symbol])]:size-5',
        size === 'lg' && 'size-14 [&_:is(svg,[data-symbol])]:size-8',
        active ? 'bg-primary-soft text-primary-soft-foreground' : 'bg-muted text-muted-foreground',
        className,
      )}
    >
      {children}
    </span>
  );
}

export function Counter({ value, tone = 'info', label, className }: { value: number; tone?: BadgeTone; label?: string; className?: string }) {
  return (
    <Badge
      tone={tone}
      data-slot="counter"
      role="img"
      aria-label={label ?? String(value)}
      title={value > 99 ? (label ?? String(value)) : undefined}
      className={cn('tabular-nums', className)}
    >
      {value > 99 ? '99+' : value}
    </Badge>
  );
}

/**
 * Avatar único do aplicativo, do Super Admin e do site: a foto (`src`) ou as iniciais brancas sobre o azul do botão primário.
 * `icon` troca as iniciais por um ícone (ex.: equipe). Sem `decorative`, é uma imagem com o nome; com `decorative`, o
 * nome já está no texto ao lado. `tooltip={false}` dispensa a dica com o nome (cabeçalho e menus, onde o nome aparece).
 */
export function Avatar({
  name,
  me,
  decorative,
  src,
  size,
  icon,
  tooltip = true,
  className,
  fallbackClassName,
}: {
  name?: string | null;
  me?: boolean;
  decorative?: boolean;
  src?: string;
  /** `xl` (56 px) é o do cabeçalho de resumo das páginas de detalhe. */
  size?: 'sm' | 'default' | 'lg' | 'xl';
  icon?: ReactNode;
  tooltip?: boolean;
  /** Classes da caixa do avatar (ex.: o tamanho da foto do perfil). */
  className?: string;
  /** Classes das iniciais (ex.: o corpo do texto num avatar maior). */
  fallbackClassName?: string;
}) {
  return (
    <Tooltip content={tooltip ? name ?? undefined : undefined}><ShadAvatar
      size={size === 'xl' ? 'lg' : size}
      className={cn(size === 'xl' && 'size-14 data-[size=lg]:size-14 [&_[data-slot=avatar-fallback]]:text-lg', className)}
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : (name ?? (me ? 'Eu' : 'Usuário'))}
      aria-hidden={decorative || undefined}
    >
      {src && <AvatarImage src={src} alt="" className="object-cover" />}
      <AvatarFallback className={fallbackClassName}>{icon ?? avatarInitials(name, me)}</AvatarFallback>
    </ShadAvatar></Tooltip>
  );
}

/**
 * Iniciais do avatar, as mesmas em todas as telas: a primeira letra do primeiro e do último nome, em maiúsculas
 * ("Maria da Silva" → "MS"; "Ana" → "A"); `me` mostra "EU" e, sem nome, "?".
 */
export function avatarInitials(name?: string | null, me?: boolean): string {
  if (me) return 'EU';
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return `${parts[0][0]}${parts.length > 1 ? parts[parts.length - 1][0] : ''}`.toLocaleUpperCase('pt-BR');
}
