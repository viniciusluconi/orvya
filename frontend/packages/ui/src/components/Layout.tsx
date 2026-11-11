import { NavigationMenu, NavigationMenuItem, NavigationMenuLink, NavigationMenuList } from '@orvya/ui/shadcn/navigation-menu';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@orvya/ui/shadcn/collapsible';
import { ChevronDownIcon } from '@orvya/ui/icons';
import { type HTMLAttributes, type ReactNode } from 'react';
import { ChevronLeftIcon, ChevronRightIcon, CircleAlertIcon, CircleCheckIcon, InfoIcon, RefreshCwIcon, TriangleAlertIcon } from '@orvya/ui/icons';
import { cn } from '@orvya/ui/lib/utils';
import { Alert, AlertDescription, AlertTitle } from '@orvya/ui/shadcn/alert';
import { Button } from '@orvya/ui/shadcn/button';
import { Card as CardRoot, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@orvya/ui/shadcn/card';
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@orvya/ui/shadcn/empty';
import { NativeSelect, NativeSelectOption } from '@orvya/ui/shadcn/native-select';
import { Pagination as PaginationRoot, PaginationContent, PaginationItem } from '@orvya/ui/shadcn/pagination';
import { Progress } from '@orvya/ui/shadcn/progress';
import { Skeleton as SkeletonBlock } from '@orvya/ui/shadcn/skeleton';
import { Spinner as SpinnerIcon } from '@orvya/ui/shadcn/spinner';
import { Tabs as TabsRoot, TabsList, TabsTrigger } from '@orvya/ui/shadcn/tabs';
import { Illustration, type IllustrationName } from './Illustration';

export interface TabItem<K extends string = string> {
  key: K;
  label: ReactNode;
  badge?: ReactNode;
  hidden?: boolean;
}

/**
 * Abas do shadcn com ativação manual: setas, Home e End movem o foco; clique, Enter ou Espaço abrem o painel.
 * Com `renderLink`, as abas viram links de rota dentro de uma navegação com a mesma aparência.
 */
export function Tabs<K extends string>({
  items,
  value,
  onChange,
  small: _small,
  ariaLabel,
  idPrefix,
  renderLink,
  variant = 'line',
}: {
  items: TabItem<K>[];
  value: K;
  onChange?: (k: K) => void;
  idPrefix?: string;
  renderLink?: (item: TabItem<K>, props: { className: string; 'aria-current'?: 'page' }) => ReactNode;
  small?: boolean;
  ariaLabel?: string;
  variant?: 'default' | 'line';
}) {
  const visible = items.filter((item) => !item.hidden);
  if (renderLink) {
    return (
      <NavigationMenu aria-label={ariaLabel} className={cn(variant === 'line' && 'w-full max-w-full justify-start overflow-x-auto border-b border-border [scrollbar-width:none] [&::-webkit-scrollbar]:hidden')}>
        <NavigationMenuList className={variant === 'line' ? 'justify-start gap-1' : 'flex-wrap'}>
          {visible.map((item) => (
            // Abas não encolhem nem quebram linha: com muitas abas, a barra rola na horizontal.
            <NavigationMenuItem key={item.key} className="shrink-0">
              <NavigationMenuLink asChild active={value === item.key} className={cn('whitespace-nowrap', variant === 'line' && 'relative h-9 rounded-none px-2.5 py-2 hover:bg-transparent focus:bg-transparent aria-[current=page]:bg-transparent aria-[current=page]:hover:bg-transparent aria-[current=page]:focus:bg-transparent after:absolute after:inset-x-0 after:bottom-0 after:h-1 after:bg-primary-action after:opacity-0 after:transition-opacity aria-[current=page]:after:opacity-100')}>
                {renderLink(item, { className: '', 'aria-current': value === item.key ? 'page' : undefined })}
              </NavigationMenuLink>
            </NavigationMenuItem>
          ))}
        </NavigationMenuList>
      </NavigationMenu>
    );
  }
  return (
    // O clique chama `onChange`; o Radix só cuida do foco itinerante e do estado selecionado.
    <TabsRoot value={value} activationMode="manual" className={cn('max-w-full min-w-0', variant === 'line' ? 'self-stretch' : 'self-start')}>
      <TabsList variant={variant} aria-label={ariaLabel} className={cn('max-w-full justify-start overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden', variant === 'line' && 'w-full')}>
        {visible.map((item) => (
          <TabsTrigger
            key={item.key}
            value={item.key}
            id={idPrefix ? `${idPrefix}-tab-${item.key}` : undefined}
            aria-controls={idPrefix ? `${idPrefix}-panel-${item.key}` : undefined}
            onClick={() => onChange?.(item.key)}
          >
            {item.label}
            {item.badge}
          </TabsTrigger>
        ))}
      </TabsList>
    </TabsRoot>
  );
}

export function TabPanel({ idPrefix, value, children }: { idPrefix: string; value: string; children: ReactNode }) {
  return (
    <div role="tabpanel" id={`${idPrefix}-panel-${value}`} aria-labelledby={`${idPrefix}-tab-${value}`}>
      {children}
    </div>
  );
}

/**
 * Card do shadcn. A raiz continua `<section>` (os testes E2E localizam cards assim), com as mesmas classes
 * de `Card`; cabeçalho, conteúdo e rodapé usam as primitivas.
 */
export function Card({ title, icon, action, meta, children, compact, className, id, footer }: {
  title?: ReactNode; icon?: ReactNode; action?: ReactNode; meta?: ReactNode;
  children?: ReactNode; variant?: 'shadow' | 'gray'; compact?: boolean;
  className?: string; id?: string; footer?: ReactNode;
}) {
  return (
    <section id={id} className="min-w-0">
      <CardRoot size={compact ? 'sm' : 'default'} className={className}>
        {(title || action || meta) && <CardHeader className="flex flex-wrap items-center gap-x-3 gap-y-2">
          {title && <CardTitle role="heading" aria-level={3} className="flex min-w-0 items-center gap-2 [&_:is(svg,[data-symbol])]:size-5 [&_:is(svg,[data-symbol])]:shrink-0">{icon}{title}</CardTitle>}
          {meta && <CardDescription className="order-last basis-full">{meta}</CardDescription>}
          {action && <CardAction className="ml-auto max-w-full">{action}</CardAction>}
        </CardHeader>}
        {children !== undefined && children !== null && <CardContent>{children}</CardContent>}
        {footer && <CardFooter>{footer}</CardFooter>}
      </CardRoot>
    </section>
  );
}

/** Indicador: card compacto com rótulo e valor. */
export function Kpi({
  label,
  value,
  tone,
  hint,
}: {
  label: string;
  value: ReactNode;
  tone?: 'danger' | 'success';
  /** Complemento abaixo do valor (variação, prazo, percentual). */
  hint?: ReactNode;
}) {
  return (
    <CardRoot size="sm">
      <CardHeader>
        <CardDescription>{label}</CardDescription>
        <CardTitle
          className={cn(
            "tabular-nums",
            tone === 'danger' && "",
            tone === 'success' && "",
          )}
        >
          {value}
        </CardTitle>
        {hint && <CardDescription className="text-xs">{hint}</CardDescription>}
      </CardHeader>
    </CardRoot>
  );
}

export const KpiRow = ({ children }: { children: ReactNode }) => (
  <div
    data-slot="kpi-row"
    className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,var(--size-kpi-min-w)),1fr))] gap-4"
  >
    {children}
  </div>
);

