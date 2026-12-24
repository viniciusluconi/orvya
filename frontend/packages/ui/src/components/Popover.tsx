import {
  forwardRef,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEventHandler,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { ChevronDownIcon, Funnel } from '@orvya/ui/icons';
import { Checkbox, RadioGroup } from './Form';
import { Chip } from './Chips';
import { Popover as PopoverRoot, PopoverAnchor, PopoverContent } from '@orvya/ui/shadcn/popover';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@orvya/ui/shadcn/dropdown-menu';
import { Button } from '@orvya/ui/shadcn/button';
import { cn } from '@orvya/ui/lib/utils';
import { useFieldControl } from './fieldContext';
import { isLaterLayer, useOverlayFocus } from './overlays';

export interface PopoverProps {
  anchor: RefObject<HTMLElement | null>;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  align?: 'start' | 'end';
  sideOffset?: number;
  variant?: 'default' | 'filter' | 'search' | 'calendar';
  className?: string;
  matchWidth?: boolean;
  portalContainer?: HTMLElement | null;
  initialFocus?: RefObject<HTMLElement | null>;
  invalid?: boolean;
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

/** Devolve o foco ao controle da âncora (campo ou botão) depois de fechar por Escape. */
function focusAnchor(anchor: HTMLElement | null) {
  if (!anchor) return;
  const control = anchor.matches('button, input')
    ? anchor
    : anchor.querySelector<HTMLElement>('input, button');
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
  invalid,
  role,
  id,
  trapFocus,
  label,
}: PopoverProps) {
  const field = useFieldControl({ invalid });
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
        fieldAnchor={variant === 'search' ? anchor : undefined}
        data-field-invalid={variant === 'search' ? field['aria-invalid'] : undefined}
        portalContainer={portalContainer}
        ref={setContent}
        id={id}
        role={role}
        aria-label={label}
        tabIndex={trapFocus ? -1 : undefined}
        data-popover=""
        data-overlay-layer={open ? '' : undefined}
        side="bottom"
        align={align}
        // Como os dropdowns do Astrea: sem seta, a 4 px do botão ou do campo (o padrão do PopoverContent).
        sideOffset={sideOffset}
        collisionPadding={8}
        className={cn(
          LAYER,
          'w-auto min-w-[var(--size-popover-min-w)] max-w-[calc(100vw-var(--space-5))] overflow-auto overscroll-contain p-0',
          // Calendários (com atalhos e horários) cabem inteiros, sem rolagem: só o espaço livre da tela limita a altura, e o
          // painel abre para cima quando não cabe embaixo.
          variant === 'calendar'
            ? 'max-h-(--radix-popover-content-available-height)'
            : 'max-h-[min(var(--size-popover-max-h),70dvh,var(--radix-popover-content-available-height))]',
          matchWidth && 'w-(--radix-popover-trigger-width) min-w-(--radix-popover-trigger-width)',
          className,
          variant === 'search' && '[&>[data-slot=command]]:rounded-[inherit]',
        )}
        // Combobox e listas mantêm o foco no campo; diálogos (`trapFocus`) usam o ciclo de foco compartilhado.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          initialFocus?.current?.focus({ preventScroll: true });
        }}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onFocusOutside={(event) => event.preventDefault()}
        onEscapeKeyDown={() => focusAnchor(anchor.current)}
        // O fechamento por clique externo é o mousedown acima (inclui popovers aninhados fora da árvore React).
        onPointerDownOutside={(event) => event.preventDefault()}
      >
        {children}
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

