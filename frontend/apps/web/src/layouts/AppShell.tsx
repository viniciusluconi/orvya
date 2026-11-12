import { ThemeToggle } from '@/components/ThemeToggle';
import { sessionContext } from '@/lib/sessionContext';
import { RecoveryBoundary } from '@/components/RecoveryBoundary';
import { useGlobalNotice } from '@/components/GlobalNoticeBanner';
import { lazy, Suspense, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  BellIcon, BriefcaseIcon, CalendarDaysIcon, CheckIcon, ChevronDownIcon,
  CreditCardIcon, DocsIcon, EllipsisIcon, CloudDownloadIcon, InfoIcon, LifeBuoyIcon, LockIcon, LogOutIcon,
  MessageSquareTextIcon, PlusIcon, SettingsIcon, ShieldIcon,
  SquareKanbanIcon, UserIcon,
} from '@orvya/ui/icons';
import { Counter, Icon, HEADER_LOGO_WIDTH, Logo, draftRegistry, useConfirm, useToast } from '@orvya/ui';
import { useQuery } from '@tanstack/react-query';
import { BackgroundJobsHost } from '@/components/BackgroundJobsHost';
import { ScrollJumpButtons } from '@/components/ScrollJumpButtons';
import { cn } from '@orvya/ui/lib/utils';
import { ACTIVITY_TYPES } from '@orvya/shared';
import { Alert, AlertDescription, AlertTitle } from '@orvya/ui/shadcn/alert';
import { Avatar, AvatarFallback, AvatarImage } from '@orvya/ui/shadcn/avatar';
import { Button } from '@orvya/ui/shadcn/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@orvya/ui/shadcn/collapsible';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@orvya/ui/shadcn/dialog';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@orvya/ui/shadcn/dropdown-menu';
import { useSidebar, SidebarGroup, SidebarInset, SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarMenuSub, SidebarMenuSubButton, SidebarMenuSubItem } from '@orvya/ui/shadcn/sidebar';
import { Tooltip, TooltipContent, TooltipTrigger } from '@orvya/ui/shadcn/tooltip';
import { HeaderSearch } from '@/components/HeaderSearch';
import { useAlertCounts } from '@/modules/alerts/useAlertCounts';
import { useLiveEvents } from '@/modules/alerts/live';
import { NavigationBreadcrumb } from '@/components/NavigationBreadcrumb';
import { api, errorMessage } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { useMe, usePerms, useRefreshMe, useSignOut } from '@/lib/auth';
import { useQuickAdd } from '@/app/quickAdd';
import { ShellMenuTrigger, ShellProvider, ShellSidebar } from './ShellSidebar';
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
}

// O glifo da fonte ocupa ~86% da caixa de 21px; o SVG preenche a caixa e usa 18px para igualar o tamanho visual.
const headerIconButtonClass = 'ml-0! shrink-0 rounded-full';

