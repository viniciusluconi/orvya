import { ThemeToggle } from '@/components/ThemeToggle';
import { HeaderSearch, type HeaderSearchSource } from '@/components/HeaderSearch';
import { avatarInitials, draftRegistry, SecondarySidebar, useConfirm, HEADER_LOGO_WIDTH, Icon, Logo, TextInput, Tooltip, useToast, SEARCH_PLACEHOLDER } from '@orvya/ui';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { cn } from '@orvya/ui/lib/utils';
import { RecoveryBoundary } from '@/components/RecoveryBoundary';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { ChevronDownIcon, ExternalLinkIcon, LogOutIcon, SearchIcon, TerminalIcon, UserIcon } from '@orvya/ui/icons';
import { Avatar, AvatarFallback, AvatarImage } from '@orvya/ui/shadcn/avatar';
import { Badge } from '@orvya/ui/shadcn/badge';
import { Button } from '@orvya/ui/shadcn/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@orvya/ui/shadcn/collapsible';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@orvya/ui/shadcn/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@orvya/ui/shadcn/dropdown-menu';
import { useSidebar, SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarInset, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from '@orvya/ui/shadcn/sidebar';
import { hasFullPlatformAccess, INVOICE_STATUS_LABEL, platformHome, TENANT_STATUS_LABEL } from '@orvya/shared';
import { api, errorMessage } from '@/lib/api';
import { useMe, useSignOut } from '@/lib/auth';
import { money } from '@/lib/format';
import { ShellMenuTrigger, ShellProvider, ShellSidebar } from './ShellSidebar';
import { SuperAdminCliLayoutProvider, useSuperAdminCliLayout } from './SuperAdminCliLayout';
import { canOpen, contextOf, isNavItemActive, visibleNav, type AdminNavGroup, type AdminNavItem } from './superAdminNav';

/** Páginas reunidas pelo item do menu, ao lado do conteúdo. */
function AdminContextNav({ children }: { children: ReactNode }) {
  const me = useMe();
  const { pathname } = useLocation();
  const context = contextOf(pathname, me.user);
  if (!context) return <>{children}</>;
  return <SecondarySidebar
    ariaLabel="Nesta área"
    value={context.active}
    items={context.links.map((link) => ({ key: link.to, label: link.label }))}
    renderLink={(item, props) => <NavLink end to={item.key} {...props}>{item.label}</NavLink>}
  >{children}</SecondarySidebar>;
}

function AdminNavRow({ item }: { item: AdminNavItem }) {
  const { pathname } = useLocation();
  return (
    <SidebarMenuItem>
      <SidebarMenuButton tooltip={item.label} asChild className="[&>:is(svg,[data-symbol])]:size-4.5!" isActive={isNavItemActive(item, pathname)}>
        <NavLink to={item.to} end={item.end} title={item.help}>
          {item.icon}
          <span>{item.label}</span>
        </NavLink>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

const NavItems = ({ group }: { group: AdminNavGroup }) => (
  <SidebarGroupContent>
    <SidebarMenu>{group.items.map((item) => <AdminNavRow key={item.to} item={item} />)}</SidebarMenu>
  </SidebarGroupContent>
);

const COLLAPSED_GROUP_KEY = 'orvya.superadmin.nav.tecnica';

/**
 * Ferramentas técnicas ficam recolhidas para não disputar atenção com a rotina. O grupo abre sozinho quando há
 * busca ou é o único visível (`forceOpen`), no modo só ícones e quando a página atual faz parte dele.
 */
function CollapsibleNavGroup({ group, forceOpen }: { group: AdminNavGroup; forceOpen: boolean }) {
  const { pathname } = useLocation();
  const { open: expanded, isMobile } = useSidebar();
  const inside = group.items.some((item) => isNavItemActive(item, pathname));
  const [remembered, setRemembered] = useState(() => {
    try { return localStorage.getItem(COLLAPSED_GROUP_KEY) === '1'; } catch { return false; }
  });
  const [choice, setChoice] = useState<boolean | null>(null);
  useEffect(() => { setChoice(null); }, [pathname]);
  const open = forceOpen || (!expanded && !isMobile) || (choice ?? (inside || remembered));
  const change = (next: boolean) => {
    setChoice(next);
    setRemembered(next);
    try { localStorage.setItem(COLLAPSED_GROUP_KEY, next ? '1' : '0'); } catch { /* preferência só desta sessão */ }
  };
  return (
    <Collapsible open={open} onOpenChange={change}>
      <SidebarGroup>
        <SidebarGroupLabel asChild>
          <CollapsibleTrigger className="group/label w-full cursor-pointer justify-between hover:text-sidebar-foreground">
            {group.label}
            <ChevronDownIcon className="transition-transform group-data-[state=open]/label:rotate-180" aria-hidden />
          </CollapsibleTrigger>
        </SidebarGroupLabel>
        <CollapsibleContent><NavItems group={group} /></CollapsibleContent>
      </SidebarGroup>
    </Collapsible>
  );
}

interface SearchResults {
  tenants: { id: string; name: string; slug: string; status: string }[];
  users: { id: string; name: string; email: string }[];
  invoices: { id: string; asaasPaymentId: string | null; tenantName: string; value: string; status: string }[];
}

/** Resultados da pesquisa do cabeçalho: páginas para todos; escritórios, usuários e cobranças para quem tem acesso total. */
function useAdminSearchSource(): HeaderSearchSource {
  const me = useMe();
  const full = hasFullPlatformAccess(me.user);
  return {
    key: 'superadmin',
    hint: full ? 'Digite para buscar escritórios, usuários, cobranças e páginas do painel.' : 'Digite o nome de uma página do painel.',
    icons: { page: 'link', tenant: 'account_balance', user: 'person', invoice: 'receipt_long' },
    search: async (term, signal) => {
      const pages = visibleNav(me.user, term).flatMap((group) => group.items).slice(0, 6)
        .map((item) => ({ id: item.to, type: 'page', typeLabel: 'Página', title: item.label, subtitle: null, link: item.to }));
      if (!full) return pages;
      const data = await api.get<SearchResults>('/superadmin/search', { q: term }, { signal });
      return [
        ...pages,
        ...data.tenants.map((t) => ({ id: t.id, type: 'tenant', typeLabel: 'Escritório', title: t.name, subtitle: TENANT_STATUS_LABEL[t.status as keyof typeof TENANT_STATUS_LABEL] ?? t.status, link: `/superadmin/tenants/${t.id}` })),
        ...data.users.map((u) => ({ id: u.id, type: 'user', typeLabel: 'Usuário', title: u.name, subtitle: u.email, link: `/superadmin/users/${u.id}` })),
        ...data.invoices.map((i) => ({ id: i.id, type: 'invoice', typeLabel: 'Cobrança', title: `${i.tenantName} · ${money(i.value)}`, subtitle: INVOICE_STATUS_LABEL[i.status as keyof typeof INVOICE_STATUS_LABEL] ?? i.status, link: `/superadmin/invoices/${i.id}` })),
      ];
    },
  };
}

/** Mesmo campo do aplicativo; em telas pequenas abre em janela. */
function AdminSearch() {
  const source = useAdminSearchSource();
  const { pathname, search } = useLocation();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [pathname, search]);
  return (
    <>
      <div className="hidden min-w-0 flex-1 justify-start md:flex"><HeaderSearch source={source} className="relative" /></div>
      <Button variant="ghost" size="icon" aria-label="Pesquisar" className="ml-auto md:hidden" onClick={() => setOpen(true)}><SearchIcon aria-hidden /></Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent aria-describedby={undefined}>
          <DialogHeader><DialogTitle>Pesquisar no painel</DialogTitle></DialogHeader>
          <HeaderSearch source={source} />
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Shell do painel global, com identificação e navegação próprias de administração. */
export function SuperAdminShell() {
  return <SuperAdminCliLayoutProvider><SuperAdminFrame /></SuperAdminCliLayoutProvider>;
}

function SuperAdminFrame() {
  const { fullscreen, headerHeight } = useSuperAdminCliLayout();
  return <ShellProvider compact={fullscreen} headerHeight={fullscreen ? `${headerHeight}px` : 'var(--size-sa-header-h)'}><SuperAdminContent /></ShellProvider>;
}

function SuperAdminContent() {
  const { fullscreen, setTabsHost, setToolbarHost, setHeaderHeight } = useSuperAdminCliLayout();
  const header = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (!fullscreen || !header.current) return;
    const measure = () => setHeaderHeight(Math.ceil(header.current!.getBoundingClientRect().height));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(header.current);
    return () => observer.disconnect();
  }, [fullscreen, setHeaderHeight]);
  const { open: sidebarOpen } = useSidebar();
  const [search, setSearch] = useState('');
  const me = useMe();
  const navigate = useNavigate();
  const signOut = useSignOut();
  const confirm = useConfirm();
  const toast = useToast();
  const role = me.user.platformRole;
  const canOpenCli = canOpen(me.user, { to: '/superadmin/ops/cli', label: '', perm: 'platform.ops.write' });
  const visible = visibleNav(me.user, search);
  return (
    <>
      <a className="skip-link" href="#conteudo">Pular para o conteúdo</a>
      <header ref={header} data-cli-fullscreen={fullscreen || undefined} className={cn("fixed inset-x-0 top-0 z-40 flex h-(--shell-header-h) items-center gap-3 border-b border-border bg-background px-4 md:gap-4 md:px-6 lg:left-(--shell-sidebar-width)", !sidebarOpen && 'lg:pl-2', fullscreen && 'h-auto flex-wrap gap-1 px-2 py-1 md:gap-x-2 md:gap-y-1 md:px-2')}>
        <div className={cn("flex shrink-0 items-center gap-2", (sidebarOpen || fullscreen) && "lg:hidden")}>
        <ShellMenuTrigger controls="admin-navigation" />
        <NavLink to={platformHome(me.user)} data-slot="logo-link" className={cn("flex h-9 w-20 shrink-0 items-center justify-center sm:w-30", sidebarOpen ? "lg:hidden" : "lg:w-20 lg:translate-y-0.5", fullscreen && 'hidden')} aria-label="Painel Super Admin">
          <Logo width={HEADER_LOGO_WIDTH} />
        </NavLink>
        </div>
        {fullscreen ? <div ref={setToolbarHost} data-slot="cli-header-toolbar" className="min-w-0 flex-1 overflow-x-auto" /> : <AdminSearch />}
        {!fullscreen && <Badge variant="secondary">{role === 'SUPPORT' ? 'SUPORTE' : 'SUPER ADMIN'}</Badge>}
        <ThemeToggle />
        {canOpenCli && !fullscreen && (
          <Tooltip content="Terminal CLI">
            <Button variant="ghost" size="icon" asChild>
              <NavLink to="/superadmin/ops/cli" aria-label="Abrir terminal CLI">
                <TerminalIcon aria-hidden />
              </NavLink>
            </Button>
          </Tooltip>
        )}
        {me.memberships.length > 0 && !fullscreen && (
          <Button variant="link" asChild className="shrink-0">
            <a href="/app/workspace" aria-label="Ir para o app" onClick={(e) => { e.preventDefault(); navigate('/app/workspace'); }}>
              <span className="max-md:hidden">Ir para o app</span>
              <ExternalLinkIcon className="md:hidden" />
            </a>
          </Button>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="h-9 w-auto gap-1 rounded-full bg-border px-0.5 hover:bg-border aria-expanded:bg-border [&_:is(svg,[data-symbol])]:size-5">
              <Avatar className="size-8">
                {me.user.hasPhoto && <AvatarImage src="/api/v1/me/photo" alt="" />}
                <AvatarFallback aria-hidden className="size-7 self-center bg-primary-action text-xs font-normal leading-normal text-primary-foreground">{avatarInitials(me.user.name)}</AvatarFallback>
              </Avatar>
              <span className="sr-only">{me.user.name}</span>
              {!fullscreen && <ChevronDownIcon className="max-md:hidden" />}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-48">
            <DropdownMenuItem onSelect={() => navigate(me.memberships.length ? '/app/profile' : '/superadmin/profile')}><UserIcon />Meu perfil</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={async () => {
                try {
                  if (!(await draftRegistry.requestExit(confirm))) return;
                  await signOut();
                  navigate('/login');
                } catch (error) { toast.error(errorMessage(error)); }
              }}
            >
              <LogOutIcon />Sair
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {fullscreen && <div ref={setTabsHost} data-slot="cli-header-tabs" className="w-full min-w-0 basis-full" />}
      </header>
      <div className="flex flex-1 pt-(--shell-header-h)">
        <ShellSidebar id="admin-navigation" label="Menu do Super Admin" home={platformHome(me.user)} homeLabel="Painel Super Admin">
          <div className="px-3 pt-3 pb-1 group-data-[collapsible=icon]:hidden"><TextInput aria-label="Encontrar opção no painel" placeholder={SEARCH_PLACEHOLDER} value={search} onChange={e => setSearch(e.target.value)} icon={<Icon name="search" size={18} />} /></div>
          {!visible.length && <p className="px-4 text-sm text-muted-foreground">Nenhuma opção encontrada.</p>}
          {visible.map((group) => group.collapsed
            ? <CollapsibleNavGroup key={group.label} group={group} forceOpen={!!search.trim() || visible.length === 1 || (visible.length === 2 && !visible[0].label)} />
            : <SidebarGroup key={group.label ?? 'inicio'}>{group.label && <SidebarGroupLabel>{group.label}</SidebarGroupLabel>}<NavItems group={group} /></SidebarGroup>)}
        </ShellSidebar>
        <SidebarInset id="conteudo" className={cn("min-w-0 p-4 text-foreground md:p-6", fullscreen && 'h-[calc(100dvh-var(--shell-header-h))] min-h-0 overflow-hidden p-0 md:p-0')}>
          <RecoveryBoundary><AdminContextNav><Outlet /></AdminContextNav></RecoveryBoundary>
        </SidebarInset>
      </div>
    </>
  );
}