/** Itens de um menu, iguais no `Dropdown` e no menu do botão direito. */
const menuItems = (items: MenuItem[]) =>
  items
    .filter((i) => !i.hidden)
    // Grupos sem título: o início de cada grupo vira uma divisória simples, só entre grupos (nunca no topo, no fim
    // nem duas seguidas). O nome do grupo fica no rótulo acessível da divisória.
    .filter(
      (i, idx, list) =>
        !(i.separator || i.group) ||
        (idx > 0 && idx < list.length - 1 && !list[idx - 1].separator && !list[idx - 1].group),
    )
    .map((i, idx) =>
      i.separator || i.group ? (
        <DropdownMenuSeparator key={idx} aria-label={i.group} />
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
    );

/** Onde o botão direito continua sendo o do navegador (colar, corrigir texto). */
const TEXT_FIELD = 'input:not([type="checkbox"]), textarea, select, [contenteditable="true"]';

/**
 * Menu do botão direito sobre uma linha (23/12/2026, pedido do dono): as ações do registro clicado, no ponto do clique. Só
 * entram as cabíveis (as ocultas e as desabilitadas ficam de fora); sem nenhuma, vale o menu do navegador, que também abre
 * com Shift + botão direito. `menu` vai uma vez na tela; `openKey` é a linha com o menu aberto.
 */
export function useContextMenu() {
  const [state, setState] = useState<{
    x: number;
    y: number;
    items: MenuItem[];
    key: string;
    n: number;
  } | null>(null);
  const open = (event: ReactMouseEvent<HTMLElement>, key: string, items: () => MenuItem[]) => {
    const target = event.target as Element;
    // Menus e diálogos abertos pela linha ficam em portal, mas os eventos deles também chegam aqui.
    if (event.shiftKey || !event.currentTarget.contains(target) || target.closest(TEXT_FIELD)) return;
    const usable = items().filter((item) => !item.hidden && !item.disabled);
    if (!usable.some((item) => item.label)) return;
    event.preventDefault();
    const { clientX: x, clientY: y } = event;
    setState((current) => ({ x, y, items: usable, key, n: (current?.n ?? 0) + 1 }));
  };
  return {
    open,
    openKey: state?.key,
    menu: state && (
      <PointMenu key={state.n} x={state.x} y={state.y} items={state.items} onClose={() => setState(null)} />
    ),
  };
}

function PointMenu({
  x,
  y,
  items,
  onClose,
}: {
  x: number;
  y: number;
  items: MenuItem[];
  onClose: () => void;
}) {
  const [menu, setMenu] = useState<HTMLDivElement | null>(null);
  const close = useRef(onClose);
  close.current = onClose;
  // O ponto do clique não acompanha a página: rolar fora do menu o fecha.
  useEffect(() => {
    const onScroll = (event: Event) => {
      if (!(event.target instanceof Node) || !menu?.contains(event.target)) close.current();
    };
    window.addEventListener('scroll', onScroll, true);
    return () => window.removeEventListener('scroll', onScroll, true);
  }, [menu]);
  return (
    <DropdownMenu open onOpenChange={(open) => !open && onClose()} modal={false}>
      {createPortal(
        <DropdownMenuTrigger asChild>
          <span
            aria-hidden
            tabIndex={-1}
            className="pointer-events-none fixed size-0"
            style={{ left: x, top: y }}
          />
        </DropdownMenuTrigger>,
        document.body,
      )}
      <DropdownMenuContent
        ref={setMenu}
        align="start"
        sideOffset={2}
        alignOffset={2}
        collisionPadding={8}
        aria-label="Ações do item"
        className={cn(LAYER, 'max-w-[calc(100vw-var(--space-5))]')}
        // O gatilho é só um ponto na tela: o foco não volta para ele.
        onCloseAutoFocus={(event) => event.preventDefault()}
        onContextMenu={(event) => event.preventDefault()}
      >
        {menuItems(items)}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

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
        className={cn(LAYER, 'max-w-[calc(100vw-var(--space-5))]')}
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
        {menuItems(items)}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Conteúdo de popover de filtro com seções e rodapé Cancelar/Aplicar (doc 02 §4.8). */
export function FilterPanel({
  children,
  onCancel,
  onApply,
  className,
}: {
  children: ReactNode;
  onCancel: () => void;
  onApply: () => void;
  /** Largura do painel, quando os campos ficam lado a lado (como `w-[640px]`); nunca passa da janela. */
  className?: string;
}) {
  return (
    // Como um Popover do shadcn com formulário: 16 px de respiro, seções com título em destaque e o rodapé separado.
    <div
      data-filter-panel=""
      className={cn(
        'flex max-w-[calc(100vw-var(--space-5))] min-w-[min(var(--size-filter-w),calc(100vw-var(--space-5)))] flex-col gap-4 p-4',
        className,
      )}
    >
      {children}
      {/* O rodapé acompanha a rolagem: Cancelar e Aplicar ficam sempre à vista. */}
      <div className="sticky bottom-0 z-10 -mx-4 -mb-4 flex flex-wrap justify-end gap-2 border-t border-border bg-popover px-4 py-3">
        <Button type="button" variant="cancel" size="sm" onClick={onCancel}>
          Cancelar
        </Button>
        <Button type="button" size="sm" onClick={onApply}>
          Aplicar
        </Button>
      </div>
    </div>
  );
}

/**
 * Botão único dos filtros de uma página. O "Filtrar" é só ícone (o funil, desde 29/11/2026; antes o texto e a seta), com
 * as cores do botão de filtro (cinza claro, ícone no cinza 600), o nome na dica e no rótulo acessível, e "Filtrar (n)"
 * com n filtros aplicados. Outro `label` (ex.: "Exibir" da agenda) segue com texto e seta. O mesmo gatilho do
 * `FilterButton`, para as telas que montam o próprio `FilterPanel`.
 */
export const FilterTrigger = forwardRef<
  HTMLButtonElement,
  Omit<ComponentProps<typeof Button>, 'children'> & { count?: number; label?: string }
>(function FilterTrigger({ count = 0, label = 'Filtrar', className, ...props }, ref) {
  // "Filtrar" em pílula com o funil e o texto, como o do HubSpot (17/12/2026; antes, só o funil). A quantidade de filtros
  // fica só na dica e no nome acessível: as etiquetas abaixo da barra já mostram os aplicados (24/12/2026, pedido do dono).
  if (label === 'Filtrar') {
    const name = count > 0 ? `${label} (${count})` : label;
    return (
      <Button
        ref={ref}
        type="button"
        variant="filter"
        size="sm"
        aria-haspopup="dialog"
        aria-label={name}
        title={name}
        data-filter-trigger=""
        className={className}
        {...props}
      >
        <Funnel aria-hidden />
        {label}
      </Button>
    );
  }
  return (
    <Button ref={ref} type="button" variant="filter" aria-haspopup="dialog" className={className} {...props}>
      {label}
      {count > 0 ? <span className="sr-only"> ({count})</span> : null}
      <ChevronDownIcon aria-hidden />
    </Button>
  );
});

/** Um grupo de opções do `FilterButton`: escolha única (rádios) ou várias (caixas, valor separado por vírgulas). */
export interface FilterGroup {
  key: string;
  title: string;
  options: { value: string; label: string; count?: number }[];
  multiple?: boolean;
  /** Opção que limpa o grupo (escolha única), no topo: ex. "Todas as situações". Padrão: "Todos". */
  allLabel?: string;
}

const describeOption = (option: FilterGroup['options'][number]) =>
  `${option.label}${option.count !== undefined ? ` (${option.count.toLocaleString('pt-BR')})` : ''}`;

/** Filtros aplicados de `groups` (para o contador do botão e as etiquetas removíveis). */
export function activeFilters(groups: FilterGroup[], value: Record<string, string | undefined>) {
  return groups.flatMap((group) => {
    const raw = value[group.key] ?? '';
    if (!raw) return [];
    if (group.multiple) {
      const chosen = raw.split(',').filter(Boolean);
      const labels = chosen.map(
        (item) => group.options.find((option) => option.value === item)?.label ?? item,
      );
      return chosen.length ? [{ key: group.key, label: `${group.title}: ${labels.join(', ')}` }] : [];
    }
    const option = group.options.find((item) => item.value === raw);
    return [{ key: group.key, label: `${group.title}: ${option?.label ?? raw}` }];
  });
}

/**
 * Etiquetas removíveis dos filtros aplicados, abaixo da barra de busca (logo abaixo de uma `Toolbar`, use
 * `className="-mt-2 mb-4"`). `children` acrescenta etiquetas de filtros que não são grupos do painel (pessoa,
 * escritório, período), no mesmo formato (`Chip filter`); sem `groups`, só as de `children` aparecem.
 */
export function FilterChips({
  groups = [],
  value = {},
  onRemove,
  className,
  children,
}: {
  groups?: FilterGroup[];
  value?: Record<string, string | undefined>;
  onRemove?: (key: string) => void;
  className?: string;
  children?: ReactNode;
}) {
  const active = activeFilters(groups, value);
  const extra = Array.isArray(children) ? children.some(Boolean) : !!children;
  if (!active.length && !extra) return null;
  return (
    <div data-slot="filter-chips" className={cn('flex flex-wrap gap-2', className)}>
      {children}
      {active.map((filter) => (
        <Chip key={filter.key} filter onRemove={onRemove ? () => onRemove(filter.key) : undefined}>
          {filter.label}
        </Chip>
      ))}
    </div>
  );
}

export interface FilterButtonProps {
  /** Texto do botão (padrão "Filtrar"). */
  label?: string;
  /** Nome do painel para leitores de tela (padrão: o texto do botão). */
  title?: string;
  className?: string;
  panelClassName?: string;
  /** Grupos do painel padrão (escolha única ou várias), aplicados juntos em "Aplicar". */
  groups?: FilterGroup[];
  value?: Record<string, string | undefined>;
  /** Recebe os grupos e os campos de uma vez, ao clicar em Aplicar. */
  onApply?: (next: Record<string, string>) => void;
  /**
   * Campos próprios do painel padrão (pessoa, escritório, período), abaixo dos grupos e no mesmo rascunho: `set` muda o
   * rascunho e tudo vale junto em "Aplicar". As chaves desses campos vão em `fieldKeys`.
   */
  fields?: (draft: Record<string, string>, set: (patch: Record<string, string>) => void) => ReactNode;
  /** Chaves usadas por `fields`: entram no rascunho e, preenchidas, contam no "Filtrar (n)". */
  fieldKeys?: readonly string[];
  /** Painel próprio, no lugar do padrão: normalmente um `FilterPanel`; `close` fecha o popover. */
  children?: (close: () => void) => ReactNode;
  /** Filtros aplicados, para o "Filtrar (n)"; sem `count`, a contagem vem dos grupos e dos `fieldKeys` preenchidos. */
  count?: number;
}

/**
 * Filtros de uma página reunidos num só botão: abre o painel (`FilterPanel`) com os grupos e os campos próprios e aplica
 * tudo junto em "Aplicar"; "Cancelar" descarta o rascunho. O foco fica preso no painel e volta ao botão ao fechar.
 */
export function FilterButton({
  label = 'Filtrar',
  title,
  className,
  panelClassName,
  groups,
  value = {},
  onApply,
  fields,
  fieldKeys = [],
  children,
  count,
}: FilterButtonProps) {
  const anchor = useRef<HTMLButtonElement>(null);
  const id = useId();
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const standard = !!groups || !!fields;
  const applied =
    count ??
    (standard
      ? activeFilters(groups ?? [], value).length + fieldKeys.filter((key) => !!value[key]).length
      : 0);
  return (
    <>
      <FilterTrigger
        ref={anchor}
        label={label}
        count={applied}
        className={className}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((current) => !current)}
      />
      <Popover
        variant="filter"
        anchor={anchor}
        id={id}
        open={open}
        onClose={close}
        trapFocus
        role="dialog"
        label={title ?? label}
        className={panelClassName}
      >
        {standard ? (
          <FilterGroupsPanel
            groups={groups ?? []}
            value={value}
            fields={fields}
            fieldKeys={fieldKeys}
            onCancel={close}
            onApply={(next) => {
              onApply?.(next);
              close();
            }}
          />
        ) : (
          children?.(close)
        )}
      </Popover>
    </>
  );
}

function FilterGroupsPanel({
  groups,
  value,
  fields,
  fieldKeys,
  onCancel,
  onApply,
}: {
  groups: FilterGroup[];
  value: Record<string, string | undefined>;
  fields?: FilterButtonProps['fields'];
  fieldKeys: readonly string[];
  onCancel: () => void;
  onApply: (next: Record<string, string>) => void;
}) {
  const [draft, setDraft] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      [...groups.map((group) => group.key), ...fieldKeys].map((key) => [key, value[key] ?? '']),
    ),
  );
  const set = (patch: Record<string, string>) => setDraft((current) => ({ ...current, ...patch }));
  const sections = groups.map((group) => (
    <FilterGroupSection
      key={group.key}
      group={group}
      value={draft[group.key] ?? ''}
      onChange={(next) => set({ [group.key]: next })}
    />
  ));
  // Com três grupos ou mais, duas colunas (23/12/2026, pedido do dono): numa só, o painel passava da altura da tela. No
  // celular, continuam empilhados.
  const columns = groups.length > 2;
  return (
    <FilterPanel
      onCancel={onCancel}
      onApply={() => onApply(draft)}
      className={columns ? 'sm:w-[520px]' : undefined}
    >
      {columns ? <div className="grid gap-x-8 gap-y-6 sm:grid-cols-2">{sections}</div> : sections}
      {fields?.(draft, set)}
    </FilterPanel>
  );
}