/** Botão de ícone do cabeçalho, com dica visual e desenhos de tamanho visual equivalente. */
function HeaderIconButton({ label, className, ...props }: { label: string } & ComponentProps<typeof Button>) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon-sm" type="button" aria-label={label} className={cn(headerIconButtonClass, 'hover:bg-muted!', className)} {...props} />
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/** Itens do menu no estilo do Super Admin, sobre fundo branco: hover e ativo em Bruma, ativo em Azul Profundo e semibold. */
const navigationButtonClass = 'h-auto gap-3 rounded-sm px-3 py-2.5 text-sm text-sidebar-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground [&>:is(svg,[data-symbol])]:size-4.5! data-[active=true]:bg-sidebar-accent data-[active=true]:font-semibold data-[active=true]:text-primary-text';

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
  const items: NavItem[] = [
    { to: '/app/workspace', label: 'Área de trabalho', icon: <Icon name="space_dashboard" /> },
    { to: '/app/crm', label: 'CRM', icon: <SquareKanbanIcon />, hidden: !perms.feature('kanban') },
    // Item simples: abre a agenda em lista e fica ativo em qualquer visão da agenda.
    { to: '/app/calendar?view=list', label: 'Agenda', icon: <CalendarDaysIcon /> },
    { to: '/app/contacts', label: 'Contatos', icon: <UserIcon /> },
    { to: '/app/matters', label: 'Processos', icon: <Icon name="folder" /> },
    { to: perms.can('financial.access') ? '/app/financial/entries' : '/app/financial/honoraries', label: 'Financeiro', icon: <Icon name="paid" />, hidden: !perms.can('financial.access') && !perms.can('honoraries.access'), match: '/app/financial' },
    { to: '/app/charges', label: 'Cobranças', icon: <Icon name="hand_coins" />, hidden: !perms.can('financial.access') },
    { to: '/app/calculos', label: 'Cálculos', icon: <Icon name="calculate" /> },
    { to: '/app/documents', label: 'Documentos', icon: <DocsIcon /> },
    { to: '/app/publications', label: 'Publicações', icon: <Icon name="inbox" />, hidden: !perms.feature('publications'), count: publicationCounts.data?.RECEIVED },
  ];
  const secondary: NavItem[] = [
    { to: '/app/reports', label: 'Relatórios', icon: <Icon name="description" /> },
    { to: '/app/config', label: 'Configurações', icon: <SettingsIcon />, hidden: !perms.can('admin.access') },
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
    return (
      <Collapsible key={i.to} asChild open={expandedGroup === i.to} onOpenChange={(open) => setExpandedGroup(open ? i.to : null)} className="group/nav-section">
        <SidebarMenuItem>
          <CollapsibleTrigger asChild>
            <SidebarMenuButton tooltip={i.label} className={navigationButtonClass} isActive={isActive(i) || children.some((child) => isActive(child, true))}>
              {i.icon}
              <span className="min-w-0 flex-1 truncate text-sm">{i.label}</span>
              <ChevronDownIcon className="ml-auto group-data-[collapsible=icon]:hidden" />
            </SidebarMenuButton>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <SidebarMenuSub className="mx-0 translate-x-0 border-l-0 px-0">
              {children.map((child) => (
                <SidebarMenuSubItem key={child.to}>
                  <SidebarMenuSubButton asChild className="h-auto translate-x-0 rounded-sm py-2 pl-10.5 text-sm hover:bg-sidebar-accent data-[active=true]:bg-sidebar-accent data-[active=true]:font-semibold data-[active=true]:text-primary-text" isActive={isActive(child, true)}>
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
        <SidebarMenuButton tooltip={i.label} asChild className={navigationButtonClass} isActive={isActive(i)}>
          <NavLink to={i.to} aria-current={isActive(i) ? 'page' : 'false'}>
            {i.icon}
            <span className="min-w-0 flex-1 truncate text-sm">{i.label}</span>
            {!!i.count && (
              <span className="ml-auto shrink-0 group-data-[collapsible=icon]:hidden">
                <Counter value={i.count} red />
                <span className="sr-only"> {i.countLabel ?? 'a tratar'}</span>
              </span>
            )}
            {i.info && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span data-slot="nav-info" className="flex shrink-0 [&>:is(svg,[data-symbol])]:size-3.5">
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
    <ShellSidebar id="main-navigation" label="Menu principal" footer={<AppSidebarVersion />}>
      <SidebarGroup className="px-2 py-0">
        <SidebarMenu className="gap-0.5">{[...items, ...secondary].map(render)}</SidebarMenu>
      </SidebarGroup>
    </ShellSidebar>
  );
}

const initials = (name: string) => name.trim().split(/\s+/).filter(Boolean).map((part) => part[0]).filter((_, index, all) => index === 0 || index === all.length - 1).join('').toUpperCase();

function Header() {
  const { open: sidebarOpen } = useSidebar();
  const me = useMe();
  const perms = usePerms();
  const location = useLocation();
  const inPlanFlow = location.pathname.startsWith('/app/plan');
  const navigate = useNavigate();
  const quickAdd = useQuickAdd();
  const toast = useToast();
  const refresh = useRefreshMe();
  const [comments, setComments] = useState(false);
  const commentsBtn = useRef<HTMLButtonElement>(null);
  const unread = useAlertCounts().data?.unread ?? 0;
  const isTrial = me.tenant?.status === 'TRIAL';
  const signOut = useSignOut();
  const confirm = useConfirm();
  const [mobileSearch, setMobileSearch] = useState(false);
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
  return (
    <header className={cn("fixed inset-x-0 top-(--shell-top-offset) z-40 flex h-(--shell-header-h) items-center gap-3 max-[400px]:gap-2 border-b border-border bg-background px-4 md:px-6 lg:left-(--shell-sidebar-width) lg:gap-6", !sidebarOpen && "lg:pl-2")}>
      <div className={cn("flex shrink-0 items-center gap-2", sidebarOpen && "lg:hidden")}>
      <ShellMenuTrigger controls="main-navigation" />
      <NavLink to="/app/workspace" data-slot="logo-link" className={cn("flex h-9 w-20 shrink-0 items-center justify-center sm:w-30", sidebarOpen ? "lg:hidden" : "lg:w-20 lg:translate-y-0.5")} aria-label="Orvya — Área de trabalho">
        <Logo width={HEADER_LOGO_WIDTH} />
      </NavLink>
      </div>
      <div className="hidden min-w-0 flex-1 justify-start md:flex">
        <HeaderSearch key={me.tenant?.id} className="relative" />
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-x-0">
        {isTrial && me.tenant?.trialDaysLeft !== null && (
          <span className="w-23 text-center text-sm leading-tight whitespace-nowrap text-success max-md:hidden">
            {me.tenant?.trialDaysLeft} dias
            <br />
            restantes
          </span>
        )}
        {!inPlanFlow && perms.can('plan.manage') && (isTrial || me.tenant?.subscriptionStatus !== 'ACTIVE') && (
          <Button size="sm" onClick={() => navigate('/app/plan')} className="bg-green-700 hover:bg-green-800 max-md:hidden">
            Contratar
          </Button>
        )}
        <div className="md:hidden">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" className={headerIconButtonClass} aria-label="Ferramentas"><EllipsisIcon /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => setMobileSearch(true)}>Pesquisar no escritório</DropdownMenuItem>
              {perms.feature('lawsuitSearch') && <DropdownMenuItem onSelect={() => navigate('/app/lawsuit-search/results')}>Resultados de buscas</DropdownMenuItem>}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <ThemeToggle />
        {perms.feature('lawsuitSearch') && (
          <HeaderIconButton size="icon-sm" label="Resultados de buscas" className="max-md:hidden hover:bg-action-hover!" onClick={() => navigate('/app/lawsuit-search/results')}>
            <CloudDownloadIcon />
          </HeaderIconButton>
        )}
        <HeaderIconButton
          size="icon-sm"
          label="Notificações"
          aria-label={unread ? `Notificações ${unread} ${unread === 1 ? 'não lida' : 'não lidas'}` : 'Notificações'}
          aria-current={location.pathname.startsWith('/app/alerts') ? 'page' : undefined}
          className="relative hover:bg-action-hover!"
          onClick={() => navigate('/app/alerts')}
        >
          <BellIcon />
          {unread > 0 && <Counter value={unread} red className="pointer-events-none absolute -top-0.5 -right-0.5" />}
        </HeaderIconButton>
        <HeaderIconButton ref={commentsBtn} label="Comentários" className="hidden" aria-expanded={comments} onPointerEnter={() => void loadComments()} onFocus={() => void loadComments()} onClick={() => setComments((c) => !c)}>
          <MessageSquareTextIcon />
        </HeaderIconButton>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="default" className="group/add-header mr-3 ml-2! shrink-0" aria-label="Adicionar" title={perms.readOnly ? 'Escritório em modo somente leitura' : 'Adicionar'} disabled={perms.readOnly}>
              <PlusIcon />
              <span className="max-[400px]:sr-only">Adicionar</span>
              <ChevronDownIcon className="size-5 max-md:hidden" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => quickAdd('MATTER')}>Processo manual</DropdownMenuItem>
            {perms.feature('lawsuitSearch') && <DropdownMenuItem onSelect={() => quickAdd('LAWSUIT_SEARCH')}>Processo busca automática</DropdownMenuItem>}
            <DropdownMenuItem onSelect={() => quickAdd('CONSULTATION')}>Atendimento</DropdownMenuItem>
            {ACTIVITY_TYPES.some((type) => perms.canCreateActivity(type)) && <DropdownMenuSeparator />}
            {perms.canCreateActivity('TASK') && <DropdownMenuItem onSelect={() => quickAdd('TASK')}>Tarefa</DropdownMenuItem>}
            {perms.canCreateActivity('EVENT') && <DropdownMenuItem onSelect={() => quickAdd('EVENT')}>Evento</DropdownMenuItem>}
            {perms.canCreateActivity('DEADLINE') && <DropdownMenuItem onSelect={() => quickAdd('DEADLINE')}>Prazo</DropdownMenuItem>}
            {perms.canCreateActivity('HEARING') && <DropdownMenuItem onSelect={() => quickAdd('HEARING')}>Audiência</DropdownMenuItem>}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => quickAdd('CONTACT')}>Contato</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" className="group/profile ml-0! h-9 w-auto gap-1 rounded-full px-0.5 hover:bg-muted! aria-expanded:bg-muted [&_:is(svg,[data-symbol])]:size-5">
              <Avatar className="size-8">
                {me.user.hasPhoto && <AvatarImage src="/api/v1/me/photo" alt="" />}
                <AvatarFallback aria-hidden className="size-8 self-center bg-primary-soft text-xs font-semibold leading-normal text-primary-soft-foreground">{initials(me.user.name)}</AvatarFallback>
              </Avatar>
              {/* Nome vindo do conteúdo, sem aria-label (WCAG 2.5.3): as iniciais são só decorativas. */}
              <span className="sr-only">{displayName}</span>
              <ChevronDownIcon className="size-5 max-md:hidden" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-56">
            <DropdownMenuItem onSelect={() => navigate('/app/profile')}><UserIcon />Meu perfil</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => navigate('/app/profile/security')}><LockIcon />Segurança</DropdownMenuItem>
            {perms.can('plan.manage') && <DropdownMenuItem onSelect={() => navigate('/app/plan')}><CreditCardIcon />Plano de uso</DropdownMenuItem>}
            <DropdownMenuItem onSelect={() => navigate('/app/support')}><LifeBuoyIcon />Suporte</DropdownMenuItem>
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
      <Dialog open={mobileSearch} onOpenChange={setMobileSearch}>
        <DialogContent aria-describedby={undefined}>
          <DialogHeader><DialogTitle>Pesquisar no escritório</DialogTitle></DialogHeader>
          <HeaderSearch />
        </DialogContent>
      </Dialog>
      <Suspense fallback={null}>
        {comments && <CommentsPanel anchor={commentsBtn} onClose={() => setComments(false)} />}
      </Suspense>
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
        <Alert role="note" variant="warning" className="mb-4 flex flex-wrap items-center justify-between">
          <div className="grid min-w-0 flex-1 gap-1">
            <AlertTitle className="line-clamp-none">
              {`Você está acessando "${me.tenant?.name}" como Super Admin${me.impersonation.mode === 'READ_ONLY' ? ' (somente leitura)' : ''}`}
            </AlertTitle>
            <AlertDescription className="">
              Todas as ações são registradas na auditoria. Sessão expira em {dateTime(me.impersonation.endsAt)}.
            </AlertDescription>
          </div>
          <Button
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
          </Button>
        </Alert>
      )}
      {me.tenant?.readOnly && !me.impersonation && (
        <Alert role="note" variant="warning" className="mb-4 flex flex-wrap items-center justify-between">
          <div className="grid min-w-0 flex-1 gap-1">
            <AlertTitle className="line-clamp-none">Escritório em modo somente leitura</AlertTitle>
            <AlertDescription className="">
              {me.tenant.status === 'TRIAL' ? 'O período de teste terminou. Contrate um plano para continuar usando o Orvya.' : 'A assinatura está suspensa ou cancelada. Regularize o pagamento para voltar a editar.'}
            </AlertDescription>
          </div>
          <Button size="sm" onClick={() => navigate('/app/plan')}>Regularizar assinatura</Button>
        </Alert>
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
              <RecoveryBoundary><Outlet /></RecoveryBoundary>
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
      <ScrollJumpButtons />
    </CompletionPromptProvider></ShellProvider>
  );
}

/** Versão definida no Super Admin, ancorada no rodapé da navegação lateral. */
function AppSidebarVersion() {
  const version = useMe().appVersion;
  if (!version) return null;
  return <footer data-app-footer className="px-4 py-3 text-center font-sans text-xs font-normal not-italic text-muted-foreground">Orvya Versão {version}</footer>;
}
