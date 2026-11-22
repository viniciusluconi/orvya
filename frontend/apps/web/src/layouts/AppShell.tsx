import { ThemeToggle } from '@/components/ThemeToggle';
import { sessionContext } from '@/lib/sessionContext';
import { siteUrl } from '@/lib/siteLinks';
import { RecoveryBoundary } from '@/components/RecoveryBoundary';
import { useGlobalNotice } from '@/components/GlobalNoticeBanner';
import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  BellIcon, BookOpen, BriefcaseIcon, CheckIcon, ChevronDownIcon,
  CreditCardIcon, SearchIcon, InfoIcon, LifeBuoyIcon, LockIcon, LogOutIcon,
  MessageSquareTextIcon, ShieldIcon, UserIcon,
} from '@orvya/ui/icons';
import { Banner, Button, COMPACT_HEADER_LOGO_WIDTH, Counter, Icon, IconButton, HEADER_LOGO_OFFSET, Logo, LogoSymbol, PageLoading, draftRegistry, useConfirm, useToast } from '@orvya/ui';
import { useQuery } from '@tanstack/react-query';
import { BackgroundJobsHost } from '@/components/BackgroundJobsHost';
import { cn } from '@orvya/ui/lib/utils';
import { ACTIVITY_TYPES } from '@orvya/shared';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@orvya/ui/shadcn/collapsible';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger,
} from '@orvya/ui/shadcn/dropdown-menu';
import { sidebarNavigationItemClass, useSidebar, SidebarGroup, SidebarInset, SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarMenuSub, SidebarMenuSubButton, SidebarMenuSubItem } from '@orvya/ui/shadcn/sidebar';
import { Tooltip, TooltipContent, TooltipTrigger } from '@orvya/ui/shadcn/tooltip';
import { HeaderSearch, useMobileHeaderSearch } from '@/components/HeaderSearch';
import { useAlertCounts } from '@/modules/alerts/useAlertCounts';
import { NOTIFICATIONS_PANEL_ID, NotificationsPanel } from '@/modules/alerts/NotificationsPanel';
import { useHearingSuggestionAction } from '@/modules/alerts/HearingSuggestions';
import { useFolderCounts, useOdsignEnabled } from '@/modules/odsign/api';
import { useSearchActivity, type SearchActivity } from '@/modules/lawsuitSearch/api';
import { useLiveEvents } from '@/modules/alerts/live';
import { NavigationBreadcrumb } from '@/components/NavigationBreadcrumb';
import { api, errorMessage } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { useMe, usePerms, useRefreshMe, useSignOut } from '@/lib/auth';
import { useQuickAdd } from '@/app/quickAdd';
import { ShellMenuTrigger, ShellProvider, ShellSidebar } from './ShellSidebar';
import { ShellProfileButton, ShellVersion } from './ShellUser';
import { OfficePlanCard } from './PlanCard';
import { APP_NAV_ICONS, navIcon } from './navIcons';
import { CompletionPromptProvider } from '../modules/activities/ActivityCompletion';

const loadComments = () => import('../modules/activities/CommentsPanel');
const CommentsPanel = lazy(loadComments);
const ActivityOverlayHost = lazy(() => import('../modules/activities/ActivityOverlay'));
const EntryOverlayHost = lazy(() => import('../modules/financial/EntryOverlay'));
const WelcomeOabHost = lazy(() => import('../modules/onboarding/WelcomeOabHost'));
const OnboardingHost = lazy(() => import('../modules/onboarding/OnboardingHost'));

interface NavItem {
  to: string;
  label: string;
  icon?: ReactNode;
  info?: string;
  hidden?: boolean;
  /** Contador à direita (itens a tratar). */
  count?: number;
  countLabel?: string;
  children?: NavItem[];
  /** Subcaminho que tem item próprio no menu e não deve destacar este. */
  exclude?: string;
  /** Caminho que destaca o item (padrão: o de `to`, sem a consulta). */
  match?: string;
  /** Classes somadas às do botão (ex.: as cores da marca no item do ODSign). */
  className?: string;
}

