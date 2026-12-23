import {
  Fragment,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type PointerEvent,
  type ReactNode,
} from 'react';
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
 * Menu que abre com o ponteiro sobre o gatilho e fecha ao sair dele e do menu (o "Mais" das abas). No toque e no
 * teclado, abre e fecha pelo clique, por Enter, Espaço ou seta para baixo.
 */
export function useHoverMenu() {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const byPointer = useRef(false);
  useEffect(() => () => clearTimeout(timer.current), []);
  const keep = () => clearTimeout(timer.current);
  const hideSoon = (event: PointerEvent) => {
    if (event.pointerType === 'touch') return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setOpen(false), 180);
  };
  return {
    root: {
      modal: false,
      open,
      onOpenChange: (next: boolean) => {
        clearTimeout(timer.current);
        byPointer.current = false;
        setOpen(next);
      },
    },
    trigger: {
      ref: trigger,
      onPointerEnter: (event: PointerEvent) => {
        if (event.pointerType === 'touch') return;
        clearTimeout(timer.current);
        byPointer.current = true;
        setOpen(true);
      },
      onPointerLeave: hideSoon,
      // Já aberto pelo ponteiro, o clique do mouse não fecha o menu.
      onPointerDown: (event: PointerEvent) => {
        if (open && event.pointerType !== 'touch') event.preventDefault();
      },
    },
    content: {
      onPointerEnter: keep,
      onPointerLeave: hideSoon,
      // O gatilho cuida do próprio clique: sem isto, ele contaria como clique fora e fecharia o menu.
      onInteractOutside: (event: Event) => {
        if (trigger.current?.contains(event.target as Node)) event.preventDefault();
      },
      // Aberto só pela passagem do ponteiro, o foco não vai para a aba ao fechar.
      onCloseAutoFocus: (event: Event) => {
        if (byPointer.current) event.preventDefault();
      },
    },
    /** Submenu dentro do menu: o ponteiro nele mantém os dois abertos. */
    sub: { onPointerEnter: keep, onPointerLeave: hideSoon },
    close: () => setOpen(false),
  };
}

/** Itens de um menu de seções: links de rota, com a seção aberta marcada. */
export function TabSectionItems({
  sections,
  onPick,
  itemProps,
}: {
  sections: TabSection[];
  onPick?: () => void;
  itemProps?: Partial<ComponentProps<typeof DropdownMenuItem>>;
}) {
  return sections
    .filter((section) => !section.hidden)
    .map((section, index) => (
      <Fragment key={section.key}>
        {section.divider && index > 0 && <DropdownMenuSeparator />}
        <DropdownMenuItem asChild {...itemProps}>
          <RouteLink
            to={section.to}
            aria-current={section.active ? 'page' : undefined}
            className="no-underline"
            onClick={onPick}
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
    ));
}

/**
 * Aba com seções numa barra de links (23/12/2026, pedido do dono): a aba não é link, só abre a lista das seções, com o
 * ponteiro sobre ela ou pelo clique; quem leva à página é o item da lista. `children` é o conteúdo da aba.
 */
export function TabSectionTab({
  sections,
  label,
  active,
  children,
}: {
  sections: TabSection[];
  label: string;
  active: boolean;
  children: ReactNode;
}) {
  const { open, attach, close, onOpenChange, triggerRef, triggerProps, contentProps, itemProps } =
    useTabMenu();
  // A aba inteira é o gatilho: toque, teclado e foco seguem as mesmas regras da seta das outras abas.
  useEffect(() => (triggerRef.current ? attach(triggerRef.current) : undefined), [attach, triggerRef]);
  return (
    <DropdownMenu modal={false} open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          {...triggerProps}
          ref={(el) => {
            triggerRef.current = el;
          }}
          className="orvya-tab inline-flex items-center gap-1.5"
          aria-current={active ? 'page' : undefined}
        >
          {children}
          <span aria-hidden data-tab-sections="" className="section-menu-trigger">
            <Icon name="angle-down" />
          </span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        sideOffset={4}
        collisionPadding={8}
        aria-label={`Seções de ${label}`}
        className="z-50 min-w-56 max-w-[calc(100vw-var(--space-5))]"
        {...contentProps}
      >
        <TabSectionItems sections={sections} onPick={close} itemProps={itemProps} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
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
        <TabSectionItems sections={sections} onPick={close} itemProps={itemProps} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
