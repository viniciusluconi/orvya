import { Tooltip } from './Tooltip';
import type { ComponentProps, ReactNode } from 'react';
import { XIcon } from '@orvya/ui/icons';
import { Badge as ShadBadge } from '@orvya/ui/shadcn/badge';
import { Button as ShadButton } from '@orvya/ui/shadcn/button';
import { Avatar as ShadAvatar, AvatarFallback, AvatarImage } from '@orvya/ui/shadcn/avatar';
import { cn } from '@orvya/ui/lib/utils';

/** O botão do X mede 10 px na etiqueta. A área de clique se estende até 24 px. */
const REMOVE_BUTTON =
  'relative size-2.5 rounded-xs border-0 p-0 text-inherit before:absolute before:-inset-[7px] hover:text-primary-text';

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
      className={cn('max-w-full', filter && 'rounded-control-sm tabular-nums', onRemove && 'gap-1 pr-1')}
    >
      {icon}
      <span className="truncate">{children}</span>
      {onRemove && (
        <ShadButton
          type="button"
          variant={null}
          size="icon-xs"
          className={REMOVE_BUTTON}
          aria-label={
            removeLabel ?? (typeof children === 'string' ? `Remover ${children}` : 'Remover seleção')
          }
          onClick={onRemove}
        >
          <XIcon className="size-2.5!" />
        </ShadButton>
      )}
    </ShadBadge>
  );
}

export type BadgeTone = 'success' | 'danger' | 'warning' | 'caution' | 'info' | 'neutral' | 'primary';

/** O tom define a cor do texto e do contorno do Badge. */
const tones: Record<
  BadgeTone,
  { variant: 'default' | 'secondary' | 'destructive' | 'outline'; className?: string }
> = {
  // Verde (05/12/2026): fundo verde suave com o texto verde, como o "Ativo" dos processos.
  success: { variant: 'secondary', className: 'bg-success-soft text-success-soft-foreground' },
  danger: { variant: 'destructive' },
  warning: { variant: 'outline', className: 'text-warning-soft-foreground' },
  // A marca tem um só âmbar: atenção e cautela compartilham o tom.
  caution: { variant: 'outline', className: 'text-warning-soft-foreground' },
  info: { variant: 'default' },
  neutral: { variant: 'secondary' },
  primary: { variant: 'default' },
};

/** Fundo dos selos cheios (Badge e contador `solid`): a cor forte do tom, a mesma nos dois temas, sob o texto branco. */
const SOLID_COUNTER: Record<BadgeTone, string> = {
  danger: 'bg-(--identity-danger)',
  success: 'bg-(--identity-success)',
  warning: 'bg-(--identity-warning)',
  caution: 'bg-(--identity-warning)',
  info: 'bg-(--identity-primary)',
  primary: 'bg-(--identity-primary)',
  neutral: 'bg-(--identity-graphite)',
};