function SearchResultsIcon() {
  return (
    <svg data-slot="search-results-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M6.5 19a5 5 0 0 1-.7-9.95 6.5 6.5 0 0 1 12.5-.53A5.25 5.25 0 0 1 17.5 19Z"
        fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
      <path d="M11 8.25a.5.5 0 0 1 .5-.5h1a.5.5 0 0 1 .5.5v4h2.05a.45.45 0 0 1 .33.76l-3.05 3.25a.45.45 0 0 1-.66 0l-3.05-3.25a.45.45 0 0 1 .33-.76H11Z"
        fill="currentColor" />
    </svg>
  );
}

/**
 * Indicador de Resultados de buscas: azul pulsando com buscas em andamento; entre as concluídas nas últimas 24 horas,
 * verde (encontradas), amarelo (encontradas e com falhas) e vermelho (com falha). A situação também vai no nome do botão.
 */
const SEARCH_ACTIVITY: Record<NonNullable<SearchActivity>, { dot: string; label: string }> = {
  running: { dot: 'bg-primary-action', label: 'buscas em andamento' },
  found: { dot: 'bg-success', label: 'processos encontrados' },
  partial: { dot: 'bg-warning', label: 'processos encontrados e buscas com falha' },
  failed: { dot: 'bg-destructive', label: 'buscas com falha' },
};

