import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { cn } from '@orvya/ui/lib/utils';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@orvya/ui/shadcn/dropdown-menu';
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
  /** Rótulo do grupo, antes do primeiro item dele. */
  group?: string;
  /** Linha antes do item. */
  divider?: boolean;
  hidden?: boolean;
}

/**
 * Seta ▾ dentro de uma aba com seções e o menu delas (17/12/2026, pedido do dono, no lugar da coluna de navegação
 * secundária): abre com o ponteiro sobre a aba inteira (aberta ou não) ou pelo clique/teclado na seta, logo abaixo da aba
 * e alinhado à esquerda dela; fecha ao sair da aba e do menu. Os itens são links de rota para a seção.
 */
export function TabSectionMenu({ sections, label }: { sections: TabSection[]; label: string }) {
  const trigger = useRef<HTMLSpanElement>(null);
  const tab = useRef<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);
  const [offsets, setOffsets] = useState({ side: 4, align: 0 });
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const place = () => {
    const t = tab.current?.getBoundingClientRect();
    const s = trigger.current?.getBoundingClientRect();
    if (t && s) setOffsets({ side: t.bottom - s.bottom + 4, align: t.left - s.left });
  };
  const show = () => {
    clearTimeout(timer.current);
    place();
    setOpen(true);
  };
  const hideSoon = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setOpen(false), 180);
  };
  useEffect(() => {
    const el = trigger.current?.closest<HTMLElement>('.orvya-tab');
    if (!el || el.closest('.orvya-tab-ruler')) return;
    tab.current = el;
    el.addEventListener('pointerenter', show);
    el.addEventListener('pointerleave', hideSoon);
    return () => {
      el.removeEventListener('pointerenter', show);
      el.removeEventListener('pointerleave', hideSoon);
      clearTimeout(timer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Aberto, o menu acompanha a aba: na barra compacta ela se expande depois do hover (a seta anda para a direita), e o
  // menu fica sempre alinhado à esquerda da aba expandida, logo abaixo dela.
  useEffect(() => {
    const el = tab.current;
    if (!open || !el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => place());
    observer.observe(el);
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const visible = sections.filter((section) => !section.hidden);
  return (
    <DropdownMenu modal={false} open={open} onOpenChange={(next) => (next ? show() : setOpen(false))}>
      <DropdownMenuTrigger asChild>
        <span
          ref={trigger}
          role="button"
          tabIndex={0}
          data-tab-sections=""
          aria-label={`Seções de ${label}`}
          className="section-menu-trigger"
          // A seta fica dentro da aba: o clique não troca de aba nem segue o link dela.
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
          }}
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
        onPointerEnter={() => clearTimeout(timer.current)}
        onPointerLeave={hideSoon}
      >
        {visible.map((section, index) => (
          <Fragment key={section.key}>
            {section.divider && index > 0 && <DropdownMenuSeparator />}
            {section.group && section.group !== visible[index - 1]?.group && (
              <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">{section.group}</DropdownMenuLabel>
            )}
            <DropdownMenuItem asChild>
              <RouteLink
                to={section.to}
                aria-current={section.active ? 'page' : undefined}
                className="no-underline"
                onClick={() => setOpen(false)}
              >
                {section.icon && (
                  <span aria-hidden className="flex shrink-0 [&_:is(svg,[data-symbol])]:size-4!">
                    {section.icon}
                  </span>
                )}
                <span className="min-w-0 flex-1 truncate">{section.label}</span>
                <Icon name="check" className={cn('ml-1 shrink-0', !section.active && 'invisible')} aria-hidden />
              </RouteLink>
            </DropdownMenuItem>
          </Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
