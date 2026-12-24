import {
  NavigationMenu,
  NavigationMenuItem,
  NavigationMenuLink,
  NavigationMenuList,
} from '@orvya/ui/shadcn/navigation-menu';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@orvya/ui/shadcn/collapsible';
import { ChevronDownIcon } from '@orvya/ui/icons';
import {
  Children,
  Fragment,
  isValidElement,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type HTMLAttributes,
  type ReactNode,
  type RefObject,
} from 'react';
import { Counter, StatusDot, type StatusTone } from './Chips';
import { IconButton } from './Button';
import { RouteLink } from './RouteLink';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  InfoIcon,
  RefreshCwIcon,
  TriangleAlertIcon,
} from '@orvya/ui/icons';
import { cn } from '@orvya/ui/lib/utils';
import { Alert, AlertDescription, AlertTitle } from '@orvya/ui/shadcn/alert';
import { Button } from '@orvya/ui/shadcn/button';
import {
  Card as CardRoot,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@orvya/ui/shadcn/card';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@orvya/ui/shadcn/empty';
import { Select } from './Form';
import { Pagination as PaginationRoot, PaginationContent, PaginationItem } from '@orvya/ui/shadcn/pagination';
import { Progress } from '@orvya/ui/shadcn/progress';
import { Skeleton as SkeletonBlock } from '@orvya/ui/shadcn/skeleton';
import { Spinner as SpinnerIcon } from '@orvya/ui/shadcn/spinner';
import { Tabs as TabsRoot, TabsList, TabsTrigger } from '@orvya/ui/shadcn/tabs';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '@orvya/ui/shadcn/dropdown-menu';
import { Illustration, type IllustrationName } from './Illustration';
import { TabSectionItems, TabSectionMenu, TabSectionTab, useHoverMenu, type TabSection } from './TabSectionMenu';

export interface TabItem<K extends string = string> {
  key: K;
  label: ReactNode;
  /** Ícone antes do rótulo (16 px). */
  icon?: ReactNode;
  /** Quantidade de itens, ao lado do rótulo; nas abas, o zero não aparece. */
  count?: number;
  /** Bolinha de situação ao lado do rótulo; `label` é o texto para leitores de tela. */
  status?: { tone: StatusTone; label: string } | null;
  badge?: ReactNode;
  /** Com `to`, a aba é um link de rota própria (as abas da barra viram uma navegação). */
  to?: string;
  hidden?: boolean;
  /** Linha divisória antes do item, no menu secundário (ex.: análises abaixo dos relatórios). */
  divider?: boolean;
  /** Seções da aba: a aba ganha a seta ▾ e o menu delas, que abre com o ponteiro sobre a aba (TabSectionMenu). */
  sectionMenu?: TabSection[];
}

/**
 * Conteúdo padrão de uma aba (`Tabs`) e de um item do menu secundário (`SecondarySidebar`): ícone, rótulo, contador
 * (nas abas desde 08/12/2026, quando há itens) e situação. O contador é visual: o nome do item continua o rótulo
 * (e a situação, que tem nome próprio), igual no aplicativo e no Super Admin.
 */
export function TabContent<K extends string>({
  item,
  sidebar = false,
}: {
  item: TabItem<K>;
  sidebar?: boolean;
}) {
  return (
    <>
      {item.icon && (
        <span
          aria-hidden
          // 16 px no menu secundário, o mesmo tamanho dos ícones do menu lateral (12/12/2026); 14 px nas abas, com o
          // traço mais fino do chatwoot.css (17/12/2026; antes, 16 px).
          className={cn(
            'flex shrink-0',
            sidebar ? '[&_:is(svg,[data-symbol])]:size-4!' : '[&_:is(svg,[data-symbol])]:size-3.5!',
          )}
        >
          {item.icon}
        </span>
      )}
      {sidebar ? (
        <span className="min-w-0 flex-1 truncate">{item.label}</span>
      ) : (
        <span className="orvya-tab-label">{item.label}</span>
      )}
      {/* No menu secundário, o mesmo contador do menu principal (ShellNavCount): o Counter neutro, até "99+" e sem o
          zero (11/12/2026; antes, o Badge com o número inteiro, inclusive o zero). */}
      {sidebar && !!item.count && (
        <span data-slot="tab-count" aria-hidden className="ml-auto flex shrink-0">
          <Counter value={item.count} tone="neutral" />
        </span>
      )}
      {!sidebar && !!item.count && (
        <span data-slot="tab-count" aria-hidden className="orvya-tab-count tabular-nums">
          {item.count.toLocaleString('pt-BR')}
        </span>
      )}
      {item.status && <StatusDot tone={item.status.tone} label={item.status.label} />}
      {item.badge}
    </>
  );
}

/**
 * Mantém o item atual à vista numa barra que rola na horizontal (abas e menu secundário no celular): ao montar e a cada
 * troca, só a barra rola o necessário para mostrar o item inteiro, sem mexer na rolagem da página. Sem estouro (a barra
 * cabe inteira, ou o menu secundário em coluna), nada acontece.
 */
export function useActiveItemInView(root: RefObject<HTMLElement | null>, value: unknown) {
  useLayoutEffect(() => {
    const element = root.current;
    const bar = element?.matches('.orvya-tab-bar')
      ? element
      : (element?.querySelector<HTMLElement>('.orvya-tab-bar') ?? element);
    if (!bar || bar.scrollWidth <= bar.clientWidth) return;
    const active = bar.querySelector<HTMLElement>(
      '[aria-selected="true"], [aria-current="page"], [aria-current="true"]',
    );
    if (!active) return;
    const frame = bar.getBoundingClientRect();
    const item = active.getBoundingClientRect();
    // 16 px de respiro mostram que há mais itens antes ou depois.
    if (item.left < frame.left) bar.scrollLeft -= frame.left - item.left + 16;
    else if (item.right > frame.right) bar.scrollLeft += item.right - frame.right + 16;
  }, [root, value]);
}

/** Link de rota de uma aba ou item do menu secundário; `content` é o conteúdo padrão (`TabContent`) do item. */
export type TabLinkRenderer<K extends string> = (
  item: TabItem<K>,
  props: { className: string; 'aria-current'?: 'page' },
  content: ReactNode,
) => ReactNode;

/**
 * Abas que cabem na barra e as que vão para o menu "Mais" (desde 04/12/2026: a barra fica numa linha só, sem esconder
 * abas numa rolagem). Um medidor invisível (`ruler`) tem todas as abas e o "Mais", com as mesmas classes, e dá a largura
 * de cada uma; `frame` é o elemento cuja largura útil é o espaço da barra. A aba atual sempre fica na barra (entra
 * primeiro, seguida das outras na ordem). Sem medida (jsdom, ou antes do layout), todas aparecem.
 */
function useTabOverflow<K extends string>(keys: K[], active: K) {
  const frame = useRef<HTMLElement | null>(null);
  const ruler = useRef<HTMLDivElement | null>(null);
  const [shown, setShown] = useState<K[] | null>(null);
  const signature = keys.join('\u0000');
  useLayoutEffect(() => {
    const host = frame.current;
    const meter = ruler.current;
    if (!host || !meter) return;
    const calc = () => {
      const style = getComputedStyle(host);
      const room =
        host.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0);
      const cells = Array.from(meter.children) as HTMLElement[];
      const widths = keys.map((_, i) => cells[i]?.getBoundingClientRect().width ?? 0);
      const more = cells[keys.length]?.getBoundingClientRect().width ?? 0;
      const total = widths.reduce((sum, w) => sum + w, 0);
      let next: K[] | null = null;
      if (room > 0 && total > room + 0.5) {
        const activeIndex = keys.indexOf(active);
        const order = keys.map((_, i) => i).filter((i) => i !== activeIndex);
        if (activeIndex >= 0) order.unshift(activeIndex);
        const picked = new Set<number>();
        let used = more;
        for (const i of order) {
          if (picked.size > 0 && used + widths[i] > room + 0.5) break;
          used += widths[i];
          picked.add(i);
        }
        next = keys.filter((_, i) => picked.has(i));
      }
      setShown((prev) =>
        prev === next || (prev && next && prev.length === next.length && prev.every((k, i) => k === next![i]))
          ? prev
          : next,
      );
    };
    calc();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(calc);
    observer.observe(host);
    observer.observe(meter);
    return () => observer.disconnect();
    // `signature` resume as chaves visíveis.
  }, [signature, active]);
  return { frame, ruler, shown };
}