function MainNavigation() {
  const perms = usePerms();
  useLiveEvents();
  const loc = useLocation();
  const [expandedGroup, setExpandedGroup] = useState<string | null>(null);
  // Publicações recebidas a tratar: a mesma consulta da página (o contador muda junto com ela).
  const publicationCounts = useQuery({
    queryKey: ['publications', 'counts'],
    queryFn: ({ signal }) => api.get<{ RECEIVED: number }>('/publications/counts', undefined, { signal }),
    enabled: perms.feature('publications') && perms.can('publications.access'),
    refetchInterval: 5 * 60_000,
  });
  const odsignEnabled = useOdsignEnabled();
  const odsignCounts = useFolderCounts(odsignEnabled);
  // Assinaturas eletrônicas (pela conta ODSign do escritório), logo abaixo da Área de trabalho, com o ícone e as cores dos
  // demais itens. O contador são os envelopes concluídos, recusados, anulados ou expirados que a pessoa ainda não abriu
  // (some ao abrir cada um); uma API anterior não envia `unseen`, e então segue "Ação necessária" (à espera do usuário do
  // token).
  const odsignUnseen = odsignCounts.data?.unseen;
  const odsign: NavItem = {
    to: '/app/odsign', label: 'Assinaturas eletrônicas', icon: <Icon name={APP_NAV_ICONS.signatures} />, hidden: !odsignEnabled,
    ...(odsignUnseen === undefined
      ? { count: odsignCounts.data?.action, countLabel: 'aguardando assinatura' }
      : { count: odsignUnseen, countLabel: odsignUnseen === 1 ? 'envelope com novidade' : 'envelopes com novidade' }),
  };
  const items: NavItem[] = [
    { to: '/app/workspace', label: 'Área de trabalho', icon: <Icon name={APP_NAV_ICONS.workspace} /> },
    odsign,
    { to: '/app/crm', label: 'CRM', icon: <Icon name={APP_NAV_ICONS.crm} />, hidden: !perms.feature('kanban') },
    // Item simples: abre a agenda em lista e fica ativo em qualquer visão da agenda.
    { to: '/app/calendar?view=list', label: 'Agenda', icon: <Icon name={APP_NAV_ICONS.calendar} /> },
    { to: '/app/contacts', label: 'Contatos', icon: <Icon name={APP_NAV_ICONS.contacts} /> },
    { to: '/app/consultations', label: 'Atendimentos', icon: <Icon name={APP_NAV_ICONS.consultations} /> },
    { to: '/app/matters', label: 'Processos', icon: <Icon name={APP_NAV_ICONS.matters} /> },
    { to: perms.can('financial.access') ? '/app/financial/entries' : '/app/financial/honoraries', label: 'Financeiro', icon: <Icon name={APP_NAV_ICONS.financial} />, hidden: !perms.can('financial.access') && !perms.can('honoraries.access'), match: '/app/financial' },
    { to: '/app/charges', label: 'Cobranças', icon: <Icon name={APP_NAV_ICONS.charges} />, hidden: !perms.can('financial.access') },
    { to: '/app/calculos', label: 'Cálculos', icon: <Icon name={APP_NAV_ICONS.calculations} /> },
    { to: '/app/documents', label: 'Documentos', icon: <Icon name={APP_NAV_ICONS.documents} /> },
    { to: '/app/publications', label: 'Publicações', icon: <Icon name={APP_NAV_ICONS.publications} />, hidden: !perms.feature('publications'), count: publicationCounts.data?.RECEIVED },
  ];
  const secondary: NavItem[] = [
    // Relatórios com o gráfico, e não o documento: Documentos já usa a folha, e os dois ficam lado a lado no menu.
    { to: '/app/reports', label: 'Relatórios', icon: <Icon name={APP_NAV_ICONS.reports} /> },
    { to: '/app/config', label: 'Configurações', icon: <Icon name={APP_NAV_ICONS.settings} />, hidden: !perms.can('admin.access') },
  ];
  const isActive = (i: NavItem, child = false) => {
    const [to, search] = i.to.split('?');
    const path = i.match ?? to;
    if (!(loc.pathname === path || loc.pathname.startsWith(`${path}/`)) || (i.exclude && loc.pathname.startsWith(i.exclude))) return false;
    // A visão na consulta (`?view=`) só distingue subitens; o item simples vale para todas.
    const view = child ? new URLSearchParams(search).get('view') : null;
    return !view || view === (new URLSearchParams(loc.search).get('view') ?? 'week');
  };
  const renderGroup = (i: NavItem) => {
    const children = i.children!.filter((child) => !child.hidden);
    if (!children.length) return null;
    const active = isActive(i) || children.some((child) => isActive(child, true));
    return (
      <Collapsible key={i.to} asChild open={expandedGroup === i.to} onOpenChange={(open) => setExpandedGroup(open ? i.to : null)} className="group/nav-section">
        <SidebarMenuItem>
          <CollapsibleTrigger asChild>
            <SidebarMenuButton tooltip={i.label} className={sidebarNavigationItemClass} isActive={active}>
              {navIcon(i.icon)}
              <span className="min-w-0 flex-1 truncate text-sm">{i.label}</span>
              <ChevronDownIcon className="ml-auto group-data-[collapsible=icon]:hidden" />
            </SidebarMenuButton>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <SidebarMenuSub className="mx-0 translate-x-0 border-l-0 px-0">
              {children.map((child) => (
                <SidebarMenuSubItem key={child.to}>
                  <SidebarMenuSubButton asChild className="h-auto translate-x-0 rounded-sm py-2 pl-10.5 text-sm font-normal hover:bg-sidebar-accent" isActive={isActive(child, true)}>
                    <NavLink to={child.to} className={() => undefined} aria-current={isActive(child, true) ? 'page' : 'false'}>
                      <span>{child.label}</span>
                    </NavLink>
                  </SidebarMenuSubButton>
                </SidebarMenuSubItem>
              ))}
            </SidebarMenuSub>
          </CollapsibleContent>
        </SidebarMenuItem>
      </Collapsible>
    );
  };
  const render = (i: NavItem) =>
    i.hidden ? null : i.children ? renderGroup(i) : (
      <SidebarMenuItem key={i.to}>
        <SidebarMenuButton tooltip={i.label} asChild className={cn(sidebarNavigationItemClass, i.className)} isActive={isActive(i)}>
          <NavLink to={i.to} aria-current={isActive(i) ? 'page' : 'false'}>
            {navIcon(i.icon)}
            <span className="min-w-0 flex-1 truncate text-sm">{i.label}</span>
            {!!i.count && (
              <span className="ml-auto shrink-0 group-data-[collapsible=icon]:hidden">
                <Counter value={i.count} tone="danger" />
                <span className="sr-only"> {i.countLabel ?? 'a tratar'}</span>
              </span>
            )}
            {/* Recuado, o contador vira um selo sobre o ícone, como o do sino no cabeçalho, em vez de sumir. */}
            {!!i.count && (
              <span data-slot="nav-badge" className="pointer-events-none absolute top-0.5 right-0.5 hidden group-data-[collapsible=icon]:block">
                <Counter value={i.count} tone="danger" />
                <span className="sr-only"> {i.countLabel ?? 'a tratar'}</span>
              </span>
            )}
            {i.info && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span data-slot="nav-info" className="flex shrink-0 [&>:is(svg,[data-symbol])]:size-4">
                    <InfoIcon aria-hidden />
                    <span className="sr-only"> {i.info}</span>
                  </span>
                </TooltipTrigger>
                <TooltipContent side="right" className="max-w-64">{i.info}</TooltipContent>
              </Tooltip>
            )}
          </NavLink>
        </SidebarMenuButton>
      </SidebarMenuItem>
    );
  return (
    <ShellSidebar id="main-navigation" label="Menu principal" notice={<OfficePlanCard />} footer={<AppSidebarVersion />}>
      <SidebarGroup className="px-2 py-0">
        <SidebarMenu className="gap-0.5">{[...items, ...secondary].map(render)}</SidebarMenu>
      </SidebarGroup>
    </ShellSidebar>
  );
}