/**
 * Caixas de um grupo de filtro, as mesmas no painel de filtros (`FilterGroupSection`) e no filtro de seleção múltipla
 * (`MultiSelectFilter`): o título com "Limpar" quando há algo marcado e a lista inteira, sem rolagem própria (no painel
 * de filtros, quem rola é o painel). `listClassName` só para quem precisa limitar a lista, como o `MultiSelectFilter`, em
 * que a lista é o próprio filtro. `empty` é o texto quando não há opções a mostrar.
 */
export function FilterCheckboxGroup({
  title,
  options,
  selected,
  onChange,
  empty,
  listClassName,
}: {
  title: string;
  options: { value: string; label: string; disabled?: boolean }[];
  selected: string[];
  onChange: (next: string[]) => void;
  empty?: ReactNode;
  listClassName?: string;
}) {
  return (
    <FilterSection
      title={title}
      action={
        selected.length ? (
          <Button type="button" variant="link" size="sm" onClick={() => onChange([])}>
            Limpar
          </Button>
        ) : undefined
      }
    >
      <div role="group" aria-label={title} className={cn('flex flex-col gap-2', listClassName)}>
        {options.map((option) => (
          <Checkbox
            key={option.value}
            label={option.label}
            disabled={option.disabled}
            checked={selected.includes(option.value)}
            onCheckedChange={(checked) =>
              onChange(
                checked === true
                  ? [...selected, option.value]
                  : selected.filter((item) => item !== option.value),
              )
            }
          />
        ))}
        {!options.length && empty && <span className="text-sm text-muted-foreground">{empty}</span>}
      </div>
    </FilterSection>
  );
}

/** Um grupo do painel de filtros: rádios (escolha única, com a opção que limpa o grupo) ou caixas (várias, separadas por vírgula). */
export function FilterGroupSection({
  group,
  value,
  onChange,
}: {
  group: FilterGroup;
  value: string;
  onChange: (next: string) => void;
}) {
  if (group.multiple) {
    return (
      <FilterCheckboxGroup
        title={group.title}
        options={group.options.map((option) => ({ value: option.value, label: describeOption(option) }))}
        selected={value.split(',').filter(Boolean)}
        onChange={(next) => onChange(next.join(','))}
      />
    );
  }
  const options = group.options.some((option) => option.value === '')
    ? group.options
    : [{ value: '', label: group.allLabel ?? 'Todos' }, ...group.options];
  return (
    <FilterSection title={group.title}>
      <RadioGroup
        ariaLabel={group.title}
        vertical
        value={value}
        options={options.map((option) => ({ value: option.value, label: describeOption(option) }))}
        onChange={onChange}
      />
    </FilterSection>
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
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center justify-between gap-2 text-sm font-medium text-foreground">
        <span>{title}</span>
        {action}
      </div>
      {children}
    </div>
  );
}