/** Medidor invisível das abas (largura de cada uma e do "Mais"), fora da leitura e do foco. */
const tabHasSections = (item: TabItem<string>) => !!item.sectionMenu?.some((section) => !section.hidden);
const tabLabel = (item: TabItem<string>) => (typeof item.label === 'string' ? item.label : item.key);

function TabRuler<K extends string>({
  items,
  rulerRef,
}: {
  items: TabItem<K>[];
  rulerRef: RefObject<HTMLDivElement | null>;
}) {
  return (
    <div aria-hidden className="orvya-tab-ruler">
      <div ref={rulerRef} className="orvya-tab-bar">
        {items.map((item) => (
          <span key={item.key} className="orvya-tab inline-flex items-center gap-1.5">
            <TabContent item={item} />
            {tabHasSections(item) && <span className="section-menu-trigger" />}
          </span>
        ))}
        <span className="orvya-tab inline-flex items-center gap-1.5">
          Mais
          <ChevronDownIcon className="size-4" />
        </span>
      </div>
    </div>
  );
}

/**
 * "Mais": as abas que não couberam, num menu no fim da barra (links de rota com `renderLink`). Abre com o ponteiro, como as
 * abas com seções; a aba que tem seções vira um submenu, sem link próprio (23/12/2026, pedido do dono).
 */
