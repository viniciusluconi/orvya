import { ThemeToggle } from '@/components/ThemeToggle';
import { HEADER_ICON_BUTTON, HEADER_ICON_GLYPH, HEADER_ICON_LOOK } from './headerIconButton';
import {
  CaptainAssistantProvider,
  CaptainSideDock,
  useCaptainAssistant,
} from '@/modules/captain/assistant/CaptainAssistant';
import { setPillHidden, usePillHidden } from '@/modules/captain/assistant/pillPrefs';
import { CaptainHomePill } from '@/modules/captain/assistant/CaptainHomePill';
import { CaptainCreditsBadge } from '@/modules/captain/CaptainCreditsBadge';
import { AddActionButton } from '@/components/AddButton';
import { sessionContext } from '@/lib/sessionContext';
import { siteUrl } from '@/lib/siteLinks';
import { supportChat, useSupportChat, useSupportChatState } from '@/lib/supportChat';
import { RecoveryBoundary } from '@/components/RecoveryBoundary';
import { useGlobalNotice } from '@/components/GlobalNoticeBanner';
import { lazy, Suspense, useCallback, useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  BellIcon,
  BookOpen,
  BriefcaseIcon,
  CheckIcon,
  ChevronDownIcon,
  CreditCardIcon,
  EyeIcon,
  Inbox,
  SearchIcon,
  SupportIcon,
  LogOutIcon,
  MessagesSquare,
  ShieldIcon,
  UserIcon,
} from '@orvya/ui/icons';
import {
  Banner,
  Button,
  COMPACT_HEADER_LOGO_WIDTH,
  CORNER_COUNTER,
  Counter,
  Icon,
  IconButton,
  HEADER_LOGO_OFFSET,
  Logo,
  LogoSymbol,
  PageLoading,
  draftRegistry,
  useConfirm,
  useToast,
} from '@orvya/ui';
import { useQuery } from '@tanstack/react-query';
import { BackgroundJobsHost } from '@/components/BackgroundJobsHost';
import { cn } from '@orvya/ui/lib/utils';
import { ACTIVITY_TYPES } from '@orvya/shared';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@orvya/ui/shadcn/collapsible';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@orvya/ui/shadcn/dropdown-menu';
import {
  sidebarNavigationItemClass,
  useSidebar,
  SidebarGroup,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
} from '@orvya/ui/shadcn/sidebar';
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
import { useAmbientQuickAdd } from '@/app/quickAddContext';
import { ShellMenuTrigger, ShellNavCount, ShellProvider, ShellSidebar } from './ShellSidebar';
import { ShellProfileButton } from './ShellUser';
import { OfficeNotices, TrialHeaderNotice } from './PlanCard';
import { APP_NAV_ICONS } from './navIcons';
import { CompletionPromptProvider } from '../modules/activities/ActivityCompletion';

/** Atendimento da plataforma (Libredesk), no menu de perfil dos Super Admins. */
const ATENDE_URL = 'https://atende.orvya.net';

const ActivityOverlayHost = lazy(() => import('../modules/activities/ActivityOverlay'));
const EntryOverlayHost = lazy(() => import('../modules/financial/EntryOverlay'));
const WelcomeOabHost = lazy(() => import('../modules/onboarding/WelcomeOabHost'));
const PhoneHost = lazy(() => import('../modules/onboarding/PhoneHost'));

interface NavItem {
  to: string;
  label: string;
  icon?: ReactNode;
  hidden?: boolean;
  /** Contador à direita (itens a tratar). */
  count?: number;
  countLabel?: string;
  /** Ponto de situação das buscas de processos (só no Monitor de buscas). */
  children?: NavItem[];
  /** Subcaminho que tem item próprio no menu e não deve destacar este. */
  exclude?: string;
  /** Caminho que destaca o item (padrão: o de `to`, sem a consulta). */
  match?: string | string[];
  /** Classes somadas às do rótulo (ex.: o degradê do Assistente). */
  labelClassName?: string;
  /** Classes somadas às do botão (ex.: as cores da marca no item do ODSign). */
  className?: string;
  /** Clique no item (ex.: o Assistente abre no modo escolhido em vez de ir para a tela cheia). */
  onClick?: (e: MouseEvent<HTMLAnchorElement>) => void;
}