export function Badge({
  tone = 'neutral',
  children,
  pill,
  wrap,
  solid,
  asChild,
  className,
  ...props
}: Omit<ComponentProps<typeof ShadBadge>, 'variant'> & {
  tone?: BadgeTone;
  pill?: boolean;
  /** Selo cheio: fundo na cor forte do tom e texto branco, sem contorno (ex.: a situação "Concluída" das atividades). */
  solid?: boolean;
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
      className={cn(
        config.className,
        solid && [SOLID_COUNTER[tone], 'text-white outline-0'],
        pill && 'tabular-nums',
        wrap && 'max-w-full whitespace-normal [overflow-wrap:anywhere]',
        asChild && '[&:is(button,a)]:min-h-6 disabled:pointer-events-none disabled:opacity-50',
        className,
      )}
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
export function StatusDot({
  tone,
  label,
  className,
}: {
  tone: StatusTone;
  label?: string;
  className?: string;
}) {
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
 * Ícone que identifica a entidade da linha ou do cabeçalho (escritório, plano, integração, contato), sem fundo, no
 * centro de uma área quadrada que mantém o alinhamento das linhas. Decorativo: o nome da entidade fica no texto ao lado.
 * `active={false}` usa o cinza (registro inativo ou excluído).
 */
export function EntityIcon({
  children,
  size = 'md',
  active = true,
  className,
}: {
  children: ReactNode;
  size?: 'sm' | 'md' | 'lg';
  active?: boolean;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      data-slot="entity-icon"
      className={cn(
        'flex shrink-0 items-center justify-center',
        size === 'sm' && 'size-7 [&_:is(svg,[data-symbol])]:size-4',
        size === 'md' && 'size-9.5 [&_:is(svg,[data-symbol])]:size-5',
        size === 'lg' && 'size-14 [&_:is(svg,[data-symbol])]:size-8',
        active ? 'text-primary-soft-foreground' : 'text-muted-foreground',
        className,
      )}
    >
      {children}
    </span>
  );
}

/**
 * Quantidade num selo. O padrão é o neutro da identidade: fundo branco (o fundo da página) com contorno fino e o
 * número em grafite escuro, centralizado, porque quantidade informa, não é ação nem status, e o azul fica para o que
 * é clicável. O fundo branco com contorno também resolve o contraste sobre os dias do calendário, que têm fundo
 * próprio (seleção, hoje, hover): um selo cinza se perderia neles. Formato de selo: raio dos badges (4 px), 20 px de
 * altura, número de 11 px em 400 tabular (desde 16/12/2026; antes, 600). Cor só onde há alerta ou estado, com o tom explícito (ex.: o `solid`
 * vermelho de não lidas no canto do sino); `solid` nos demais tons é o selo cheio, na cor forte do tom com o número
 * branco, sem contorno.
 */
/**
 * Contador sólido no canto de um botão (dias do minicalendário da área de trabalho, sino do cabeçalho): 15 px de altura e
 * 14 px de largura mínima (cresce com "12" e "99+"), 2 px de lado e 11 px de texto. O `!` vence a altura e o padding do
 * Badge e o `[&>span]:text-xs` dos botões. Usar com `tone="danger" solid`.
 */
export const CORNER_COUNTER = 'h-[15px]! min-w-[14px]! min-h-px px-0.5! pt-0! pb-px! text-[11px]!';

export function Counter({
  value,
  tone = 'neutral',
  label,
  solid,
  className,
}: {
  value: number;
  tone?: BadgeTone;
  label?: string;
  solid?: boolean;
  className?: string;
}) {
  return (
    <Badge
      tone={tone}
      data-slot="counter"
      role="img"
      aria-label={label ?? String(value)}
      title={value > 99 ? (label ?? String(value)) : undefined}
      className={cn(
        'h-5 min-w-5 items-center justify-center rounded-sm px-1.5 text-center text-[11px] leading-none font-normal tabular-nums',
        !solid &&
          'bg-background text-secondary-foreground outline-1 outline-solid -outline-offset-1 outline-border',
        solid && [
          SOLID_COUNTER[tone],
          'px-1 py-0 text-[11px] leading-4 font-normal normal-case text-white outline-0',
        ],
        className,
      )}
    >
      {value > 99 ? '99+' : value}
    </Badge>
  );
}

export type ActionChipTone = 'primary';

const ACTION_CHIP_TONE: Record<ActionChipTone, string> = {
  // O contorno do Badge: a cor do texto a 60%.
  primary:
    'text-primary-text outline-1 outline-solid -outline-offset-1 outline-[color:color-mix(in_srgb,currentColor_60%,transparent)]',
};

/**
 * Parte clicável do chip: ocupa toda a altura, e o fundo do hover chega às bordas, recortado pelo raio do chip. O foco
 * do teclado é a linha de foco do design system por dentro, já que o chip recorta o que passa da borda.
 */
const CHIP_SEGMENT =
  'inline-flex min-w-0 items-center hover:bg-current/10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--focus-outline) disabled:pointer-events-none disabled:opacity-50';

/**
 * Ação sugerida em forma de etiqueta, na própria linha: criar a audiência que o andamento indica. Tem a tipografia do Badge (9 px, caixa alta, 500), o ícone de 11 px e 24 px de altura, a área mínima de toque.
 * `actions` ficam à direita, depois de um divisor, com o `ActionChipButton` (ex.: os polegares da sugestão), e o chip
 * vira um grupo com o nome `groupLabel`. As demais props vão para o botão principal.
 */
export function ActionChip({
  tone = 'primary',
  icon,
  children,
  actions,
  groupLabel,
  dashed,
  className,
  type = 'button',
  ...props
}: Omit<ComponentProps<'button'>, 'children'> & {
  tone?: ActionChipTone;
  icon: ReactNode;
  children: ReactNode;
  actions?: ReactNode;
  groupLabel?: string;
  /** Contorno tracejado: a sugestão pede conferência (ex.: baixa confiança). */
  dashed?: boolean;
}) {
  return (
    <span
      data-slot="action-chip"
      data-tone={tone}
      role={actions ? 'group' : undefined}
      aria-label={actions ? groupLabel : undefined}
      className={cn(
        'inline-flex min-h-6 max-w-full shrink-0 items-stretch overflow-hidden rounded-control-sm text-[11px] leading-[normal] font-normal uppercase',
        ACTION_CHIP_TONE[tone],
        dashed && 'outline-dashed',
        className,
      )}
    >
      <button
        type={type}
        {...props}
        className={cn(
          CHIP_SEGMENT,
          'gap-[7px] px-[7px] py-1 text-left uppercase whitespace-normal [overflow-wrap:anywhere] [&>[data-symbol]]:size-3.5',
        )}
      >
        {icon}
        <span>{children}</span>
      </button>
      {actions && (
        <span className="flex items-stretch border-l border-[color:color-mix(in_srgb,currentColor_30%,transparent)]">
          {actions}
        </span>
      )}
    </span>
  );
}

/** Ação só de ícone dentro do `ActionChip`: 24 px de largura, ícone de 14 px na cor do chip e a dica com o `label`. */
export function ActionChipButton({
  label,
  className,
  type = 'button',
  ...props
}: ComponentProps<'button'> & { label: string }) {
  return (
    <Tooltip content={label}>
      <button
        type={type}
        aria-label={label}
        {...props}
        className={cn(CHIP_SEGMENT, 'w-6 justify-center [&>[data-symbol]]:size-3.5', className)}
      />
    </Tooltip>
  );
}

/**
 * Avatar único do aplicativo, do Super Admin e do site: a foto (`src`) ou as iniciais brancas sobre o azul do botão primário.
 * `icon` troca as iniciais por um ícone (ex.: equipe). Sem `decorative`, é uma imagem com o nome; com `decorative`, o
 * nome já está no texto ao lado e a dica com o nome não aparece. `tooltip={false}` dispensa a dica também nos demais casos
 * (cabeçalho e menus, onde o nome aparece).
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
    <Tooltip content={tooltip && !decorative ? (name ?? undefined) : undefined}>
      <ShadAvatar
        size={size === 'xl' ? 'lg' : size}
        className={cn(
          size === 'xl' && 'size-14 data-[size=lg]:size-14 [&_[data-slot=avatar-fallback]]:text-lg',
          className,
        )}
        role={decorative ? undefined : 'img'}
        aria-label={decorative ? undefined : (name ?? (me ? 'Eu' : 'Usuário'))}
        aria-hidden={decorative || undefined}
      >
        {src && <AvatarImage src={src} alt="" className="object-cover" />}
        <AvatarFallback className={fallbackClassName}>{icon ?? avatarInitials(name, me)}</AvatarFallback>
      </ShadAvatar>
    </Tooltip>
  );
}

/**
 * Pessoas de um registro nas listas (desde 25/11/2026): avatares de 24 px no cinza claro (token `neutral-200`)
 * com as iniciais de 12 px em 600 no cinza escuro (`neutral-700`), sobrepostos 5 px, cada um com um anel branco de 1 px que o separa do
 * anterior. Com uma pessoa só, a lista usa o mesmo grupo, para o avatar ter o mesmo visual.
 */
export function AvatarStack({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      data-slot="avatar-stack"
      className={cn(
        'flex shrink-0 items-center -space-x-[5px]',
        '**:data-[slot=avatar]:size-6 **:data-[slot=avatar]:ring-1 **:data-[slot=avatar]:ring-white',
        '**:data-[slot=avatar-fallback]:bg-neutral-200 **:data-[slot=avatar-fallback]:text-xs **:data-[slot=avatar-fallback]:text-neutral-700',
        className,
      )}
    >
      {children}
    </div>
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