function TabMore<K extends string>({
  items,
  onPick,
  renderLink,
}: {
  items: TabItem<K>[];
  onPick?: (k: K) => void;
  renderLink?: TabLinkRenderer<K>;
}) {
  const menu = useHoverMenu();
  return (
    <DropdownMenu {...menu.root}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="orvya-tab inline-flex items-center gap-1.5"
          data-tab-more=""
          {...menu.trigger}
        >
          Mais
          <ChevronDownIcon className="size-4" aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={4} collisionPadding={8} {...menu.content}>
        {items.map((item) =>
          renderLink && tabHasSections(item) ? (
            <DropdownMenuSub key={item.key}>
              <DropdownMenuSubTrigger>
                <TabContent item={item} />
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent {...menu.sub}>
                <TabSectionItems sections={item.sectionMenu!} onPick={menu.close} />
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          ) : renderLink ? (
            <DropdownMenuItem key={item.key} asChild>
              {renderLink(item, { className: '' }, <TabContent item={item} />)}
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem key={item.key} onSelect={() => onPick?.(item.key)}>
              <TabContent item={item} />
            </DropdownMenuItem>
          ),
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Abas do shadcn com ativação manual: setas, Home e End movem o foco; clique, Enter ou Espaço abrem o painel.
 * Com `renderLink` (ou itens com `to`), as abas viram links de rota dentro de uma navegação com a mesma aparência; o
 * link recebe o conteúdo padrão da aba (`content`), com o contador e a situação. As abas que não cabem na linha vão
 * para o menu "Mais", no fim da barra.
 */
export function Tabs<K extends string>({
  items,
  value,
  onChange,
  ariaLabel,
  idPrefix,
  renderLink: customLink,
  className,
}: {
  items: TabItem<K>[];
  value: K;
  onChange?: (k: K) => void;
  idPrefix?: string;
  renderLink?: TabLinkRenderer<K>;
  ariaLabel?: string;
  className?: string;
}) {
  const visible = items.filter((item) => !item.hidden);
  const bar = useRef<HTMLElement | null>(null);
  useActiveItemInView(bar, value);
  const { frame, ruler, shown } = useTabOverflow(
    visible.map((item) => item.key),
    value,
  );
  // Sem espaço para todas as abas, as que sobram vão para o "Mais" e as da barra ficam inteiras (22/12/2026, pedido do
  // dono; de 17/12 a 22/12, a barra ficava compacta, só com os ícones).
  const inBar = shown ? visible.filter((item) => shown.includes(item.key)) : visible;
  const extra = shown ? visible.filter((item) => !shown.includes(item.key)) : [];
  const renderLink: TabLinkRenderer<K> | undefined =
    customLink ??
    (visible.some((item) => item.to)
      ? (item, props, content) => (
          <RouteLink to={item.to ?? '#'} {...props} className="inline-flex items-center gap-2 no-underline">
            {content}
          </RouteLink>
        )
      : undefined);
  if (renderLink) {
    return (
      // A barra é a própria navegação (largura do conteúdo): o espaço disponível é o do elemento em volta.
      <NavigationMenu
        ref={(node: HTMLElement | null) => {
          bar.current = node;
          frame.current = node?.parentElement ?? null;
        }}
        aria-label={ariaLabel}
        className={cn('orvya-tab-bar', className)}
      >
        <NavigationMenuList>
          {inBar.map((item) => (
            <NavigationMenuItem key={item.key} className="shrink-0">
              {tabHasSections(item) ? (
                <TabSectionTab
                  sections={item.sectionMenu!}
                  label={tabLabel(item)}
                  active={value === item.key}
                >
                  <TabContent item={item} />
                </TabSectionTab>
              ) : (
                <NavigationMenuLink asChild active={value === item.key} className="orvya-tab">
                  {renderLink(
                    item,
                    { className: '', 'aria-current': value === item.key ? 'page' : undefined },
                    <TabContent item={item} />,
                  )}
                </NavigationMenuLink>
              )}
            </NavigationMenuItem>
          ))}
          {extra.length > 0 && (
            <NavigationMenuItem className="shrink-0">
              <TabMore items={extra} renderLink={renderLink} />
            </NavigationMenuItem>
          )}
        </NavigationMenuList>
        <TabRuler items={visible} rulerRef={ruler} />
      </NavigationMenu>
    );
  }
  return (
    // O clique chama `onChange`; o Radix só cuida do foco itinerante e do estado selecionado. A barra envolve a lista e
    // o "Mais", que fica fora do tablist (lá só cabem abas).
    <TabsRoot
      ref={(node: HTMLDivElement | null) => {
        bar.current = node;
        frame.current = node;
      }}
      value={value}
      activationMode="manual"
      className={cn('relative max-w-full min-w-0 self-stretch', className)}
    >
      <div data-tab-frame="" className="orvya-tab-bar">
        <TabsList aria-label={ariaLabel}>
          {inBar.map((item) => (
            <TabsTrigger
              key={item.key}
              value={item.key}
              id={idPrefix ? `${idPrefix}-tab-${item.key}` : undefined}
              aria-controls={idPrefix ? `${idPrefix}-panel-${item.key}` : undefined}
              onClick={() => onChange?.(item.key)}
            >
              <TabContent item={item} />
              {tabHasSections(item) && <TabSectionMenu sections={item.sectionMenu!} label={tabLabel(item)} />}
            </TabsTrigger>
          ))}
        </TabsList>
        {extra.length > 0 && <TabMore items={extra} onPick={onChange} />}
      </div>
      <TabRuler items={visible} rulerRef={ruler} />
    </TabsRoot>
  );
}

export function TabPanel({
  idPrefix,
  value,
  children,
  className,
}: {
  idPrefix: string;
  value: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      role="tabpanel"
      id={`${idPrefix}-panel-${value}`}
      aria-labelledby={`${idPrefix}-tab-${value}`}
      className={className}
    >
      {children}
    </div>
  );
}

/** Filhos que aparecem de fato (sem vazios), abrindo fragmentos: um rodapé só com ações ocultas não ocupa espaço. */
function visibleNodes(node: ReactNode): ReactNode[] {
  return Children.toArray(node).flatMap((child) =>
    isValidElement<{ children?: ReactNode }>(child) && child.type === Fragment
      ? visibleNodes(child.props.children)
      : [child],
  );
}

/**
 * Card do shadcn. A raiz continua `<section>` (os testes E2E localizam cards assim), nomeada pelo título (região
 * acessível); cabeçalho, conteúdo e rodapé usam as primitivas. `flush` tira o respiro lateral do conteúdo para listas
 * e linhas de chave e valor que vão de borda a borda. `rows` é o cartão de dados (situação ou configuração de uma
 * integração, fonte ou serviço): as linhas de chave e valor com divisória, de borda a borda, e o conteúdo (`children`)
 * acima delas, para os avisos que pedem ação. O rodapé (`footer`, as ações) só aparece quando tem algo visível.
 */
export function Card({
  title,
  icon,
  action,
  meta,
  children,
  compact,
  flush,
  rows,
  className,
  wrapperClassName,
  id,
  footer,
}: {
  title?: ReactNode;
  icon?: ReactNode;
  action?: ReactNode;
  meta?: ReactNode;
  children?: ReactNode;
  compact?: boolean;
  flush?: boolean;
  /** Linhas de chave e valor do cartão de dados (`DescriptionList` em linha, com divisória). */
  rows?: [ReactNode, ReactNode][];
  /** Classes da superfície do cartão. */
  className?: string;
  /** Classes da `<section>` externa, para posicionar o cartão num grid (ex.: `xl:col-span-2`). */
  wrapperClassName?: string;
  id?: string;
  footer?: ReactNode;
}) {
  const titleId = useId();
  const notices = rows ? visibleNodes(children) : [];
  const actions = visibleNodes(footer);
  return (
    <section
      id={id}
      className={cn('min-w-0', wrapperClassName)}
      aria-labelledby={title ? titleId : undefined}
    >
      <CardRoot size={compact ? 'sm' : 'default'} className={className}>
        {(title || action || meta) && (
          <CardHeader className="flex flex-wrap items-center gap-x-3 gap-y-2">
            {title && (
              <CardTitle
                id={titleId}
                role="heading"
                aria-level={3}
                className="flex min-w-0 items-center gap-2 [&_:is(svg,[data-symbol])]:size-5 [&_:is(svg,[data-symbol])]:shrink-0"
              >
                {icon}
                {title}
              </CardTitle>
            )}
            {meta && <CardDescription className="order-last basis-full">{meta}</CardDescription>}
            {action && (
              <CardAction className="ml-auto flex max-w-full flex-wrap items-center gap-2">
                {action}
              </CardAction>
            )}
          </CardHeader>
        )}
        {rows ? (
          <CardContent className="px-0">
            {notices.length > 0 && (
              <div data-slot="card-notices" className="space-y-3 px-(--card-spacing) pb-4">
                {notices}
              </div>
            )}
            <DescriptionList inline divided items={rows} />
          </CardContent>
        ) : (
          children !== undefined &&
          children !== null && <CardContent className={cn(flush && 'px-0')}>{children}</CardContent>
        )}
        {actions.length > 0 && <CardFooter className="flex-wrap gap-2">{actions}</CardFooter>}
      </CardRoot>
    </section>
  );
}

export type KpiTone = 'default' | 'accent' | 'success' | 'warning' | 'danger';

/** Cor do valor dos indicadores, sempre pelos tokens do tema. */
export const KPI_TONE_TEXT: Record<KpiTone, string> = {
  default: 'text-foreground',
  // Destaque e aviso ficam na barra: o valor em cor só quando é positivo ou negativo.
  accent: 'text-foreground',
  success: 'text-success',
  warning: 'text-foreground',
  danger: 'text-destructive',
};

/** Tom da barra de participação de cada indicador (a escala de status da `ProgressBar`). */
const KPI_TONE_BAR: Record<KpiTone, 'primary' | 'success' | 'warning' | 'danger'> = {
  default: 'primary',
  accent: 'primary',
  success: 'success',
  warning: 'warning',
  danger: 'danger',
};

/** Superfície clicável do indicador (link ou botão): o cartão inteiro reage ao hover e mostra o foco do teclado. */
const KPI_ACTION =
  'block h-full w-full min-w-0 rounded-lg text-left text-foreground no-underline outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-default disabled:opacity-60 [&>[data-slot=card]]:transition-shadow ' +
  'hover:not-disabled:[&>[data-slot=card]]:ring-2 dark:hover:not-disabled:[&>[data-slot=card]]:ring-1 dark:hover:not-disabled:[&>[data-slot=card]]:ring-ink-neutral/20';

/**
 * Indicador único do aplicativo e do Super Admin: cartão compacto com rótulo, valor em destaque (font-heading, no tom do
 * indicador) e detalhe. `share` acrescenta a barra da participação no total, no mesmo tom. Sem botão de ajuda ⓘ
 * (removido do app em 26/11/2026). Com `to`, o cartão inteiro leva à listagem já
 * filtrada; com `onClick`, abre o detalhe na própria tela (seta à direita do rótulo nos dois casos, salvo com
 * `arrow={false}`, como na área de trabalho). `srLabel` é o texto
 * lido no lugar do conteúdo visual (ex.: "Saldo: 2 contas, valor oculto" quando os valores estão escondidos).
 */
export function Kpi({
  label,
  value,
  tone = 'default',
  hint,
  icon,
  loading,
  to,
  onClick,
  disabled,
  share,
  srLabel,
  arrow = true,
}: {
  label: string;
  value: ReactNode;
  tone?: KpiTone;
  /** Complemento abaixo do valor (variação, prazo, percentual). */
  hint?: ReactNode;
  /** Ícone ao lado do valor, no tom do indicador. */
  icon?: ReactNode;
  loading?: boolean;
  to?: string;
  /** Ação do cartão inteiro na própria tela (no lugar de `to`). */
  onClick?: () => void;
  /** Com `onClick`: indicador sem ação (ex.: nada no grupo). */
  disabled?: boolean;
  /** Participação no total, de 0 a 1: barra abaixo do valor. */
  share?: number;
  /** Texto lido por tecnologia assistiva no lugar do conteúdo visual. */
  srLabel?: string;
  /** Seta à direita do rótulo nos cartões com ação (padrão: sim). */
  arrow?: boolean;
}) {
  const action = !!to || !!onClick;
  const hidden = srLabel ? true : undefined;
  const body = (
    <CardHeader className="gap-1">
      {srLabel && <span className="sr-only">{srLabel}</span>}
      {/* `min-w-0`: item da grade do cabeçalho; sem ele o rótulo longo estica a coluna e é cortado pela borda do cartão
          em vez de ganhar reticências (cartões estreitos no tablet e no desktop com quatro por linha). */}
      <CardDescription aria-hidden={hidden} className="flex min-w-0 items-center justify-between gap-2">
        <span className="min-w-0 truncate" title={label}>
          {label}
        </span>
        {action && arrow && <ChevronRightIcon aria-hidden className="size-4.5 shrink-0" />}
      </CardDescription>
      {loading ? (
        <SkeletonBlock className="h-7 w-24" />
      ) : (
        <div
          data-slot="kpi-value"
          aria-hidden={hidden}
          className={cn(
            'flex min-w-0 items-center justify-between gap-3 font-heading text-xl font-semibold tabular-nums',
            KPI_TONE_TEXT[tone],
          )}
        >
          <span className="min-w-0 [overflow-wrap:anywhere]">{value}</span>
          {icon && (
            <span aria-hidden className="flex shrink-0 [&_:is(svg,[data-symbol])]:size-6">
              {icon}
            </span>
          )}
        </div>
      )}
      {hint && !loading && (
        <p data-slot="kpi-hint" aria-hidden={hidden} className="m-0 text-xs text-muted-foreground">
          {hint}
        </p>
      )}
      {share !== undefined && (
        <div data-slot="kpi-share" aria-hidden={hidden} className="mt-2">
          <ProgressBar
            value={loading ? 0 : share * 100}
            label={label}
            tone={KPI_TONE_BAR[tone]}
            className="h-1 flex-none"
          />
        </div>
      )}
    </CardHeader>
  );
  const card = (
    <CardRoot size="sm" data-kpi="" className="h-full">
      {body}
    </CardRoot>
  );
  const surface = to ? (
    <RouteLink to={to} data-slot="kpi" className={KPI_ACTION}>
      {card}
    </RouteLink>
  ) : onClick ? (
    <button type="button" data-slot="kpi" disabled={disabled} className={KPI_ACTION} onClick={onClick}>
      {card}
    </button>
  ) : (
    card
  );
  return surface;
}

/** Linha de indicadores; com `label`, vira uma região nomeada (ex.: "Indicadores"). */
export const KpiRow = ({
  children,
  label,
  className,
}: {
  children: ReactNode;
  label?: string;
  className?: string;
}) => {
  const grid = cn(
    'grid grid-cols-[repeat(auto-fit,minmax(min(100%,var(--size-kpi-min-w)),1fr))] gap-4',
    className,
  );
  if (label)
    return (
      <section data-slot="kpi-row" aria-label={label} className={grid}>
        {children}
      </section>
    );
  return (
    <div data-slot="kpi-row" className={grid}>
      {children}
    </div>
  );
};

/**
 * Estado vazio educativo: ilustração + título + texto + CTA + "Saiba mais" (doc 02 §4.12). `level={1}` é a página
 * inteira (página não encontrada, acesso indisponível): o título vira o `h1` que recebe o foco ao navegar.
 */
export function EmptyState({
  title,
  filtered = false,
  description = filtered ? 'Verifique os filtros selecionados.' : undefined,
  action,
  learnMore,
  illustration = filtered ? 'filter' : 'empty',
  hideIllustration,
  compact,
  dense,
  level = 2,
}: {
  title: ReactNode;
  /** Aplica o texto e a ilustração padrão do vazio de busca/filtros; a tela mantém título e ações. */
  filtered?: boolean;
  description?: ReactNode;
  action?: ReactNode;
  learnMore?: ReactNode;
  illustration?: IllustrationName | null;
  hideIllustration?: boolean;
  compact?: boolean;
  /**
   * Abas dos modais (27/11/2026): uma linha como a caixa de envio de documentos, sem borda, com o texto em 14 px à
   * esquerda, a ação (quando há) e o ícone de 16 px em cinza claro à direita.
   */
  dense?: boolean;
  level?: 1 | 2;
}) {
  if (dense)
    return (
      <div data-slot="empty" className="flex w-full min-w-0 items-center justify-between gap-3 px-4 py-2.5">
        <div className="min-w-0 flex-1 text-left">
          {/* Peso 500: o título da lista vazia não leva os 600 dos cabeçalhos. */}
          <div
            data-slot="empty-title"
            role="heading"
            aria-level={2}
            className="text-sm font-medium text-muted-foreground"
          >
            {title}
          </div>
          {description && (
            <p data-slot="empty-description" className="m-0 text-xs font-normal text-muted-foreground">
              {description}
            </p>
          )}
        </div>
        {(action || learnMore) && (
          <div data-slot="empty-content" className="flex shrink-0 items-center gap-3">
            {action}
            {learnMore}
          </div>
        )}
        {!hideIllustration && (
          <span aria-hidden className="inline-flex shrink-0 [&_.app-icon]:text-muted-foreground/50!">
            <Illustration name={illustration ?? 'empty'} size={16} />
          </span>
        )}
      </div>
    );
  return (
    <Empty>
      <EmptyHeader className="max-w-[var(--size-empty-copy-w)]">
        {/* Grade de 3:2 da identidade: 132×88 nas páginas e 96×64 no modo compacto (abas, cartões e listas), desde
            24/12/2026; antes, 240×160 e 120×80. */}
        {!hideIllustration && (
          <EmptyMedia>
            <Illustration name={illustration ?? 'empty'} size={compact ? 64 : 88} />
          </EmptyMedia>
        )}
        {level === 1 ? (
          <EmptyTitle>
            <PageTitle data-slot="empty-heading" className="text-lg outline-none">
              {title}
            </PageTitle>
          </EmptyTitle>
        ) : (
          <EmptyTitle role="heading" aria-level={2}>
            {title}
          </EmptyTitle>
        )}
        {description && <EmptyDescription>{description}</EmptyDescription>}
      </EmptyHeader>
      {(action || learnMore) && (
        <EmptyContent>
          {action}
          {learnMore}
        </EmptyContent>
      )}
    </Empty>
  );
}

export type BannerTone = 'info' | 'progress' | 'success' | 'warning' | 'danger' | 'gray';

const BANNER_TONES: Record<
  BannerTone,
  { variant: 'default' | 'destructive' | 'warning' | 'success' | 'neutral'; icon: ReactNode }
> = {
  // Status em 20 px (--icon-md), a altura da linha do texto, cheios (peso Fill) e na cor do tom (tokens de status).
  info: { variant: 'default', icon: <InfoIcon className="size-5 text-primary-text" /> },
  // Ação em andamento: o ícone gira até a conclusão.
  progress: { variant: 'default', icon: <SpinnerIcon className="size-5 text-primary-text" /> },
  success: { variant: 'success', icon: <CircleCheckIcon className="size-5 text-success" /> },
  warning: { variant: 'warning', icon: <TriangleAlertIcon className="size-5 text-warning" /> },
  danger: { variant: 'destructive', icon: <CircleAlertIcon className="size-5 text-destructive" /> },
  gray: { variant: 'neutral', icon: <InfoIcon className="size-5 text-muted-foreground" /> },
};

/**
 * Aviso da página: fundo do tom (azul claro por padrão) com ícone. `progress` é a ação em
 * andamento (ícone animado, anunciado como status); `action` fica à direita, ou abaixo no celular.
 * Só com o título, o ícone fica centrado na altura da linha (inclusive ao lado de um botão); com descrição, no topo.
 */
export function Banner({
  title,
  children,
  action,
  tone = 'info',
  icon,
  className,
}: {
  title?: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  tone?: BannerTone;
  /** Outro ícone no lugar do padrão do tom; `false` sem ícone. */
  icon?: ReactNode | false;
  className?: string;
}) {
  const config = BANNER_TONES[tone];
  const described = children !== undefined && children !== null;
  return (
    <Alert
      role={tone === 'danger' ? 'alert' : tone === 'progress' ? 'status' : 'note'}
      aria-live={tone === 'progress' ? 'polite' : undefined}
      aria-busy={tone === 'progress' || undefined}
      variant={config.variant}
      className={cn('flex gap-3', described ? 'items-start' : 'items-center', className)}
    >
      {icon !== false && (
        <span aria-hidden className={cn('flex shrink-0', described && 'mt-px')}>
          {icon ?? config.icon}
        </span>
      )}
      <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1 [overflow-wrap:anywhere]">
          {title && <AlertTitle className="line-clamp-none">{title}</AlertTitle>}
          {described && <AlertDescription>{children}</AlertDescription>}
        </div>
        {action && <div className="flex max-w-full flex-wrap items-center gap-2">{action}</div>}
      </div>
    </Alert>
  );
}

/**
 * Título do PageHeader, em 24 px como os títulos de página do Astrea; nas etapas de acesso, `display` usa o degrau maior
 * sem criar outra barra de ações.
 */
export function PageTitle({
  display,
  className,
  ...props
}: HTMLAttributes<HTMLHeadingElement> & { display?: boolean }) {
  return (
    <h1
      data-slot="page-header-title"
      {...props}
      className={cn(
        'm-0 font-heading font-medium text-foreground [overflow-wrap:anywhere]',
        display ? 'text-2xl tracking-tight text-balance sm:text-3xl' : 'text-2xl leading-8',
        className,
      )}
    />
  );
}

/**
 * Cabeçalho único das páginas (aplicativo, Super Admin e portal): título `h1` em font-heading, subtítulo, ações à direita e,
 * acima, o link de volta (`BackLink`). `summary` ou `media` usa a superfície de resumo das páginas de detalhe,
 * com nome, mídia opcional, selos (`badges`), linha de dados (`subtitle`), aviso (`alert`) e ações.
 */
export function PageHeader({
  title,
  subtitle,
  actions,
  back,
  summary,
  media,
  badges,
  alert,
  className,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  back?: ReactNode;
  summary?: boolean;
  media?: ReactNode;
  badges?: ReactNode;
  alert?: ReactNode;
  className?: string;
}) {
  const heading = <PageTitle>{title}</PageTitle>;
  const actionBar = (className?: string) =>
    actions && (
      <div
        data-slot="page-header-actions"
        className={cn(
          'ml-auto flex max-w-full flex-wrap items-center justify-end gap-2 [&>.row]:contents icon-actions',
          className,
        )}
      >
        {actions}
      </div>
    );
  if (summary || media) {
    return (
      <div data-slot="page-header" className={cn('mb-6 min-w-0', className)}>
        {back}
        {/* No celular o avatar e as ações dividem a primeira linha e o nome e os dados ocupam a largura toda abaixo
            (sem o menu ⋮ sozinho numa linha); a partir de 768px o resumo volta a ser uma linha só. */}
        <section
          aria-label="Resumo"
          data-slot="page-header-summary"
          className="flex flex-wrap items-start gap-4 rounded-lg bg-card p-4 text-card-foreground ring-1 ring-border dark:ring-ink-neutral/10 md:gap-5 md:p-6"
        >
          {media}
          <div className={cn('min-w-0 flex-1 basis-64 max-md:basis-full', media && 'max-md:order-last')}>
            <div className="flex flex-wrap items-center gap-2">
              {heading}
              {badges}
            </div>
            {subtitle && (
              <div className="mt-1 text-sm text-muted-foreground [overflow-wrap:anywhere]">{subtitle}</div>
            )}
            {alert && <p className="mt-1 mb-0 text-sm text-destructive">{alert}</p>}
          </div>
          {/* Base flexível no celular: as ações ocupam o espaço ao lado do avatar e quebram dentro dele, à direita. */}
          {actionBar('max-md:flex-1')}
        </section>
      </div>
    );
  }
  // Cabeçalho das páginas no formato do HubSpot (17/12/2026): título de 24 px no peso normal e as ações à direita (o ⋮ e a
  // ação principal em pílula). O grupo das ações existe mesmo vazio e, logo abaixo do cabeçalho, fica o lugar das abas de
  // visões (`page-header-views`): as abas das listas (SavedViewTabs) entram nos dois por portal.
  const listHeading = <PageTitle className="font-normal">{title}</PageTitle>;
  return (
    <>
      <div
        data-slot="page-header"
        className={cn(
          'mb-6 flex min-h-9.5 flex-wrap items-center justify-between gap-4 max-md:items-start',
          className,
        )}
      >
        <div className="min-w-0 [overflow-wrap:anywhere]">
          {back && <div>{back}</div>}
          {badges ? (
            <div className="flex flex-wrap items-center gap-2">
              {listHeading}
              {badges}
            </div>
          ) : (
            listHeading
          )}
          {subtitle && <div className="mt-1 text-sm text-muted-foreground">{subtitle}</div>}
          {alert && <p className="mt-1 mb-0 text-sm text-destructive">{alert}</p>}
        </div>
        {actionBar() || (
          <div
            data-slot="page-header-actions"
            className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-2 empty:hidden icon-actions"
          />
        )}
      </div>
      <div data-slot="page-header-views" className="empty:hidden" />
    </>
  );
}

/**
 * Texto pré-formatado (logs, exemplos, JSON) com rolagem própria: `muted` (padrão) sobre o fundo suave e `terminal`
 * para saídas de comandos. A área rolável recebe foco pelo teclado; `label` dá o nome dela aos leitores de tela.
 */
export function CodeBlock({
  children,
  variant = 'muted',
  wrap,
  label,
  className,
}: {
  children: ReactNode;
  variant?: 'muted' | 'terminal';
  wrap?: boolean;
  label?: string;
  className?: string;
}) {
  return (
    <pre
      data-slot="code-block"
      tabIndex={0}
      role={label ? 'region' : undefined}
      aria-label={label}
      className={cn(
        'm-0 max-h-64 overflow-auto rounded-md p-3 font-mono text-xs leading-relaxed outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
        // O terminal é Marinho nos dois temas; no escuro, o contorno o separa do fundo, que também é Marinho.
        variant === 'terminal'
          ? 'bg-neutral-950 text-neutral-100 dark:ring-1 dark:ring-border dark:ring-inset'
          : 'bg-muted text-foreground',
        wrap && 'whitespace-pre-wrap [overflow-wrap:anywhere]',
        className,
      )}
    >
      {children}
    </pre>
  );
}

export const Toolbar = ({ children, className, ...props }: HTMLAttributes<HTMLDivElement>) => (
  <div data-slot="toolbar" className={cn('page-toolbar mb-4', className)} {...props}>
    {children}
  </div>
);

/**
 * Navegação de período com setas (mês, semana), a mesma na agenda e no financeiro: o período fica entre os
 * botões só de ícone "Anterior" e "Próximo" (nomes ajustáveis, ex.: "Mês anterior") e é anunciado ao mudar.
 */
export function PeriodNav({
  label,
  onPrevious,
  onNext,
  previousLabel = 'Anterior',
  nextLabel = 'Próximo',
  disabled,
  className,
}: {
  label: ReactNode;
  onPrevious: () => void;
  onNext: () => void;
  previousLabel?: string;
  nextLabel?: string;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <div data-slot="period-nav" className={cn('inline-flex max-w-full items-center gap-1', className)}>
      <IconButton label={previousLabel} disabled={disabled} onClick={onPrevious}>
        <ChevronLeftIcon />
      </IconButton>
      <span aria-live="polite" className="min-w-40 text-center text-sm text-foreground tabular-nums">
        {label}
      </span>
      <IconButton label={nextLabel} disabled={disabled} onClick={onNext}>
        <ChevronRightIcon />
      </IconButton>
    </div>
  );
}

/**
 * Falha recuperável, a mesma em todas as telas (listas, cartões, modais, gavetas e áreas inteiras, no aplicativo, no
 * Super Admin e nas telas públicas): aviso no tom de erro com o ícone de status, o título, o motivo, a
 * referência para o suporte e "Tentar novamente". O aplicativo fornece a mensagem (o `ErrorCard` traduz os erros da
 * API), sem acoplar o design system ao cliente HTTP. `actions` acrescenta ações próprias (ex.: "Recarregar aplicativo").
 */
export function ErrorState({
  title = 'Não foi possível carregar os dados.',
  description,
  reference,
  onRetry,
  actions,
  className,
}: {
  title?: string;
  description?: ReactNode;
  /** Código que o suporte usa para localizar a falha (ex.: o `requestId` da API). */
  reference?: string | null;
  onRetry?: () => void;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <Alert variant="destructive" data-slot="error-state" className={className}>
      <CircleAlertIcon aria-hidden />
      <AlertTitle className="line-clamp-none">{title}</AlertTitle>
      <AlertDescription className="[overflow-wrap:anywhere]">
        {typeof description === 'string' ? <p className="m-0">{description}</p> : description}
        {reference && <small className="block text-xs">Referência para o suporte: {reference}</small>}
        {(onRetry || actions) && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {onRetry && (
              <Button type="button" variant="outline" size="sm" onClick={onRetry}>
                <RefreshCwIcon aria-hidden />
                Tentar novamente
              </Button>
            )}
            {actions}
          </div>
        )}
      </AlertDescription>
    </Alert>
  );
}

/**
 * Barra de progresso. `label` é sempre o nome acessível (`aria-label`); por padrão nada aparece na tela.
 * `showLabel` exibe o rótulo acima da barra e `showValue` o percentual à direita (ambos ocultos para leitores
 * de tela, que já recebem nome e valor da própria barra).
 */
export function ProgressBar({
  value,
  label,
  tone = 'primary',
  className,
  showLabel = false,
  showValue = false,
  valueText,
}: {
  value: number;
  label: string;
  tone?: 'primary' | 'success' | 'warning' | 'danger';
  className?: string;
  /** Mostra `label` acima da barra. */
  showLabel?: boolean;
  /** Mostra o percentual arredondado acima da barra, à direita. */
  showValue?: boolean;
  /** Valor lido pelos leitores de tela no lugar do percentual (ex.: "Etapa 2 de 6: Super Admin"). */
  valueText?: string;
}) {
  const percent = Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0;
  const bar = (
    <ProgressBarTrack
      percent={percent}
      label={label}
      tone={tone}
      className={className}
      valueText={valueText}
    />
  );
  if (!showLabel && !showValue) return bar;
  return (
    <div data-slot="progress-bar" className="min-w-0 flex-1">
      <div aria-hidden className="mb-1 flex items-baseline justify-between gap-3 text-sm">
        <span className="min-w-0 truncate">{showLabel ? label : null}</span>
        {showValue && (
          <span className="shrink-0 text-muted-foreground tabular-nums">{Math.round(percent)}%</span>
        )}
      </div>
      {bar}
    </div>
  );
}

function ProgressBarTrack({
  percent,
  label,
  tone,
  className,
  valueText,
}: {
  percent: number;
  label: string;
  tone: 'primary' | 'success' | 'warning' | 'danger';
  className?: string;
  valueText?: string;
}) {
  // O `Progress` do shadcn usa `value` só no indicador; o valor acessível é repassado ao Radix explicitamente. Os tons
  // são os de status do tema, os mesmos da bolinha de situação e do valor dos indicadores (`KPI_TONE_TEXT`).
  return (
    <Progress
      value={percent}
      data-tone={tone}
      aria-label={label}
      aria-valuenow={percent}
      aria-valuetext={valueText}
      className={cn(
        'min-w-0 flex-1',
        {
          '[&_[data-slot=progress-indicator]]:bg-success': tone === 'success',
          '[&_[data-slot=progress-indicator]]:bg-warning': tone === 'warning',
          '[&_[data-slot=progress-indicator]]:bg-destructive': tone === 'danger',
        },
        className,
      )}
    />
  );
}

/** A barra permanece no documento para poder completar o preenchimento quando a rota desmonta este estado. */
export function PageLoading({ label = 'Carregando página' }: { label?: string }) {
  return <div data-slot="page-loading" role="progressbar" aria-label={label} className="sr-only" />;
}

/** Carregamento de uma área ou, em `compact`, de uma linha (ex.: enquanto o botão de acesso carrega). */
export function Spinner({
  label = 'Carregando…',
  compact,
  className,
}: {
  label?: string;
  compact?: boolean;
  className?: string;
}) {
  return (
    <div
      data-slot="loading"
      role="status"
      className={cn(
        'flex w-full items-center justify-center text-sm text-muted-foreground',
        compact ? 'min-h-(--control-h-md) gap-2' : 'flex-col gap-3 p-9',
        className,
      )}
    >
      {/* O rótulo visível anuncia o andamento; o ícone é só decorativo. */}
      <SpinnerIcon
        className={cn('shrink-0 text-primary-text', compact ? 'size-(--icon-sm)' : 'size-(--icon-2xl)')}
      />
      {label}
    </div>
  );
}

export function Skeleton({
  height = 16,
  width = '100%',
  count = 1,
}: {
  height?: number;
  width?: number | string;
  count?: number;
}) {
  return (
    <div className="flex flex-col gap-3" aria-hidden>
      {Array.from({ length: count }, (_, i) => (
        <SkeletonBlock key={i} style={{ height, width }} />
      ))}
    </div>
  );
}

/**
 * Pares de chave e valor. O padrão é a grade de duas colunas dos detalhes; `inline` põe a chave à esquerda e o valor
 * à direita na mesma linha (resumos em cartões estreitos) e `divided` separa cada linha (cartões `flush`).
 */
export function DescriptionList({
  items,
  inline,
  divided,
}: {
  items: [ReactNode, ReactNode][];
  inline?: boolean;
  divided?: boolean;
}) {
  if (inline) {
    return (
      <dl
        data-slot="description-list"
        className={cn('m-0 text-sm', divided ? 'divide-y divide-border' : 'flex flex-col gap-2.5')}
      >
        {/* Chave e valor na mesma linha quando cabem; senão o valor desce inteiro, alinhado à direita (sem partir
            números como "R$ 10.890,50" ao lado de uma chave longa no celular). */}
        {items.map(([k, v], i) => (
          <div
            key={i}
            className={cn(
              'flex flex-wrap justify-between gap-x-4 gap-y-0.5',
              divided && 'items-center px-5 py-2.5',
            )}
          >
            <dt className="min-w-0 text-muted-foreground">{k}</dt>
            <dd className="m-0 ml-auto min-w-0 max-w-full text-right text-foreground [overflow-wrap:anywhere]">
              {v === null || v === undefined || v === '' ? '—' : v}
            </dd>
          </div>
        ))}
      </dl>
    );
  }
  return (
    <dl
      data-slot="description-list"
      className="m-0 grid grid-cols-1 gap-x-5 gap-y-1 text-sm md:grid-cols-[minmax(0,var(--size-popover-min-w))_minmax(0,1fr)] md:gap-y-3"
    >
      {items.map(([k, v], i) => (
        <div key={i} className="contents">
          <dt className="text-muted-foreground">{k}</dt>
          <dd className="m-0 break-words text-foreground max-md:mb-3">
            {v === null || v === undefined || v === '' ? '—' : v}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function Section({
  title,
  children,
  action,
}: {
  title?: ReactNode;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <section data-slot="section" className="mb-9">
      {(title || action) && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-4">
          {title && (
            <h2
              data-slot="section-title"
              className="m-0 font-heading text-xl leading-7 font-semibold text-foreground"
            >
              {title}
            </h2>
          )}
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

/** Linhas por página das listas do app: começa sempre em 30. */
export const PAGE_SIZE_OPTIONS = [30, 60, 100] as const;
export const DEFAULT_PAGE_SIZE = PAGE_SIZE_OPTIONS[0];

/** Páginas exibidas: a primeira, a última e as vizinhas da atual, com reticências entre os saltos. */
function pageWindow(page: number, pages: number): (number | 'gap')[] {
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i + 1);
  const around = [page - 1, page, page + 1].filter((n) => n > 1 && n < pages);
  const list: (number | 'gap')[] = [1];
  if (around[0] > 2) list.push('gap');
  list.push(...around);
  if (around[around.length - 1] < pages - 1) list.push('gap');
  list.push(pages);
  return list;
}

/**
 * Paginação das listas, sempre abaixo delas. Só aparece com mais de 30 itens; ao lado, a escolha de
 * 30, 60 ou 100 linhas, oferecendo cada opção só quando há mais itens que a opção anterior. Sem
 * `total` (fonte que não informa), mostra só anterior/próxima a partir de `hasMore`.
 */
export function Pagination({
  page,
  pageSize,
  total,
  hasMore,
  onPage,
  onPageSize,
  className,
}: {
  page: number;
  pageSize: number;
  total?: number | null;
  hasMore?: boolean;
  onPage: (p: number) => void;
  onPageSize?: (s: number) => void;
  className?: string;
}) {
  const known = typeof total === 'number';
  if (known ? total <= DEFAULT_PAGE_SIZE : page <= 1 && !hasMore) return null;
  const pages = known ? Math.max(1, Math.ceil(total / pageSize)) : null;
  const from = (page - 1) * pageSize + 1;
  const to = known ? Math.min(total, page * pageSize) : page * pageSize;
  const sizes = PAGE_SIZE_OPTIONS.filter((_, i) => i === 0 || !known || total > PAGE_SIZE_OPTIONS[i - 1]);
  const go = (next: number, target: HTMLElement) => {
    onPage(next);
    // A lista começa acima da paginação: ao trocar de página, volta ao início dela se estiver fora da tela.
    const list = target.closest('[data-slot=pagination]')?.parentElement;
    if (list && list.getBoundingClientRect().top < 0) list.scrollIntoView({ block: 'start' });
  };
  return (
    <PaginationRoot
      className={cn(
        'mx-0 mt-2 flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 text-sm text-muted-foreground',
        className,
      )}
      aria-label="Paginação"
    >
      <span role="status" className="tabular-nums">
        {known ? `Mostrando ${from}–${to} de ${total}` : `Mostrando ${from}–${to}`}
      </span>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {onPageSize && sizes.length > 1 && (
          <div className="w-fit">
            <Select
              aria-label="Linhas por página"
              value={String(pageSize)}
              onChange={(event) => onPageSize(Number(event.target.value))}
              options={sizes.map((n) => ({ value: String(n), label: `${n} por página` }))}
            />
          </div>
        )}
        {/* Paginação compacta (desde 08/12/2026): setas em caixas de 20 px e números em caixas de no mínimo 24 px, com 28 px de
            altura, sem espaço entre os itens e sem fundo. Números e setas em Grafite, o hover na cor do texto, a página atual
            em azul primário e negrito (600) e as setas desativadas a 50%. */}
        <PaginationContent className="m-0 list-none flex-wrap gap-0 p-0">
          <PaginationItem>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              // Só a seta, sem o texto "Anterior" (desde 26/11/2026); o nome fica no rótulo acessível.
              className="no-fill h-7 w-5 text-muted-foreground hover:bg-transparent hover:text-foreground aria-expanded:bg-transparent [&_:is(svg,[data-symbol])]:size-(--icon-md)!"
              aria-label="Página anterior"
              disabled={page <= 1}
              onClick={(e) => go(page - 1, e.currentTarget)}
            >
              <ChevronLeftIcon aria-hidden />
            </Button>
          </PaginationItem>
          {pages !== null ? (
            pageWindow(page, pages).map((n, i) =>
              n === 'gap' ? (
                <PaginationItem key={`gap-${i}`} aria-hidden className="px-1">
                  …
                </PaginationItem>
              ) : (
                <PaginationItem key={n}>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 w-auto min-w-6 px-1 text-sm! font-normal! text-muted-foreground tabular-nums hover:text-foreground aria-[current=page]:cursor-default aria-[current=page]:font-semibold! aria-[current=page]:text-foreground! aria-[current=page]:no-underline"
                    aria-label={`Página ${n}`}
                    aria-current={n === page ? 'page' : undefined}
                    onClick={(e) => n !== page && go(n, e.currentTarget)}
                  >
                    {n}
                  </Button>
                </PaginationItem>
              ),
            )
          ) : (
            <PaginationItem className="px-2 tabular-nums">Página {page}</PaginationItem>
          )}
          <PaginationItem>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="no-fill h-7 w-5 text-muted-foreground hover:bg-transparent hover:text-foreground aria-expanded:bg-transparent [&_:is(svg,[data-symbol])]:size-(--icon-md)!"
              aria-label="Próxima página"
              disabled={pages !== null ? page >= pages : !hasMore}
              onClick={(e) => go(page + 1, e.currentTarget)}
            >
              <ChevronRightIcon aria-hidden />
            </Button>
          </PaginationItem>
        </PaginationContent>
      </div>
    </PaginationRoot>
  );
}

/**
 * Seção dos formulários longos (cadastros de contato e de processo, envelope do ODSign, dados de cobrança do checkout)
 * e das atividades concluídas e canceladas da área de trabalho:
 * título em font-heading sobre a divisória, com os campos abaixo. `collapsible` é o accordion
 * das seções opcionais, recolhido ao abrir o formulário (ou aberto, com `defaultOpen`), com o cabeçalho como gatilho
 * dentro do título (`h2 > button`). `keepMounted` mantém os campos montados, ocultos, para preservarem o valor e o
 * controle de rascunho; `invalid` abre a seção enquanto houver erro nela (ex.: erros do servidor) e `revealInvalid`, que
 * muda a cada tentativa de salvar (ex.: `submitCount`), abre a seção montada que tiver campo inválido.
 */
export function FormSection({
  title,
  description,
  required,
  children,
  collapsible,
  defaultOpen = false,
  open: openProp,
  onOpenChange,
  keepMounted,
  invalid,
  revealInvalid,
  className,
}: {
  title: string;
  /** Texto de apoio abaixo do título. */
  description?: ReactNode;
  /** Seção obrigatória: "*" vermelho ao lado do título. */
  required?: boolean;
  children: ReactNode;
  collapsible?: boolean;
  defaultOpen?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  keepMounted?: boolean;
  invalid?: boolean;
  revealInvalid?: unknown;
  className?: string;
}) {
  const titleId = useId();
  const descriptionId = useId();
  const content = useRef<HTMLDivElement>(null);
  const [own, setOwn] = useState(defaultOpen || !!invalid);
  // Erro novo na seção recolhida: abre no mesmo render, para o campo aparecer e entrar no resumo de erros.
  const [seenInvalid, setSeenInvalid] = useState(!!invalid);
  if (!!invalid !== seenInvalid) {
    setSeenInvalid(!!invalid);
    if (invalid) setOwn(true);
  }
  const open = openProp ?? own;
  const change = (next: boolean) => {
    setOwn(next);
    onOpenChange?.(next);
  };
  useLayoutEffect(() => {
    if (collapsible && content.current?.querySelector('[aria-invalid="true"]')) change(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealInvalid]);
  const heading = (
    <span className="min-w-0 flex-1">
      {title}
      {required && (
        <span className="ml-0.5 text-destructive" aria-hidden>
          *
        </span>
      )}
    </span>
  );
  const titleClass = 'm-0 flex min-w-0 items-center gap-2.5 text-base font-semibold text-foreground';
  const describe = description && (
    <p id={descriptionId} className="m-0 mt-1 text-sm text-muted-foreground">
      {description}
    </p>
  );
  if (!collapsible) {
    return (
      <section
        data-slot="form-section"
        aria-labelledby={titleId}
        className={cn('flex min-w-0 flex-col gap-4', className)}
      >
        <div className="border-b border-border pb-2">
          <h2 id={titleId} className={titleClass}>
            {heading}
          </h2>
          {describe}
        </div>
        {children}
      </section>
    );
  }
  return (
    <Collapsible asChild open={open} onOpenChange={change}>
      <section
        data-slot="form-section"
        aria-labelledby={titleId}
        className={cn('flex min-w-0 flex-col', className)}
      >
        <div className="border-b border-border pb-2">
          <h2 id={titleId} className="m-0">
            <CollapsibleTrigger
              aria-describedby={description ? descriptionId : undefined}
              className={cn(titleClass, 'group/section w-full rounded-md text-left outline-none')}
            >
              {heading}
              <ChevronDownIcon
                size="sm"
                aria-hidden
                className="shrink-0 text-muted-foreground transition-transform group-hover/section:text-foreground group-data-[state=open]/section:rotate-180 motion-reduce:transition-none"
              />
            </CollapsibleTrigger>
          </h2>
          {describe}
        </div>
        <CollapsibleContent
          ref={content}
          keepMounted={keepMounted}
          // O espaço abaixo do título fica dentro do painel, para abrir e fechar junto com ele.
          className="flex min-w-0 flex-col gap-4 pt-4"
        >
          {children}
        </CollapsibleContent>
      </section>
    </Collapsible>
  );
}

/**
 * Conteúdo complementar recolhível sobre as primitivas oficiais do shadcn. Com `keepMounted`, o conteúdo
 * permanece no DOM enquanto fechado, para que campos preservem o valor e participem do controle de rascunho.
 */
export function Disclosure({
  title,
  children,
  keepMounted,
  open,
  defaultOpen,
  onOpenChange,
  className,
}: {
  title: ReactNode;
  children: ReactNode;
  keepMounted?: boolean;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  className?: string;
}) {
  return (
    <Collapsible
      className={cn('min-w-0', className)}
      open={open}
      defaultOpen={defaultOpen}
      onOpenChange={onOpenChange}
    >
      <CollapsibleTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="group max-w-full justify-start whitespace-normal"
        >
          <ChevronDownIcon
            aria-hidden
            className="size-4.5 shrink-0 transition-transform group-data-[state=open]:rotate-180"
          />
          {title}
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent keepMounted={keepMounted} className="min-w-0 pt-2">
        {children}
      </CollapsibleContent>
    </Collapsible>
  );
}
