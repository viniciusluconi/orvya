import { Fragment, type ReactNode } from 'react';
import { cn } from '@orvya/ui/lib/utils';
import type { TabItem } from './Layout';

/** Mesmo estilo dos itens do menu lateral: cantos arredondados, hover e ativo em Bruma, ativo em Azul Profundo e semibold. */
const ITEM = 'secondary-nav-item flex h-auto w-full shrink-0 items-center gap-3 rounded-sm px-3 py-2.5 text-left text-sm whitespace-nowrap text-foreground no-underline outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50 max-md:w-auto';

/**
 * Navegação secundária: coluna de seções à esquerda do conteúdo, separada por um divisor vertical.
 * Abaixo de `md` vira uma faixa horizontal rolável acima do conteúdo. Com `renderLink`, os itens são links de rota.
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
        {items.filter((item) => !item.hidden).map((item) => {
          const active = item.key === value;
          const className = cn(ITEM, active && 'bg-accent font-semibold text-primary-text');
          return renderLink ? (
            <Fragment key={item.key}>{renderLink(item, { className, 'aria-current': active ? 'page' : undefined })}</Fragment>
          ) : (
            <button key={item.key} type="button" className={className} aria-current={active || undefined} onClick={() => onChange?.(item.key)}>
              {item.label}
              {item.badge}
            </button>
          );
        })}
      </nav>
      <div className="flex min-w-0 flex-1 flex-col gap-4 md:pl-6">{children}</div>
    </div>
  );
}