/**
 * Ponto de situação do Monitor de buscas: azul pulsando com buscas em andamento; entre as concluídas nas últimas 24
 * horas, verde (encontradas), amarelo (encontradas e com falhas) e vermelho (com falha). Fica logo depois do rótulo no
 * menu expandido e sobre o ícone no recuado, como o contador; a situação vai também no nome do item.
 */
const SEARCH_ACTIVITY: Record<NonNullable<SearchActivity>, { dot: string; label: string }> = {
  running: { dot: 'bg-primary-action', label: 'buscas em andamento' },
  found: { dot: 'bg-success', label: 'processos encontrados' },
  partial: { dot: 'bg-warning', label: 'processos encontrados e buscas com falha' },
  failed: { dot: 'bg-destructive', label: 'buscas com falha' },
};

function ActivityDot({ state, className }: { state: NonNullable<SearchActivity>; className?: string }) {
  return (
    <span
      aria-hidden
      data-slot="search-activity"
      data-state={state}
      className={cn('pointer-events-none relative flex size-2.5 shrink-0', className)}
    >
      {/* Em andamento: dois halos defasados e o ponto pulsando, para chamar a atenção. */}
      {state === 'running' && (
        <>
          <span className="absolute -inset-1 inline-flex animate-ping rounded-full bg-primary-action motion-reduce:animate-none" />
          <span className="absolute -inset-0.5 inline-flex animate-ping rounded-full bg-primary-action opacity-60 [animation-delay:500ms] motion-reduce:animate-none" />
        </>
      )}
      <span
        className={cn(
          'relative inline-flex size-2.5 rounded-full ring-2 ring-sidebar',
          SEARCH_ACTIVITY[state].dot,
          state === 'running' && 'animate-pulse motion-reduce:animate-none',
        )}
      />
    </span>
  );
}

/**
 * "Monitor de buscas" na barra superior (desde 09/12/2026; antes, um item do menu lateral): botão só de ícone no mesmo
 * desenho do sino, com o ponto de atividade das buscas no canto, como o contador de não lidas. Some quando o
 * escritório não tem o recurso.
 */
