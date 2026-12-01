import { forwardRef, type CSSProperties, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { EntityIcon, Panel, RowMenu, type MenuItem } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';

/** Grade dos cartões: 1 coluna no celular, 2 no tablet e 3 em telas largas. */
export const ENTITY_CARD_GRID = 'grid gap-4 sm:grid-cols-2 xl:grid-cols-3';

export interface EntityCardFact { label: string; value: ReactNode }

/**
 * Cartão de uma entidade do painel (integração, plano…): ícone da função (24 px num quadro de 44 px), título em 18 px,
 * descrição, uma linha de situação, o conteúdo próprio e um rodapé com até 3 dados. O cartão inteiro abre o detalhe
 * (`to` para uma rota ou `onOpen`); o menu ⋮ e o `leading` (ex.: a alça de arrastar) ficam por cima do link.
 */
export const EntityCard = forwardRef<HTMLElement, {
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
}>(function EntityCard({ title, icon, iconActive = true, description, to, onOpen, menu, status, children, facts, leading, className, style }, ref) {
  // O link (ou botão) cobre o cartão todo com o `after:inset-0`; o que é clicável por cima dele leva `relative z-10`.
  const stretched = 'block text-left text-lg font-semibold leading-snug text-foreground no-underline outline-none after:absolute after:inset-0 after:rounded-lg';
  return (
    <Panel
      ref={ref as never}
      as="article"
      aria-label={title}
      style={style}
      className={cn('relative flex h-full flex-col transition-colors hover:border-primary-soft-border has-[[data-card-open]:focus-visible]:ring-2 has-[[data-card-open]:focus-visible]:ring-ring', className)}
    >
      <div className="flex items-start gap-3 p-5 pb-3">
        {leading && <div className="relative z-10 -ml-1 self-center">{leading}</div>}
        <EntityIcon active={iconActive} className="size-11 [&_:is(svg,[data-symbol])]:size-6!">{icon}</EntityIcon>
        <div className="min-w-0 flex-1 pt-0.5">
          {to
            ? <Link data-card-open to={to} className={stretched}>{title}</Link>
            : onOpen
              ? <button data-card-open type="button" onClick={onOpen} className={cn(stretched, 'cursor-pointer bg-transparent p-0')}>{title}</button>
              : <span className="block text-lg font-semibold leading-snug">{title}</span>}
          {description && <p className="m-0 mt-1 line-clamp-2 text-sm text-muted-foreground">{description}</p>}
        </div>
        {menu && <div className="relative z-10 -mt-1 -mr-2"><RowMenu items={menu} label={`Ações para ${title}`} /></div>}
      </div>
      {status && <div className="flex min-w-0 flex-wrap items-center gap-2 px-5 pb-3">{status}</div>}
      {children && <div className="px-5 pb-4">{children}</div>}
      {facts && facts.length > 0 && (
        <dl className={cn('mt-auto grid gap-3 border-t border-border px-5 py-3 text-xs', facts.length === 3 ? 'grid-cols-3' : facts.length === 1 ? 'grid-cols-1' : 'grid-cols-2')}>
          {facts.map((fact) => (
            <div key={fact.label} className="min-w-0">
              <dt className="text-muted-foreground">{fact.label}</dt>
              <dd className="m-0 mt-0.5 truncate">{fact.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </Panel>
  );
});
