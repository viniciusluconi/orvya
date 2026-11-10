import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEventHandler,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  Popover as PopoverRoot,
  PopoverAnchor,
  PopoverArrow,
  PopoverContent,
} from '@orvya/ui/shadcn/popover';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@orvya/ui/shadcn/dropdown-menu';
import { Button } from '@orvya/ui/shadcn/button';
import { cn } from '@orvya/ui/lib/utils';
import { useOverlayFocus } from './overlays';

export interface PopoverProps {
  anchor: RefObject<HTMLElement | null>;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  align?: 'start' | 'end';
  sideOffset?: number;
  variant?: 'default' | 'filter' | 'search';
  className?: string;
  matchWidth?: boolean;
  portalContainer?: HTMLElement | null;
  initialFocus?: RefObject<HTMLElement | null>;
  role?: string;
  id?: string;
  trapFocus?: boolean;
  label?: string;
}

/** Popovers abrem acima de modais: são sempre disparados a partir da camada superior. */
const LAYER = 'z-50';

const TABBABLE =
  'a[href],button:not(:disabled),input:not(:disabled):not([type="hidden"]),select:not(:disabled),textarea:not(:disabled),[tabindex],[contenteditable="true"]';
const tabbables = (root: Element) =>
  Array.from(root.querySelectorAll<HTMLElement>(TABBABLE)).filter(
    (el) => el.tabIndex >= 0 && !el.closest('[hidden], [inert], [aria-hidden="true"]'),
  );

/** Camadas flutuantes (popovers e menus do Radix) abertas depois de `element`, como um Autocomplete dentro deste popover. */
function isLaterLayer(element: HTMLElement, target: Node) {
  const other = (target instanceof Element ? target : target.parentElement)?.closest(
    '[data-popover], [data-radix-popper-content-wrapper]',
  );
  return (
    !!other &&
    !other.contains(element) &&
    !!(element.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING)
  );
}

/** Devolve o foco ao controle da âncora (campo ou botão) depois de fechar por Escape. */
function focusAnchor(anchor: HTMLElement | null) {
  if (!anchor) return;
  const control = anchor.matches('button, input') ? anchor : anchor.querySelector<HTMLElement>('input, button');
  control?.focus({ preventScroll: true });
}