function SearchMonitorButton({ className }: { className?: string }) {
  const perms = usePerms();
  const enabled = perms.feature('lawsuitSearch');
  const activity = useSearchActivity(enabled);
  const { pathname } = useLocation();
  if (!enabled) return null;
  const here = pathname.startsWith('/app/lawsuit-search');
  return (
    <IconButton
      asChild
      label="Monitor de buscas"
      aria-label={activity ? `Monitor de buscas · ${SEARCH_ACTIVITY[activity].label}` : 'Monitor de buscas'}
      className={cn('relative', HEADER_ICON_LOOK, HEADER_ICON_GLYPH, here && 'bg-action-hover', className)}
    >
      <NavLink
        to="/app/lawsuit-search/results"
        aria-current={here ? 'page' : undefined}
        className="no-underline"
      >
        <Icon name={APP_NAV_ICONS.searches} aria-hidden />
        {activity && <ActivityDot state={activity} className="absolute! top-1.5 right-1.5 ring-background" />}
      </NavLink>
    </IconButton>
  );
}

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
  // Assinatura digital (pela conta ODSign do escritório), logo abaixo da Área de trabalho, com o ícone e as cores dos
  // demais itens. O contador são os envelopes concluídos, recusados, anulados ou expirados que a pessoa ainda não abriu
  // (some ao abrir cada um); uma API anterior não envia `unseen`, e então segue "Ação necessária" (à espera do usuário do
  // token).
  const odsignUnseen = odsignCounts.data?.unseen;
  const odsign: NavItem = {
    to: '/app/odsign',
    label: 'Assinatura digital',
    icon: <Icon name={APP_NAV_ICONS.signatures} />,
    hidden: !odsignEnabled,
    ...(odsignUnseen === undefined
      ? { count: odsignCounts.data?.action, countLabel: 'aguardando assinatura' }
      : {
          count: odsignUnseen,
          countLabel: odsignUnseen === 1 ? 'envelope com novidade' : 'envelopes com novidade',
        }),
  };
  const items: NavItem[] = [
    { to: '/app/workspace', label: 'Início', icon: <Icon name={APP_NAV_ICONS.workspace} /> },
    odsign,
    // Item simples: abre a agenda em lista e fica ativo em qualquer visão da agenda.
    { to: '/app/calendar?view=list', label: 'Agenda', icon: <Icon name={APP_NAV_ICONS.calendar} /> },
    { to: '/app/contacts', label: 'Contatos', icon: <Icon name={APP_NAV_ICONS.contacts} /> },
    { to: '/app/matters', label: 'Processos', icon: <Icon name={APP_NAV_ICONS.matters} /> },
    {
      to: perms.can('financial.access') ? '/app/financial/entries' : '/app/financial/honoraries',
      label: 'Financeiro',
      icon: <Icon name={APP_NAV_ICONS.financial} />,
      hidden: !perms.can('financial.access') && !(perms.can('honoraries.access') && perms.feature('billing')),
      match: '/app/financial',
    },
    {
      to: '/app/charges',
      label: 'Cobranças',
      icon: <Icon name={APP_NAV_ICONS.charges} />,
      hidden: !perms.can('financial.access'),
    },
    {
      to: '/app/calculos',
      label: 'Cálculos',
      hidden: !perms.feature('calculations'),
      icon: <Icon name={APP_NAV_ICONS.calculations} />,
    },
    { to: '/app/documents', label: 'Documentos', icon: <Icon name={APP_NAV_ICONS.documents} /> },
    {
      to: '/app/publications',
      label: 'Publicações',
      icon: <Icon name={APP_NAV_ICONS.publications} />,
      hidden: !perms.feature('publications'),
      count: publicationCounts.data?.RECEIVED,
    },
  ];
  const secondary: NavItem[] = [
    // Relatórios com o gráfico, e não o documento: Documentos já usa a folha, e os dois ficam lado a lado no menu.
    {
      to: '/app/reports',
      label: 'Relatórios',
      hidden: !perms.feature('reports'),
      icon: <Icon name={APP_NAV_ICONS.reports} />,
      match: ['/app/reports', '/app/dashboards'],
    },
    {
      to: '/app/config',
      label: 'Configurações',
      icon: <Icon name={APP_NAV_ICONS.settings} />,
      hidden: !perms.can('admin.access'),
    },
  ];
  const isActive = (i: NavItem, child = false) => {
    const [to, search] = i.to.split('?');
    const paths = Array.isArray(i.match) ? i.match : [i.match ?? to];
    if (
      !paths.some((path) => loc.pathname === path || loc.pathname.startsWith(`${path}/`)) ||
      (i.exclude && loc.pathname.startsWith(i.exclude))
    )
      return false;
    // A visão na consulta (`?view=`) só distingue subitens; o item simples vale para todas.
    const view = child ? new URLSearchParams(search).get('view') : null;
    return !view || view === (new URLSearchParams(loc.search).get('view') ?? 'week');
  };
  // Itens do menu principal com 38 px de altura (desde 09/12/2026; antes, 40 px), abertos ou recuados (o menu secundário
  // usa o mesmo item, sem ícone), e os rótulos em 15 px (desde 26/11/2026; os subitens seguem em 14 px), com 20 px de
  // espaço lateral (16 px até 29/11/2026; no menu recuado o botão centraliza o ícone, sem espaço lateral).
  // Itens de 36 px (17/12/2026, pedido do dono; no mesmo dia, 32 e depois 38 px; antes, 38 px).
  const navItemClass = cn(sidebarNavigationItemClass, 'h-9 px-3');
  const renderGroup = (i: NavItem) => {
    const children = i.children!.filter((child) => !child.hidden);
    if (!children.length) return null;
    const active = isActive(i) || children.some((child) => isActive(child, true));
    return (
      <Collapsible
        key={i.to}
        asChild
        open={expandedGroup === i.to}
        onOpenChange={(open) => setExpandedGroup(open ? i.to : null)}
        className="group/nav-section"
      >
        <SidebarMenuItem>
          <CollapsibleTrigger asChild>
            <SidebarMenuButton tooltip={i.label} className={navItemClass} isActive={active}>
              {i.icon}
              <span className="min-w-0 flex-1 truncate text-sm">{i.label}</span>
              <ChevronDownIcon className="ml-auto group-data-[collapsible=icon]:hidden" />
            </SidebarMenuButton>
          </CollapsibleTrigger>
          <CollapsibleContent>
            {/* Os subitens seguem a altura (38 px) e o espaço (1 px) dos itens de cima. */}
            <SidebarMenuSub className="mx-0 translate-x-0 gap-px border-l-0 px-0">
              {children.map((child) => (
                <SidebarMenuSubItem key={child.to}>
                  <SidebarMenuSubButton
                    asChild
                    className="h-8 translate-x-0 rounded-full py-0 pl-10.5 text-sm hover:bg-sidebar-accent aria-[current=page]:bg-sidebar-accent aria-[current=page]:text-sidebar-accent-foreground"
                    isActive={isActive(child, true)}
                  >
                    <NavLink
                      to={child.to}
                      className={() => undefined}
                      aria-current={isActive(child, true) ? 'page' : 'false'}
                    >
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
    i.hidden ? null : i.children ? (
      renderGroup(i)
    ) : (
      <SidebarMenuItem key={i.to}>
        <SidebarMenuButton
          tooltip={i.label}
          asChild
          className={cn(navItemClass, i.className)}
          isActive={isActive(i)}
        >
          <NavLink to={i.to} aria-current={isActive(i) ? 'page' : 'false'} onClick={i.onClick}>
            {i.icon}
            {/* Sem flex-1: o sinal das buscas fica logo depois do rótulo; o contador vai para a direita do item (ml-auto). */}
            <span className={cn('min-w-0 truncate text-sm', i.labelClassName)}>{i.label}</span>
            <ShellNavCount count={i.count} label={i.countLabel ?? 'a tratar'} />
          </NavLink>
        </SidebarMenuButton>
      </SidebarMenuItem>
    );
  return (
    <ShellSidebar id="main-navigation" label="Menu principal" className="px-1.5" notice={<OfficeNotices />}>
      {/* Itens a 8 px das bordas do menu (6 px da navegação + 2 px do grupo; 17/12/2026, antes 14 px). */}
      <SidebarGroup className="px-0.5 py-0">
        {/* 1 px entre os itens (desde 09/12/2026; antes, 2 px). */}
        <SidebarMenu className="gap-px">{[...items, ...secondary].map(render)}</SidebarMenu>
        {/* "Experimente o Assistente" saiu do menu em 17/12/2026, a pedido do dono: o Assistente abre pelo botão ao lado da
            pesquisa e pela pílula no rodapé das páginas. */}
      </SidebarGroup>
    </ShellSidebar>
  );
}

function Header() {
  const { open: sidebarOpen, isMobile } = useSidebar();
  const me = useMe();
  const perms = usePerms();
  const location = useLocation();
  const navigate = useNavigate();
  const quickAdd = useQuickAdd();
  const ambient = useAmbientQuickAdd().context;
  const pageContext = ambient?.matterId ? ambient : undefined;
  const toast = useToast();
  const assistant = useCaptainAssistant();
  const pillHidden = usePillHidden();
  const refresh = useRefreshMe();
  const unread = useAlertCounts().data?.unread ?? 0;
  useSupportChat(me.supportChat, me.user);
  const chat = useSupportChatState();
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
        {perms.feature('lawsuitSearch') && (
          <DropdownMenuItem onSelect={() => quickAdd('LAWSUIT_SEARCH')}>
            Processo busca automática
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={() => quickAdd('CONSULTATION', pageContext)}>
          Atendimento
        </DropdownMenuItem>
      </DropdownMenuGroup>
      {ACTIVITY_TYPES.some((type) => perms.canCreateActivity(type)) && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuGroup aria-label="Atividades">
            {perms.canCreateActivity('TASK') && (
              <DropdownMenuItem onSelect={() => quickAdd('TASK', pageContext)}>Tarefa</DropdownMenuItem>
            )}
            {perms.canCreateActivity('EVENT') && (
              <DropdownMenuItem onSelect={() => quickAdd('EVENT', pageContext)}>Evento</DropdownMenuItem>
            )}
            {perms.canCreateActivity('DEADLINE') && (
              <DropdownMenuItem onSelect={() => quickAdd('DEADLINE', pageContext)}>Prazo</DropdownMenuItem>
            )}
            {perms.canCreateActivity('HEARING') && (
              <DropdownMenuItem onSelect={() => quickAdd('HEARING', pageContext)}>Audiência</DropdownMenuItem>
            )}
            {pageContext && perms.canCreateActivity('RECORD') && (
              <DropdownMenuItem onSelect={() => quickAdd('RECORD', pageContext)}>Registro</DropdownMenuItem>
            )}
          </DropdownMenuGroup>
        </>
      )}
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={() => quickAdd('CONTACT')}>Contato</DropdownMenuItem>
    </>
  );
  return (
    <header
      data-app-header=""
      className={cn(
        'fixed inset-x-0 top-(--shell-top-offset) z-40 flex h-(--shell-header-h) items-center gap-3 max-[400px]:gap-2 border-b border-border bg-background px-4 md:px-6 lg:left-(--shell-sidebar-width) lg:gap-6',
      )}
    >
      <div className={cn('flex shrink-0 items-center gap-2', sidebarOpen && 'lg:hidden')}>
        <ShellMenuTrigger controls="main-navigation" />
        <NavLink
          to="/app/workspace"
          data-slot="logo-link"
          className={cn(
            'flex h-9 w-9 shrink-0 items-center justify-center md:w-24',
            !isMobile && HEADER_LOGO_OFFSET,
          )}
          aria-label="Orvya — Início"
        >
          {isMobile ? <LogoSymbol size={28} /> : <Logo width={COMPACT_HEADER_LOGO_WIDTH} />}
        </NavLink>
      </div>
      {/* A pesquisa e, ao lado dela, os créditos do Assistente e o teste grátis (a partir de 1280 px; abaixo disso ele volta ao card do menu). */}
      <div className="hidden min-w-0 flex-1 items-center justify-start gap-4 md:flex">
        <HeaderSearch key={me.tenant?.id} className="relative" />
        <div className="-ml-2 flex shrink-0 items-center">
          <CaptainCreditsBadge />
        </div>
        <TrialHeaderNotice className="max-xl:hidden" />
      </div>
      {/* Dias do teste grátis e o Contratar (ou a assinatura que pede ação) ficam no card do fim do menu (OfficeNotices), com o lembrete da OAB por cima. */}
      <div className="ml-auto flex shrink-0 items-center gap-x-0">
        {/* No celular a pesquisa é só um botão: os créditos ficam antes dele. */}
        <div className="flex md:hidden">
          <CaptainCreditsBadge />
        </div>
        <IconButton
          label="Pesquisar no escritório"
          className="md:hidden"
          aria-haspopup="dialog"
          onClick={mobileSearch.show}
        >
          <SearchIcon />
        </IconButton>
        <ThemeToggle className="max-md:hidden" />
        <SearchMonitorButton />
        <IconButton
          ref={bell}
          size="icon-sm"
          label="Notificações"
          aria-label={
            unread ? `Notificações ${unread} ${unread === 1 ? 'não lida' : 'não lidas'}` : 'Notificações'
          }
          aria-current={location.pathname.startsWith('/app/alerts') ? 'page' : undefined}
          aria-haspopup="dialog"
          aria-expanded={notificationsOpen}
          aria-controls={notificationsOpen ? NOTIFICATIONS_PANEL_ID : undefined}
          // Havendo não lidas, o mesmo contador dos dias do calendário da área de trabalho (CORNER_COUNTER: cheio, em
          // vermelho, 14 × 15 px, até 99+) no canto do botão; o total também fica no nome acessível.
          // Sino com 18 px de desenho (caixa de 22,5 px), como no desenho do dono de 25/11/2026.
          className={cn(
            'relative',
            HEADER_ICON_BUTTON,
            HEADER_ICON_GLYPH,
            notificationsOpen && 'bg-action-hover',
          )}
          onClick={() => setNotificationsOpen((v) => !v)}
        >
          <BellIcon />
          {unread > 0 && (
            <span
              aria-hidden
              data-slot="notifications-dot"
              className="pointer-events-none absolute -top-0.5 -right-0.5 z-10 flex"
            >
              <Counter value={unread} tone="danger" solid className={CORNER_COUNTER} />
            </span>
          )}
        </IconButton>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            {/* Ação principal do cabeçalho: o botão primário "Adicionar" com a seta do menu, o mesmo das páginas (AddActionButton,
                38 px, azul, texto de 12 px em caixa alta), a 8 px do sino e a 12 px da pessoa (desde 25/11/2026). Some no celular,
                onde as ações ficam no menu. */}
            <AddActionButton
              withText
              text="Adicionar"
              className="mr-3 ml-2 max-md:hidden"
              title={perms.readOnly ? 'Escritório em modo somente leitura' : undefined}
              disabled={perms.readOnly}
            />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">{addItems}</DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            {/* Nome completo visível ao lado da foto e vindo do conteúdo, sem aria-label (WCAG 2.5.3); as iniciais são só decorativas. */}
            <ShellProfileButton name={me.user.name} showName />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-56">
            {isMobile && (
              <>
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger disabled={perms.readOnly}>Adicionar</DropdownMenuSubTrigger>
                  <DropdownMenuSubContent>{addItems}</DropdownMenuSubContent>
                </DropdownMenuSub>
                <DropdownMenuItem onSelect={() => navigate('/app/alerts')}>
                  <BellIcon />
                  Notificações {unread > 0 && <Counter value={unread} />}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
              </>
            )}
            <DropdownMenuItem onSelect={() => navigate('/app/profile')}>
              <UserIcon />
              Meu perfil
            </DropdownMenuItem>
            {perms.can('plan.manage') && (
              <DropdownMenuItem onSelect={() => navigate('/app/plan')}>
                <CreditCardIcon />
                Plano de uso
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={() => navigate('/app/support')}>
              <SupportIcon />
              Suporte
            </DropdownMenuItem>
            {chat.available && (
              <DropdownMenuItem onSelect={() => supportChat.open()}>
                <MessagesSquare />
                Conversar com o suporte {chat.unread > 0 && <Counter value={chat.unread} />}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem
              onSelect={() => window.open(siteUrl('/ajuda'), '_blank', 'noopener,noreferrer')}
            >
              <BookOpen />
              Central de ajuda
            </DropdownMenuItem>
            {/* A barra do Assistente no rodapé foi ocultada pelo ⋮ dela: daqui ela volta. */}
            {assistant.available && pillHidden && (
              <DropdownMenuItem onSelect={() => setPillHidden(false)}>
                <EyeIcon />
                Mostrar barra do Assistente
              </DropdownMenuItem>
            )}
            {me.user.platformRole !== 'NONE' && !me.impersonation && (
              <DropdownMenuItem onSelect={() => navigate('/superadmin')}>
                <ShieldIcon />
                Console Admin
              </DropdownMenuItem>
            )}
            {/* Atendimento da plataforma (Libredesk), só para Super Admin: abre em outra aba. */}
            {me.user.platformRole === 'SUPER_ADMIN' && !me.impersonation && (
              <DropdownMenuItem onSelect={() => window.open(ATENDE_URL, '_blank', 'noopener,noreferrer')}>
                <Inbox />
                atende.orvya.net
              </DropdownMenuItem>
            )}
            {me.memberships.length > 1 && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuGroup>
                  {me.memberships.map((m) => (
                    <DropdownMenuItem
                      key={m.tenantId}
                      disabled={m.tenantId === me.tenant?.id}
                      onSelect={() => void switchTenant(m.tenantId)}
                    >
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
                } catch (error) {
                  toast.error(errorMessage(error));
                }
              }}
            >
              <LogOutIcon />
              Sair
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {mobileSearch.dialog}
      <Suspense fallback={null}></Suspense>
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
          action={
            <Button
              size="sm"
              onClick={async () => {
                if (!(await draftRegistry.requestExit(confirm))) return;
                const id = toast.loading('Encerrando o acesso ao escritório…');
                try {
                  const r = await api.post<{ redirectTo?: string } | undefined>(
                    '/superadmin/impersonation/end',
                  );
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
            </Button>
          }
        >
          Todas as ações são registradas na auditoria. Sessão expira em {dateTime(me.impersonation.endsAt)}.
        </Banner>
      )}
      {me.tenant?.readOnly && !me.impersonation && (
        <Banner
          tone="warning"
          className="mb-4"
          title="Escritório em modo somente leitura"
          action={
            <Button size="sm" onClick={() => navigate('/app/plan')}>
              Regularizar assinatura
            </Button>
          }
        >
          {me.tenant.status === 'TRIAL'
            ? 'O período de teste terminou. Contrate um plano para continuar usando o Orvya.'
            : 'A assinatura está suspensa ou cancelada. Regularize o pagamento para voltar a editar.'}
        </Banner>
      )}
    </>
  );
}

export function AppShell() {
  const notice = useGlobalNotice();
  return (
    <ShellProvider headerHeight="var(--size-header-h)" topOffset={notice.height}>
      <CompletionPromptProvider>
        <CaptainAssistantProvider>
        <a className="skip-link" href="#conteudo">
          Pular para o conteúdo
        </a>
        {notice.banner}
        <Header />
        {/* `data-shell-row`: com o Assistente acoplado (CaptainSideDock), a página vira um cartão com a mesma margem do chat
            (styles/captain-assistant.css). */}
        <div data-shell-row="" className="flex flex-1 pt-[calc(var(--shell-header-h)+var(--shell-top-offset))]">
          <MainNavigation />
          <CaptainSideDock />
          {/* Página de altura total (`data-full-bleed`, ex.: o chat do Assistente): sem o espaçamento das demais. */}
          <SidebarInset id="conteudo" className="min-w-0 p-4 md:p-6 has-[[data-full-bleed]]:p-0">
            <div className="flex min-w-0 flex-1 flex-col">
              <TopBanners />
              <NavigationBreadcrumb />
              <div
                data-page-content
                className="has-[>[data-slot=loading]]:flex has-[>[data-slot=loading]]:flex-1 has-[>[data-slot=loading]]:items-center has-[>[data-slot=loading]]:justify-center"
              >
                <RecoveryBoundary>
                  <Suspense fallback={<PageLoading />}>
                    <Outlet />
                  </Suspense>
                </RecoveryBoundary>
              </div>
              <CaptainHomePill />
            </div>
          </SidebarInset>
        </div>
        <BackgroundJobsHost />
        <Suspense fallback={null}>
          <ActivityOverlayHost />
          <EntryOverlayHost />
          <WelcomeOabHost />
          <PhoneHost />
        </Suspense>
        </CaptainAssistantProvider>
      </CompletionPromptProvider>
    </ShellProvider>
  );
}