function Header() {
  const { open: sidebarOpen, isMobile } = useSidebar();
  const me = useMe();
  const perms = usePerms();
  const searchActivityState = useSearchActivity(perms.feature('lawsuitSearch'));
  const location = useLocation();
  const navigate = useNavigate();
  const quickAdd = useQuickAdd();
  const toast = useToast();
  const refresh = useRefreshMe();
  const [comments, setComments] = useState(false);
  const commentsBtn = useRef<HTMLButtonElement>(null);
  const unread = useAlertCounts().data?.unread ?? 0;
  // Sino: abre o painel de notificações à direita (a página completa fica no rodapé dele).
  const bell = useRef<HTMLButtonElement>(null);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const hearing = useHearingSuggestionAction();
  const closeNotifications = useCallback((opts?: { restoreFocus?: boolean }) => {
    setNotificationsOpen(false);
    if (opts?.restoreFocus) bell.current?.focus();
  }, []);
  useEffect(() => {
    setNotificationsOpen(false);
  }, [location.pathname]);
  const signOut = useSignOut();
  const confirm = useConfirm();
  const mobileSearch = useMobileHeaderSearch();
  const displayName = me.user.nickname || me.user.name;
  const switchTenant = async (tenantId: string) => {
    if (!(await draftRegistry.requestExit(confirm))) return;
    const id = toast.loading('Trocando de escritório…');
    try {
      await api.post('/auth/switch-tenant', { tenantId });
      sessionContext.approveTransition();
      draftRegistry.discardAll();
      await refresh();
      navigate('/app/workspace');
      toast.success('Escritório alterado.', { id });
    } catch (e) {
      toast.error(errorMessage(e), { id });
    }
  };
  const addItems = (
    <>
      <DropdownMenuGroup aria-label="Processos e atendimentos">
        <DropdownMenuItem onSelect={() => quickAdd('MATTER')}>Processo manual</DropdownMenuItem>
        {perms.feature('lawsuitSearch') && <DropdownMenuItem onSelect={() => quickAdd('LAWSUIT_SEARCH')}>Processo busca automática</DropdownMenuItem>}
        <DropdownMenuItem onSelect={() => quickAdd('CONSULTATION')}>Atendimento</DropdownMenuItem>
      </DropdownMenuGroup>
      {ACTIVITY_TYPES.some((type) => perms.canCreateActivity(type)) && <>
        <DropdownMenuSeparator />
        <DropdownMenuGroup aria-label="Atividades">
          {perms.canCreateActivity('TASK') && <DropdownMenuItem onSelect={() => quickAdd('TASK')}>Tarefa</DropdownMenuItem>}
          {perms.canCreateActivity('EVENT') && <DropdownMenuItem onSelect={() => quickAdd('EVENT')}>Evento</DropdownMenuItem>}
          {perms.canCreateActivity('DEADLINE') && <DropdownMenuItem onSelect={() => quickAdd('DEADLINE')}>Prazo</DropdownMenuItem>}
          {perms.canCreateActivity('HEARING') && <DropdownMenuItem onSelect={() => quickAdd('HEARING')}>Audiência</DropdownMenuItem>}
        </DropdownMenuGroup>
      </>}
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={() => quickAdd('CONTACT')}>Contato</DropdownMenuItem>
    </>
  );
  return (
    <header className={cn("fixed inset-x-0 top-(--shell-top-offset) z-40 flex h-(--shell-header-h) items-center gap-3 max-[400px]:gap-2 border-b border-border bg-background px-4 md:px-6 lg:left-(--shell-sidebar-width) lg:gap-6")}>
      <div className={cn("flex shrink-0 items-center gap-2", sidebarOpen && "lg:hidden")}>
        <ShellMenuTrigger controls="main-navigation" />
        <NavLink to="/app/workspace" data-slot="logo-link" className={cn("flex h-9 w-9 shrink-0 items-center justify-center md:w-24", !isMobile && HEADER_LOGO_OFFSET)} aria-label="Orvya — Área de trabalho">
          {isMobile ? <LogoSymbol size={28} /> : <Logo width={COMPACT_HEADER_LOGO_WIDTH} />}
        </NavLink>
      </div>
      <div className="hidden min-w-0 flex-1 justify-start md:flex">
        <HeaderSearch key={me.tenant?.id} className="relative" />
      </div>
      {/* Dias do teste grátis e o Contratar (ou a assinatura que pede ação) ficam no card do fim do menu (OfficePlanCard). */}
      <div className="ml-auto flex shrink-0 items-center gap-x-0">
        <IconButton label="Pesquisar no escritório" className="md:hidden" aria-haspopup="dialog" onClick={mobileSearch.show}><SearchIcon /></IconButton>
        <ThemeToggle className="max-md:hidden" />
        {perms.feature('lawsuitSearch') && (
          <IconButton size="icon-sm" label={searchActivityState ? `Resultados de buscas · ${SEARCH_ACTIVITY[searchActivityState].label}` : 'Resultados de buscas'} className="relative max-md:hidden hover:bg-action-hover!" onClick={() => navigate('/app/lawsuit-search/results')}>
            <SearchResultsIcon />
            {searchActivityState && (
              <span aria-hidden data-slot="search-activity" data-state={searchActivityState} className="pointer-events-none absolute top-1 right-1 flex size-2.5">
                {/* Em andamento: dois halos defasados e o ponto pulsando, para chamar a atenção. */}
                {searchActivityState === 'running' && (
                  <>
                    <span className="absolute -inset-1 inline-flex animate-ping rounded-full bg-primary-action motion-reduce:animate-none" />
                    <span className="absolute -inset-0.5 inline-flex animate-ping rounded-full bg-primary-action opacity-60 [animation-delay:500ms] motion-reduce:animate-none" />
                  </>
                )}
                <span className={cn('relative inline-flex size-2.5 rounded-full ring-2 ring-background', SEARCH_ACTIVITY[searchActivityState].dot, searchActivityState === 'running' && 'animate-pulse motion-reduce:animate-none')} />
              </span>
            )}
          </IconButton>
        )}
        <IconButton
          ref={bell}
          size="icon-sm"
          label="Notificações"
          aria-label={unread ? `Notificações ${unread} ${unread === 1 ? 'não lida' : 'não lidas'}` : 'Notificações'}
          aria-current={location.pathname.startsWith('/app/alerts') ? 'page' : undefined}
          aria-haspopup="dialog"
          aria-expanded={notificationsOpen}
          aria-controls={notificationsOpen ? NOTIFICATIONS_PANEL_ID : undefined}
          // Padrão do botão de notificações do Efí, nas cores do Orvya: 38 × 38 px (a altura dos controles), circular, borda transparente que
          // aparece no foco, fundo de hover/foco/aberto e transição de 400 ms; sino de 20 px e, havendo não lidas, a
          // bolinha de 14 px em Azul Orvya com contorno no fundo do cabeçalho (o total fica no nome acessível).
          className={cn(
            'relative max-md:hidden size-9.5 rounded-full border-[1.5px] border-transparent transition-[background-color,border-color] duration-400 ease-out motion-reduce:transition-none hover:bg-action-hover! focus-visible:border-border focus-visible:bg-action-hover focus-visible:ring-0 [&_:is(svg,[data-symbol])]:size-5!',
            notificationsOpen && 'bg-action-hover',
          )}
          onClick={() => setNotificationsOpen((v) => !v)}
        >
          <BellIcon />
          {unread > 0 && <span aria-hidden data-slot="notifications-dot" className="pointer-events-none absolute top-0.5 right-1 size-3.5 rounded-full border-[1.5px] border-background bg-primary" />}
        </IconButton>
        <IconButton ref={commentsBtn} label="Comentários" className="hidden" aria-expanded={comments} onPointerEnter={() => void loadComments()} onFocus={() => void loadComments()} onClick={() => setComments((c) => !c)}>
          <MessageSquareTextIcon />
        </IconButton>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="default" className="max-md:hidden group/add-header mr-3 ml-2! shrink-0 rounded-full px-5 [--button-primary:var(--identity-deep)] [--button-primary-hover:var(--identity-primary-hover)] [--button-primary-active:var(--identity-primary-active)]" aria-label="Adicionar" title={perms.readOnly ? 'Escritório em modo somente leitura' : 'Adicionar'} disabled={perms.readOnly}>
              <span>Adicionar</span>
              <ChevronDownIcon className="max-md:hidden" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {addItems}
          </DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            {/* Nome vindo do conteúdo, sem aria-label (WCAG 2.5.3): as iniciais são só decorativas. */}
            <ShellProfileButton name={me.user.name} label={displayName} photo={me.user.hasPhoto ? '/api/v1/me/photo' : undefined} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-56">
            {isMobile && <>
              <DropdownMenuSub>
                <DropdownMenuSubTrigger disabled={perms.readOnly}>Adicionar</DropdownMenuSubTrigger>
                <DropdownMenuSubContent>{addItems}</DropdownMenuSubContent>
              </DropdownMenuSub>
              <DropdownMenuItem onSelect={() => navigate('/app/alerts')}><BellIcon />Notificações {unread > 0 && <Counter value={unread} />}</DropdownMenuItem>
              {perms.feature('lawsuitSearch') && <DropdownMenuItem onSelect={() => navigate('/app/lawsuit-search/results')}><SearchResultsIcon />Resultados de buscas</DropdownMenuItem>}
              <DropdownMenuSeparator />
            </>}
            <DropdownMenuItem onSelect={() => navigate('/app/profile')}><UserIcon />Meu perfil</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => navigate('/app/profile/security')}><LockIcon />Segurança</DropdownMenuItem>
            {perms.can('plan.manage') && <DropdownMenuItem onSelect={() => navigate('/app/plan')}><CreditCardIcon />Plano de uso</DropdownMenuItem>}
            <DropdownMenuItem onSelect={() => navigate('/app/support')}><LifeBuoyIcon />Suporte</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => window.open(siteUrl('/ajuda'), '_blank', 'noopener,noreferrer')}><BookOpen />Central de ajuda</DropdownMenuItem>
            {me.user.platformRole !== 'NONE' && !me.impersonation && <DropdownMenuItem onSelect={() => navigate('/superadmin')}><ShieldIcon />Painel Super Admin</DropdownMenuItem>}
            {me.memberships.length > 1 && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuGroup>
                  <DropdownMenuLabel className="">Trocar escritório</DropdownMenuLabel>
                  {me.memberships.map((m) => (
                    <DropdownMenuItem key={m.tenantId} disabled={m.tenantId === me.tenant?.id} onSelect={() => void switchTenant(m.tenantId)}>
                      {m.tenantId === me.tenant?.id ? <CheckIcon /> : <BriefcaseIcon />}
                      {m.tenantName}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuGroup>
              </>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={async () => {
                if (!(await draftRegistry.requestExit(confirm))) return;
                try {
                  await signOut();
                  navigate('/login');
                } catch (error) { toast.error(errorMessage(error)); }
              }}
            >
              <LogOutIcon />Sair
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

      </div>
      {mobileSearch.dialog}
      <Suspense fallback={null}>
        {comments && <CommentsPanel anchor={commentsBtn} onClose={() => setComments(false)} />}
      </Suspense>
      <NotificationsPanel
        open={notificationsOpen}
        onClose={closeNotifications}
        anchor={bell}
        onHearingSuggestion={(alert, suggestion) => {
          closeNotifications();
          hearing.open(alert, suggestion);
        }}
      />
      {hearing.element}
    </header>
  );
}

function TopBanners() {
  const confirm = useConfirm();
  const me = useMe();
  const navigate = useNavigate();
  const refresh = useRefreshMe();
  const toast = useToast();
  return (
    <>
      {me.impersonation && (
        <Banner
          tone="warning"
          className="mb-4"
          title={`Você está acessando "${me.tenant?.name}" como Super Admin${me.impersonation.mode === 'READ_ONLY' ? ' (somente leitura)' : ''}`}
          action={<Button
            size="sm"
            onClick={async () => {
              if (!(await draftRegistry.requestExit(confirm))) return;
              const id = toast.loading('Encerrando o acesso ao escritório…');
              try {
                const r = await api.post<{ redirectTo?: string } | undefined>('/superadmin/impersonation/end');
                sessionContext.approveTransition();
                draftRegistry.discardAll();
                await refresh();
                navigate(r?.redirectTo ?? '/superadmin/accounts');
                toast.success('Acesso encerrado. Você voltou ao painel.', { id });
              } catch (e) {
                toast.error(errorMessage(e), { id });
              }
            }}
          >
            Voltar ao painel
          </Button>}
        >
          Todas as ações são registradas na auditoria. Sessão expira em {dateTime(me.impersonation.endsAt)}.
        </Banner>
      )}
      {me.tenant?.readOnly && !me.impersonation && (
        <Banner
          tone="warning"
          className="mb-4"
          title="Escritório em modo somente leitura"
          action={<Button size="sm" onClick={() => navigate('/app/plan')}>Regularizar assinatura</Button>}
        >
          {me.tenant.status === 'TRIAL' ? 'O período de teste terminou. Contrate um plano para continuar usando o Orvya.' : 'A assinatura está suspensa ou cancelada. Regularize o pagamento para voltar a editar.'}
        </Banner>
      )}
    </>
  );
}

export function AppShell() {
  const notice = useGlobalNotice();
  return (
    <ShellProvider headerHeight="var(--size-header-h)" topOffset={notice.height}><CompletionPromptProvider>
      <a className="skip-link" href="#conteudo">Pular para o conteúdo</a>
      {notice.banner}
      <Header />
      <div className="flex flex-1 pt-[calc(var(--shell-header-h)+var(--shell-top-offset))]">
        <MainNavigation />
        <SidebarInset id="conteudo" className="min-w-0 p-4 md:p-6">
          <div className="flex min-w-0 flex-1 flex-col">
            <TopBanners />
            <NavigationBreadcrumb />
            <div data-page-content className="has-[>[data-slot=loading]]:flex has-[>[data-slot=loading]]:flex-1 has-[>[data-slot=loading]]:items-center has-[>[data-slot=loading]]:justify-center">
              <RecoveryBoundary><Suspense fallback={<PageLoading />}><Outlet /></Suspense></RecoveryBoundary>
            </div>
          </div>
        </SidebarInset>
      </div>
      <BackgroundJobsHost />
      <Suspense fallback={null}>
        <ActivityOverlayHost />
        <EntryOverlayHost />
        <OnboardingHost />
        <WelcomeOabHost />
      </Suspense>
    </CompletionPromptProvider></ShellProvider>
  );
}

/** Versão definida no Super Admin, ancorada no rodapé da navegação lateral (a mesma do painel). */
function AppSidebarVersion() {
  return <ShellVersion version={useMe().appVersion} />;
}