/** Painel flutuante ancorado (Radix Popover via `anchor`), fecha com clique externo e Esc. */
export function Popover({
  anchor,
  open,
  onClose,
  children,
  align = 'start',
  sideOffset,
  variant = 'default',
  className,
  matchWidth,
  portalContainer,
  initialFocus,
  role,
  id,
  trapFocus,
  label,
}: PopoverProps) {
  const content = useRef<HTMLDivElement | null>(null);
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const setContent = useCallback((element: HTMLDivElement | null) => {
    content.current = element;
    setNode(element);
  }, []);
  // O portal do Radix monta o conteúdo depois do primeiro commit: o ciclo de foco espera o nó existir.
  useOverlayFocus({ open: open && !!trapFocus && !!node, content, onClose, lockScroll: false });

  useEffect(() => {
    if (!open) return;
    // Fecha no mousedown externo (contrato anterior): a âncora e camadas abertas depois desta não contam.
    const onDoc = (e: MouseEvent) => {
      const target = e.target as Node;
      const element = content.current;
      if (!element || element.contains(target) || anchor.current?.contains(target)) return;
      if (isLaterLayer(element, target)) return;
      closeRef.current();
    };
    // Sem `trapFocus` o foco fica fora do painel (ex.: no campo da âncora dentro de um modal). O FocusScope do
    // popover pausa o da camada de baixo enquanto está aberto, então o Tab nas bordas dessa camada continua
    // circulando por aqui, como no ciclo de foco compartilhado.
    const onTab = (e: KeyboardEvent) => {
      if (trapFocus || e.key !== 'Tab' || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
      const active = document.activeElement as HTMLElement | null;
      const layer = active?.closest<HTMLElement>('[data-overlay-layer]');
      if (!active || !layer || content.current?.contains(active)) return;
      const nodes = tabbables(layer);
      if (!nodes.length) return;
      const edge = e.shiftKey ? nodes[0] : nodes[nodes.length - 1];
      if (active !== edge) return;
      e.preventDefault();
      (e.shiftKey ? nodes[nodes.length - 1] : nodes[0]).focus();
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onTab);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onTab);
    };
  }, [open, anchor, trapFocus]);

  return (
    <PopoverRoot open={open} onOpenChange={(next) => !next && closeRef.current()}>
      <PopoverAnchor virtualRef={anchor} />
      <PopoverContent
        portalContainer={portalContainer}
        ref={setContent}
        id={id}
        role={role}
        aria-label={label}
        tabIndex={trapFocus ? -1 : undefined}
        data-popover=""
        data-search-results={variant === 'search' ? '' : undefined}
        data-overlay-layer={open ? '' : undefined}
        side="bottom"
        align={align}
        sideOffset={sideOffset ?? (variant === 'default' ? 4 : 0)}
        collisionPadding={8}
        className={cn(
          LAYER,
          'w-auto min-w-[var(--size-popover-min-w)] max-w-[calc(100vw-var(--space-5))] overflow-auto p-0',
          'max-h-[min(var(--size-popover-max-h),70vh,var(--radix-popover-content-available-height))]',
          matchWidth && 'w-(--radix-popover-trigger-width) min-w-(--radix-popover-trigger-width)',
          className,
          variant === 'search' && 'rounded-none [&>[data-slot=command]]:rounded-none',
          variant === 'filter' && 'overflow-visible rounded-none ring-0 shadow-none [filter:drop-shadow(0_0_1px_rgb(0_0_0/25%))_drop-shadow(0_2px_5px_rgb(0_0_0/14%))]',
        )}
        // Combobox e listas mantêm o foco no campo; diálogos (`trapFocus`) usam o ciclo de foco compartilhado.
        onOpenAutoFocus={(event) => { event.preventDefault(); initialFocus?.current?.focus({ preventScroll: true }); }}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onFocusOutside={(event) => event.preventDefault()}
        onEscapeKeyDown={() => focusAnchor(anchor.current)}
        // O fechamento por clique externo é o mousedown acima (inclui popovers aninhados fora da árvore React).
        onPointerDownOutside={(event) => event.preventDefault()}
      >
        {variant === 'filter' ? (
          <>
            <div className="max-h-[inherit] overflow-auto rounded-[inherit]">{children}</div>
            <PopoverArrow width={20} height={10} className="fill-popover" />
          </>
        ) : children}
      </PopoverContent>
    </PopoverRoot>
  );
}

export interface MenuItem {
  label?: ReactNode;
  icon?: ReactNode;
  onClick?: () => void;
  href?: string;
  disabled?: boolean;
  danger?: boolean;
  separator?: boolean;
  group?: string;
  hidden?: boolean;
}

const ENABLED_ITEM = '[role="menuitem"]:not([data-disabled])';

