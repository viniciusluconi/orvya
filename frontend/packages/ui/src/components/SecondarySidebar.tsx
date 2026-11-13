import { Fragment, type ReactNode } from 'react';
import { cn } from '@orvya/ui/lib/utils';
import type { TabItem } from './Layout';

/** Mesmo estilo dos itens do menu lateral: cantos arredondados, hover e ativo em Bruma, ativo em Azul Profundo e semibold. */
const ITEM = 'secondary-nav-item flex h-auto w-full shrink-0 items-center gap-3 rounded-sm px-3 py-2.5 text-left text-sm whitespace-nowrap text-foreground no-underline outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50 max-md:w-auto';

/**
 * Navegação secundária: coluna de seções à esquerda do conteúdo, separada por um divisor vertical.
 * Abaixo de `md` vira uma faixa horizontal rolável acima do conteúdo. Com `renderLink`, os itens são links de rota.
 * Itens com `group` ganham o rótulo do grupo antes do primeiro deles (só na coluna).
 */
export function SecondarySidebar<K extends string>({
  items,
  value,
  onChange,
  renderLink,
  ariaLabel,
  children,
  className,
}: {
  items: TabItem<K>[];
  value: K;
  onChange?: (key: K) => void;
  renderLink?: (item: TabItem<K>, props: { className: string; 'aria-current'?: 'page' }) => ReactNode;
  ariaLabel: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex min-w-0 flex-col gap-3 md:flex-row md:gap-0', className)}>
      <nav
        aria-label={ariaLabel}
        className="flex shrink-0 gap-0.5 overflow-x-auto [scrollbar-width:none] md:w-60 md:flex-col md:self-stretch md:overflow-visible md:border-r md:border-border md:pr-5 [&::-webkit-scrollbar]:hidden"
      >
        {items.filter((item) => !item.hidden).map((item, index, visible) => {
          const active = item.key === value;
          const className = cn(ITEM, active && 'bg-accent font-semibold text-primary-text');
          const group = item.group && item.group !== visible[index - 1]?.group
            ? <span className="hidden px-3 pt-4 pb-1 text-xs font-semibold text-muted-foreground first:pt-0 md:block">{item.group}</span>
            : null;
          return (
            <Fragment key={item.key}>
              {group}
              {renderLink ? renderLink(item, { className, 'aria-current': active ? 'page' : undefined }) : (
                <button type="button" className={className} aria-current={active || undefined} onClick={() => onChange?.(item.key)}>
                  {item.label}
                  {item.badge}
                </button>
              )}
            </Fragment>
          );
        })}
      </nav>
      <div className="flex min-w-0 flex-1 flex-col gap-4 md:pl-6">{children}</div>
    </div>
  );
}
