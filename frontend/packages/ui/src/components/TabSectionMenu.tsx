import { Fragment, useEffect, type ReactNode } from 'react';
import { cn } from '@orvya/ui/lib/utils';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@orvya/ui/shadcn/dropdown-menu';
import { useTabMenu } from '@orvya/ui/hooks/use-tab-menu';
import { Icon } from './Icon';
import { RouteLink } from './RouteLink';

/** Seção de uma aba (`TabItem.sectionMenu`): abre pelo menu da aba, com o ponteiro sobre ela, mesmo com a aba fechada. */
export interface TabSection {
  key: string;
  label: ReactNode;
  icon?: ReactNode;
  /** Endereço da seção (a aba já aberta nela). */
  to: string;
  /** Seção aberta agora (marcada no menu). */
  active?: boolean;
  /** Linha antes do item. */
  divider?: boolean;
  hidden?: boolean;
}

/**
 * Seta ▾ dentro de uma aba com seções e o menu delas (17/12/2026, pedido do dono, no lugar da coluna de navegação
 * secundária): abre com o mouse sobre a aba inteira (aberta ou não) ou pelo toque, clique ou teclado na seta, logo
 * abaixo da aba e alinhado à esquerda dela; fecha ao sair da aba e do menu. Os itens são links de rota para a seção.
 */
export function TabSectionMenu({ sections, label }: { sections: TabSection[]; label: string }) {
  const {
    open,
    offsets,
    place,
    attach,
    close,
    onOpenChange,
    triggerRef,
    triggerProps,
    contentProps,
    itemProps,
  } = useTabMenu();
  useEffect(() => {
    const el = triggerRef.current?.closest<HTMLElement>('.orvya-tab');
    if (!el || el.closest('.orvya-tab-ruler')) return;
    return attach(el);
  }, [attach, triggerRef]);
  // Aberto, o menu acompanha a aba se a largura dela mudar (ex.: o contador chega depois), sempre alinhado à esquerda.
  useEffect(() => {
    const el = triggerRef.current?.closest('.orvya-tab');
    if (!open || !el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => place());
    observer.observe(el);
    return () => observer.disconnect();
  }, [open, place, triggerRef]);
  const visible = sections.filter((section) => !section.hidden);
  return (
    <DropdownMenu modal={false} open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>
        <span
          ref={(el) => {
            triggerRef.current = el;
          }}
          role="button"
          tabIndex={0}
          data-tab-sections=""
          aria-label={`Seções de ${label}`}
          {...triggerProps}
        >
          <Icon name="angle-down" aria-hidden />
        </span>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        sideOffset={offsets.side}
        alignOffset={offsets.align}
        collisionPadding={8}
        aria-label={`Seções de ${label}`}
        className="z-50 min-w-56 max-w-[calc(100vw-var(--space-5))]"
        {...contentProps}
      >
        {visible.map((section, index) => (
          <Fragment key={section.key}>
            {section.divider && index > 0 && <DropdownMenuSeparator />}
            <DropdownMenuItem asChild {...itemProps}>
              <RouteLink
                to={section.to}
                aria-current={section.active ? 'page' : undefined}
                className="no-underline"
                onClick={close}
              >
                {section.icon && (
                  <span aria-hidden className="flex shrink-0 [&_:is(svg,[data-symbol])]:size-4!">
                    {section.icon}
                  </span>
                )}
                <span className="min-w-0 flex-1 truncate">{section.label}</span>
                <Icon
                  name="check"
                  className={cn('ml-1 shrink-0', !section.active && 'invisible')}
                  aria-hidden
                />
              </RouteLink>
            </DropdownMenuItem>
          </Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
