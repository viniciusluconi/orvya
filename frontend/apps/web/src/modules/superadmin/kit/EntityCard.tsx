import { forwardRef, type CSSProperties, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Panel, RowMenu, type MenuItem } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';

/** Grade dos cartões: 1 coluna no celular, 2 no tablet, 3 em telas largas e 4 nas muito largas (como no Chatwoot). */
export const ENTITY_CARD_GRID = 'grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4';

export interface EntityCardFact {
  label: string;
  value: ReactNode;
}

/**
 * Cartão de uma entidade do painel (integração, plano…), no formato dos cartões de recurso do console do Chatwoot:
 * uma linha com o quadro de ícone de 36 px com borda, o título em 14 px e a descrição numa linha só; abaixo, alinhados ao
 * título, a situação, o conteúdo próprio e os dados numa linha compacta. O cartão inteiro abre o detalhe
 * (`to` para uma rota ou `onOpen`); o menu ⋮ e o `leading` (ex.: a alça de arrastar) ficam por cima do link.
 */
export const EntityCard = forwardRef<
  HTMLElement,
  {
    title: string;
    icon: ReactNode;
    iconActive?: boolean;
    description?: ReactNode;
    to?: string;
    onOpen?: () => void;
    menu?: MenuItem[];
    status?: ReactNode;
    children?: ReactNode;
    facts?: EntityCardFact[];
    leading?: ReactNode;
    className?: string;
    style?: CSSProperties;
  }
>(function EntityCard(
  {
    title,
    icon,
    iconActive = true,
    description,
    to,
    onOpen,
    menu,
    status,
    children,
    facts,
    leading,
    className,
    style,
  },
  ref,
) {
  // O link (ou botão) cobre o cartão todo com o `after:inset-0`; o que é clicável por cima dele leva `relative z-10`.
  const stretched =
    'block truncate text-left text-sm font-medium leading-[21px] text-foreground no-underline outline-none after:absolute after:inset-0 after:rounded-xl';
  return (
    <Panel
      ref={ref as never}
      as="article"
      aria-label={title}
      style={style}
      className={cn(
        'relative flex h-full flex-col gap-1.5 rounded-xl p-3.5 transition-colors has-[[data-card-open]:focus-visible]:ring-2 has-[[data-card-open]:focus-visible]:ring-ring',
        (to || onOpen) && 'hover:border-primary-soft-border hover:bg-primary-soft/40',
        className,
      )}
    >
      <div className="flex items-center gap-3">
        {leading && <div className="relative z-10 -ml-1 self-center">{leading}</div>}
        {/* Quadro do ícone do console do Chatwoot: 36 px, borda fina, fundo branco e o ícone no azul da marca. */}
        <span
          aria-hidden
          className={cn(
            'grid size-9 shrink-0 place-items-center rounded-lg border border-border bg-white text-primary dark:bg-(--sa-slate-3) [&_:is(svg,[data-symbol])]:size-5',
            !iconActive && 'text-(--sa-faint) grayscale',
          )}
        >
          {icon}
        </span>
        <div className="min-w-0 flex-1">
          {to ? (
            <Link data-card-open to={to} className={stretched}>
              {title}
            </Link>
          ) : onOpen ? (
            <button
              data-card-open
              type="button"
              onClick={onOpen}
              className={cn(stretched, 'cursor-pointer bg-transparent p-0')}
            >
              {title}
            </button>
          ) : (
            <span className="block truncate text-sm font-medium leading-[21px]">{title}</span>
          )}
          {description && (
            <p
              className="m-0 truncate text-xs text-muted-foreground"
              title={typeof description === 'string' ? description : undefined}
            >
              {description}
            </p>
          )}
        </div>
        {menu && (
          <div className="relative z-10 -mr-1.5">
            <RowMenu items={menu} label={`Ações para ${title}`} />
          </div>
        )}
      </div>
      {/* Situação, conteúdo e dados alinhados ao título (36 px do ícone + 12 px). */}
      {status && <div className="flex min-w-0 flex-wrap items-center gap-2 pl-12">{status}</div>}
      {children && <div className="pl-12">{children}</div>}
      {facts && facts.length > 0 && (
        <dl className="m-0 mt-auto flex flex-wrap gap-x-3.5 gap-y-0.5 pt-0.5 pl-12 text-xs">
          {facts.map((fact) => (
            <div key={fact.label} className="flex min-w-0 items-baseline gap-1">
              <dt className="text-(--sa-faint)">{fact.label}</dt>
              <dd className="m-0 min-w-0 truncate font-medium tabular-nums">{fact.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </Panel>
  );
});