/** Estado vazio educativo: ilustração + título + texto + CTA + "Saiba mais" (doc 02 §4.12). */
export function EmptyState({
  title,
  description,
  action,
  learnMore,
  illustration = 'empty',
  hideIllustration,
  compact,
}: {
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  learnMore?: ReactNode;
  illustration?: IllustrationName | null;
  hideIllustration?: boolean;
  compact?: boolean;
}) {
  return (
    <Empty className={cn(compact && "")}>
      <EmptyHeader className="max-w-[var(--size-empty-copy-w)]">
        {!hideIllustration && <EmptyMedia>
          <Illustration name={illustration ?? 'empty'} size={compact ? 80 : 160} />
        </EmptyMedia>}
        <EmptyTitle role="heading" aria-level={2} className={cn(!compact && "")}>
          {title}
        </EmptyTitle>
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
  info: { variant: 'default', icon: <InfoIcon className="size-5 text-primary-text" /> },
  // Ação em andamento: o ícone gira até a conclusão.
  progress: { variant: 'default', icon: <SpinnerIcon role={undefined} aria-label={undefined} className="size-5 text-primary-text" /> },
  success: { variant: 'success', icon: <CircleCheckIcon className="size-5 text-[var(--color-emerald-600)]" /> },
  warning: {
    variant: 'warning',
    icon: <TriangleAlertIcon className="size-5 text-[var(--color-amber-700)] dark:text-[var(--color-amber-300)]" />,
  },
  danger: { variant: 'destructive', icon: <CircleAlertIcon className="size-5 text-destructive" /> },
  gray: { variant: 'neutral', icon: <InfoIcon className="size-5 text-muted-foreground" /> },
};

/**
 * Aviso da página: fundo do tom (azul claro por padrão) com ícone. `progress` é a ação em
 * andamento (ícone animado, anunciado como status); `action` fica à direita, ou abaixo no celular.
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
  return (
    <Alert
      role={tone === 'danger' ? 'alert' : tone === 'progress' ? 'status' : 'note'}
      aria-live={tone === 'progress' ? 'polite' : undefined}
      aria-busy={tone === 'progress' || undefined}
      variant={config.variant}
      className={cn('flex items-start gap-3', className)}
    >
      {icon !== false && (
        <span aria-hidden className="mt-px flex shrink-0">
          {icon ?? config.icon}
        </span>
      )}
      <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1 [overflow-wrap:anywhere]">
          {title && <AlertTitle className="line-clamp-none">{title}</AlertTitle>}
          {children !== undefined && children !== null && <AlertDescription>{children}</AlertDescription>}
        </div>
        {action && <div className="flex max-w-full flex-wrap items-center gap-2">{action}</div>}
      </div>
    </Alert>
  );
}

export function PageHeader({
  title,
  subtitle,
  actions,
  back,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  back?: ReactNode;
}) {
  return (
    <div
      data-slot="page-header"
      className="mb-6 flex min-h-9 flex-wrap items-center justify-between gap-4 max-md:items-start"
    >
      <div className="min-w-0 [overflow-wrap:anywhere]">
        {back}
        <h1 data-slot="page-header-title" className="m-0 font-heading text-xl font-semibold leading-7 text-foreground">
          {title}
        </h1>
        {subtitle && <div className="mt-1 text-sm text-muted-foreground">{subtitle}</div>}
      </div>
      {actions && <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-2 [&>.row]:contents icon-actions">{actions}</div>}
    </div>
  );
}

export const Toolbar = ({ children, className, ...props }: HTMLAttributes<HTMLDivElement>) => (
  <div data-slot="toolbar" className={cn('page-toolbar mb-4', className)} {...props}>
    {children}
  </div>
);

/** Falha recuperável. O aplicativo fornece a mensagem, sem acoplar o DS ao cliente HTTP. */
export function ErrorState({
  title = 'Não foi possível carregar os dados.',
  description,
  onRetry,
}: {
  title?: string;
  description?: ReactNode;
  onRetry?: () => void;
}) {
  return (
    <Empty role="alert" className="[overflow-wrap:anywhere]">
      <EmptyHeader>
        <EmptyMedia variant="icon" className="text-destructive">
          <CircleAlertIcon aria-hidden />
        </EmptyMedia>
        <EmptyTitle className="">{title}</EmptyTitle>
        {description && <EmptyDescription>{description}</EmptyDescription>}
      </EmptyHeader>
      {onRetry && (
        <EmptyContent>
          <Button type="button" variant="outline" size="sm" onClick={onRetry}>
            <RefreshCwIcon aria-hidden />
            Tentar novamente
          </Button>
        </EmptyContent>
      )}
    </Empty>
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
}: {
  value: number;
  label: string;
  tone?: 'primary' | 'success' | 'warning' | 'danger';
  className?: string;
  /** Mostra `label` acima da barra. */
  showLabel?: boolean;
  /** Mostra o percentual arredondado acima da barra, à direita. */
  showValue?: boolean;
}) {
  const percent = Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0;
  const bar = <ProgressBarTrack percent={percent} label={label} tone={tone} className={className} />;
  if (!showLabel && !showValue) return bar;
  return (
    <div data-slot="progress-bar" className="min-w-0 flex-1">
      <div aria-hidden className="mb-1 flex items-baseline justify-between gap-3 text-sm">
        <span className="min-w-0 truncate">{showLabel ? label : null}</span>
        {showValue && <span className="shrink-0 text-muted-foreground tabular-nums">{Math.round(percent)}%</span>}
      </div>
      {bar}
    </div>
  );
}

function ProgressBarTrack({ percent, label, tone, className }: { percent: number; label: string; tone: 'primary' | 'success' | 'warning' | 'danger'; className?: string }) {
  // O `Progress` do shadcn usa `value` só no indicador; o valor acessível é repassado ao Radix explicitamente.
  return (
    <Progress
      value={percent}
      data-tone={tone}
      aria-label={label}
      aria-valuenow={percent}
      className={cn('min-w-0 flex-1', {
        '[&_[data-slot=progress-indicator]]:bg-emerald-600 dark:[&_[data-slot=progress-indicator]]:bg-emerald-400': tone === 'success',
        '[&_[data-slot=progress-indicator]]:bg-amber-500 dark:[&_[data-slot=progress-indicator]]:bg-amber-400': tone === 'warning',
        '[&_[data-slot=progress-indicator]]:bg-red-600 dark:[&_[data-slot=progress-indicator]]:bg-red-400': tone === 'danger',
      }, className)}
    />
  );
}

export function Spinner({ label = 'Carregando...', className }: { label?: string; className?: string }) {
  return (
    <div data-slot="loading" role="status" className={cn('flex w-full flex-col items-center justify-center gap-3 p-9 text-sm text-muted-foreground', className)}>
      {/* O rótulo visível nomeia o status; o ícone é só decorativo. */}
      <SpinnerIcon role={undefined} aria-label={undefined} aria-hidden className="size-10 shrink-0 text-primary-text" />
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

export function DescriptionList({ items, upper }: { items: [ReactNode, ReactNode][]; upper?: boolean }) {
  return (
    <dl
      data-slot="description-list"
      className="m-0 grid grid-cols-1 gap-x-5 gap-y-1 text-sm md:grid-cols-[minmax(0,var(--size-popover-min-w))_minmax(0,1fr)] md:gap-y-3"
    >
      {items.map(([k, v], i) => (
        <div key={i} className="contents">
          <dt className={cn('text-muted-foreground', upper && 'text-xs font-normal uppercase')}>{k}</dt>
          <dd className="m-0 break-words text-foreground max-md:mb-3">{v === null || v === undefined || v === '' ? '—' : v}</dd>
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
            <h2 data-slot="section-title" className="m-0 font-heading text-xl font-semibold leading-7 text-foreground">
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
      className={cn('mx-0 mt-2 flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 text-sm text-muted-foreground', className)}
      aria-label="Paginação"
    >
      <span role="status" className="tabular-nums">
        {known ? `Mostrando ${from}–${to} de ${total}` : `Mostrando ${from}–${to}`}
      </span>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {onPageSize && sizes.length > 1 && (
          <NativeSelect
            size="sm"
            aria-label="Linhas por página"
            value={String(pageSize)}
            onChange={(e) => onPageSize(Number(e.target.value))}
          >
            {sizes.map((n) => (
              <NativeSelectOption key={n} value={String(n)}>
                {n} por página
              </NativeSelectOption>
            ))}
          </NativeSelect>
        )}
        <PaginationContent className="m-0 list-none flex-wrap p-0">
          <PaginationItem>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label="Página anterior"
              disabled={page <= 1}
              onClick={(e) => go(page - 1, e.currentTarget)}
            >
              <ChevronLeftIcon aria-hidden />
              <span className="hidden sm:block">Anterior</span>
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
                    variant={n === page ? 'outline' : 'ghost'}
                    size="sm"
                    className="min-w-8 tabular-nums"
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
              size="sm"
              aria-label="Próxima página"
              disabled={pages !== null ? page >= pages : !hasMore}
              onClick={(e) => go(page + 1, e.currentTarget)}
            >
              <span className="hidden sm:block">Próxima</span>
              <ChevronRightIcon aria-hidden />
            </Button>
          </PaginationItem>
        </PaginationContent>
      </div>
    </PaginationRoot>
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
    <Collapsible className={cn('min-w-0', className)} open={open} defaultOpen={defaultOpen} onOpenChange={onOpenChange}>
      <CollapsibleTrigger asChild>
        <Button type="button" variant="ghost" size="sm" className="group max-w-full justify-start whitespace-normal">
          <ChevronDownIcon aria-hidden className="size-4 shrink-0 transition-transform group-data-[state=open]:rotate-180" />
          {title}
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent forceMount={keepMounted ? true : undefined} className={cn('min-w-0 pt-2', keepMounted && 'data-[state=closed]:hidden')}>
        {children}
      </CollapsibleContent>
    </Collapsible>
  );
}
