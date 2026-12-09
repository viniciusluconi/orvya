import { Fragment, useRef, type ReactNode } from 'react';
import { cn } from '@orvya/ui/lib/utils';
import { sidebarNavigationItemClass, SidebarGroupLabel } from '@orvya/ui/shadcn/sidebar';
import { TabContent, useActiveItemInView, type TabItem, type TabLinkRenderer } from './Layout';

/**
 * Navegação secundária: coluna de seções à esquerda do conteúdo, separada por um divisor vertical.
 * Abaixo de `lg` (1024 px: celular e tablet) vira uma faixa horizontal rolável acima do conteúdo, para a coluna de 255 px
 * não apertar o conteúdo no tablet. Com `renderLink`, os itens são links de rota.
 * Itens com `group` ganham o rótulo do grupo antes do primeiro deles (só na coluna). Cada item tem o desenho do item do
 * menu principal (40 px de altura, mesmo padding, fundo e barra azul do item atual), mas sem ícone (desde 28/11/2026): só
 * rótulo, contador e situação (`TabContent` sem `icon`), também quando é link (`content`). Na faixa do celular, o item
 * atual fica à vista.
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
  renderLink?: TabLinkRenderer<K>;
  ariaLabel: string;
  children: ReactNode;
  className?: string;
}) {
  const nav = useRef<HTMLElement>(null);
  useActiveItemInView(nav, value);
  return (
    <div className={cn('flex min-w-0 flex-col gap-3 lg:flex-row lg:gap-0', className)}>
      <nav
        ref={nav}
        aria-label={ariaLabel}
        className="flex min-w-0 shrink-0 gap-0.5 overflow-x-auto bg-sidebar px-2 pt-1 pb-1 text-sidebar-foreground [scrollbar-width:none] lg:w-(--size-sidebar-w) lg:flex-col lg:self-stretch lg:overflow-visible lg:border-r lg:border-sidebar-border lg:pb-4 [&::-webkit-scrollbar]:hidden"
      >
        {items
          .filter((item) => !item.hidden)
          .map((item, index, visible) => {
            const active = item.key === value;
            const itemClass = cn(sidebarNavigationItemClass, 'h-10 shrink-0 no-underline max-lg:w-auto');
            const content = <TabContent item={{ ...item, icon: undefined }} sidebar />;
            const group =
              item.group && item.group !== visible[index - 1]?.group ? (
                <SidebarGroupLabel className="hidden px-3 text-muted-foreground lg:flex">
                  {item.group}
                </SidebarGroupLabel>
              ) : null;
            return (
              <Fragment key={item.key}>
                {item.divider && index > 0 && (
                  <hr
                    data-slot="secondary-sidebar-divider"
                    aria-hidden
                    className="mx-3 my-2 hidden border-0 border-t border-sidebar-border lg:block"
                  />
                )}
                {group}
                {renderLink ? (
                  renderLink(
                    item,
                    { className: itemClass, 'aria-current': active ? 'page' : undefined },
                    content,
                  )
                ) : (
                  <button
                    type="button"
                    className={itemClass}
                    aria-current={active || undefined}
                    onClick={() => onChange?.(item.key)}
                  >
                    {content}
                  </button>
                )}
              </Fragment>
            );
          })}
      </nav>
      <div className="flex min-w-0 flex-1 flex-col gap-4 lg:pl-6">{children}</div>
    </div>
  );
}