/** Menu suspenso (doc 02 §4.7) sobre o DropdownMenu do shadcn. `trigger` recebe props para abrir/fechar. */
export function Dropdown({
  trigger,
  items,
  align = 'start',
}: {
  trigger: (p: {
    ref: RefObject<HTMLButtonElement | null>;
    onClick: () => void;
    onKeyDown: KeyboardEventHandler<HTMLButtonElement>;
    'aria-expanded': boolean;
    'aria-haspopup': 'menu';
  }) => ReactNode;
  items: MenuItem[];
  align?: 'start' | 'end';
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const last = useRef(false);
  const [menu, setMenu] = useState<HTMLDivElement | null>(null);
  const close = () => setOpen(false);
  // Ao abrir, foca o primeiro item habilitado (ou o último, quando aberto com ArrowUp), como no legado.
  useEffect(() => {
    if (!open || !menu) return;
    const enabled = menu.querySelectorAll<HTMLElement>(ENABLED_ITEM);
    enabled[last.current ? enabled.length - 1 : 0]?.focus();
  }, [open, menu]);
  const onKeyDown: KeyboardEventHandler<HTMLButtonElement> = (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    last.current = e.key === 'ArrowUp';
    setOpen(true);
  };
  return (
    <DropdownMenu open={open} onOpenChange={setOpen} modal={false}>
      {/* O clique é tratado por `onClick` (mesmo contrato do legado); o pointerdown do Radix fica desligado. */}
      <DropdownMenuTrigger asChild onPointerDown={(e) => e.preventDefault()}>
        {trigger({
          ref,
          onClick: () => {
            last.current = false;
            setOpen((v) => !v);
          },
          onKeyDown,
          'aria-expanded': open,
          'aria-haspopup': 'menu',
        })}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        ref={setMenu}
        align={align}
        collisionPadding={8}
        className={cn(LAYER, 'min-w-[var(--size-popover-min-w)] max-w-[calc(100vw-var(--space-5))]')}
        onCloseAutoFocus={(e) => {
          // A ação do item já levou o foco a outro lugar (ex.: um modal): não o devolve ao gatilho.
          const active = document.activeElement;
          if (active && active !== document.body && !ref.current?.contains(active)) e.preventDefault();
        }}
        onEscapeKeyDown={() => ref.current?.focus({ preventScroll: true })}
        onInteractOutside={(e) => {
          if (ref.current?.contains(e.target as Node)) e.preventDefault();
        }}
        // Navegação síncrona e circular entre itens habilitados (o roving focus do Radix foca num setTimeout).
        onKeyDownCapture={(e) => {
          if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
          e.preventDefault();
          const enabled = Array.from(e.currentTarget.querySelectorAll<HTMLElement>(ENABLED_ITEM));
          if (!enabled.length) return;
          const current = enabled.indexOf(document.activeElement as HTMLElement);
          const index =
            e.key === 'Home'
              ? 0
              : e.key === 'End'
                ? enabled.length - 1
                : (current + (e.key === 'ArrowDown' ? 1 : -1) + enabled.length) % enabled.length;
          enabled[index].focus();
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Tab') return;
          close();
          ref.current?.focus({ preventScroll: true });
        }}
      >
        {items
          .filter((i) => !i.hidden)
          .map((i, idx) =>
            i.separator ? (
              <DropdownMenuSeparator key={idx} />
            ) : i.group ? (
              <DropdownMenuLabel key={idx} className="">
                {i.group}
              </DropdownMenuLabel>
            ) : i.href ? (
              <DropdownMenuItem
                key={idx}
                asChild
                disabled={i.disabled}
                variant={i.danger ? 'destructive' : 'default'}
              >
                <a href={i.disabled ? undefined : i.href} className="text-popover-foreground no-underline">
                  {i.icon}
                  {i.label}
                </a>
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem
                key={idx}
                disabled={i.disabled}
                variant={i.danger ? 'destructive' : 'default'}
                onSelect={() => i.onClick?.()}
              >
                {i.icon}
                {i.label}
              </DropdownMenuItem>
            ),
          )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Conteúdo de popover de filtro com seções e rodapé Cancelar/Aplicar (doc 02 §4.8). */
export function FilterPanel({
  children,
  onCancel,
  onApply,
}: {
  children: ReactNode;
  onCancel: () => void;
  onApply: () => void;
}) {
  return (
    <div className="flex min-w-[min(var(--size-filter-w),calc(100vw-var(--space-5)))] flex-col gap-3 p-4">
      {children}
      <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-2">
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          Cancelar
        </Button>
        <Button type="button" size="sm" onClick={onApply}>
          Aplicar
        </Button>
      </div>
    </div>
  );
}

export function FilterSection({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2 text-sm font-normal text-muted-foreground">
        <span>{title}</span>
        {action}
      </div>
      {children}
    </div>
  );
}
