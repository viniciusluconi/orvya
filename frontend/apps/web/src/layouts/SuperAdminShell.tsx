import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { avatarInitials, Counter, draftRegistry, LogoSymbol, SuperAdminLogo, useConfirm, useToast, useToastPosition } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { ArrowLeft, ChevronDownIcon, LogOutIcon, SearchIcon, UserIcon } from '@orvya/ui/icons';
import { Avatar, AvatarFallback, AvatarImage } from '@orvya/ui/shadcn/avatar';
import { Button } from '@orvya/ui/shadcn/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@orvya/ui/shadcn/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@orvya/ui/shadcn/dropdown-menu';
import { useSidebar, SidebarGroup, SidebarGroupContent, SidebarInset, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from '@orvya/ui/shadcn/sidebar';
import { hasFullPlatformAccess, hasPlatformArea, INVOICE_STATUS_LABEL, platformHome, TENANT_STATUS_LABEL } from '@orvya/shared';
import { ThemeToggle } from '@/components/ThemeToggle';
import { HeaderSearch, type HeaderSearchSource } from '@/components/HeaderSearch';
import { RecoveryBoundary } from '@/components/RecoveryBoundary';
import { api, errorMessage } from '@/lib/api';
import { useMe, useSignOut } from '@/lib/auth';
import { money } from '@/lib/format';
import { useSupportCounts } from '@/modules/superadmin/pages/support/supportCounts';
import { ShellMenuTrigger, ShellProvider, ShellSidebar } from './ShellSidebar';
import { navIcon } from './navIcons';
import { isNavItemActive, visibleNav, type AdminNavItem } from './superAdminNav';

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
      const pages = visibleNav(me.user, term, me.features).slice(0, 6)
        .map((item) => ({ id: item.to, type: 'page', typeLabel: 'Página', title: item.label, subtitle: null, link: item.to }));
      if (!full) return pages;
      const data = await api.get<SearchResults>('/superadmin/search', { q: term }, { signal });
      return [
        ...pages,
        ...data.tenants.map((t) => ({ id: t.id, type: 'tenant', typeLabel: 'Escritório', title: t.name, subtitle: TENANT_STATUS_LABEL[t.status as keyof typeof TENANT_STATUS_LABEL] ?? t.status, link: `/superadmin/accounts/offices/${t.id}` })),
        ...data.users.map((u) => ({ id: u.id, type: 'user', typeLabel: 'Usuário', title: u.name, subtitle: u.email, link: `/superadmin/accounts/users/${u.id}` })),
        ...data.invoices.map((i) => ({ id: i.id, type: 'invoice', typeLabel: 'Cobrança', title: `${i.tenantName} · ${money(i.value)}`, subtitle: INVOICE_STATUS_LABEL[i.status as keyof typeof INVOICE_STATUS_LABEL] ?? i.status, link: `/superadmin/billing/invoices/${i.id}` })),
      ];
    },
  };
}

/** Mesmo campo de pesquisa do aplicativo, no meio do cabeçalho a partir de 768px. */
function AdminSearch() {
  const source = useAdminSearchSource();
  return <div className="hidden min-w-0 flex-1 justify-start md:flex"><HeaderSearch source={source} className="relative" /></div>;
}

/** Em telas pequenas a pesquisa vira um botão junto às ações da direita e abre em janela. */
function AdminMobileSearch() {
  const source = useAdminSearchSource();
  const { pathname, search } = useLocation();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [pathname, search]);
  return (
    <>
      <Button variant="ghost" size="icon-sm" aria-label="Pesquisar" className="rounded-full md:hidden" onClick={() => setOpen(true)}><SearchIcon aria-hidden /></Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent aria-describedby={undefined}>
          <DialogHeader><DialogTitle>Pesquisar no painel</DialogTitle></DialogHeader>
          <HeaderSearch source={source} />
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Item do menu; `count` é o contador vermelho do que pede a equipe (no menu recolhido, um selo sobre o ícone). */
function NavRow({ item, count = 0, countLabel }: { item: AdminNavItem; count?: number; countLabel?: string }) {
  const { pathname } = useLocation();
  const active = isNavItemActive(item, pathname);
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        tooltip={item.label}
        asChild
        isActive={active}
        className={cn(
          'relative h-auto gap-3 rounded-sm px-3 py-2.5 text-sm font-medium text-sa-sidebar-foreground transition-colors hover:bg-sa-sidebar-hover hover:text-primary-foreground [&>:is(svg,[data-symbol])]:size-5! group-data-[collapsible=icon]:[&>:is(svg,[data-symbol])]:size-6!',
          'data-[active=true]:bg-sa-sidebar-hover data-[active=true]:font-semibold data-[active=true]:text-sa-sidebar-active',
        )}
      >
        <NavLink to={item.to} end={item.end} aria-current={active ? 'page' : undefined}>
          {navIcon(item.icon, active)}
          <span className="min-w-0 flex-1 truncate">{item.label}</span>
          {count > 0 && (
            <span className="ml-auto shrink-0 group-data-[collapsible=icon]:hidden">
              <Counter value={count} red />
              <span className="sr-only"> {countLabel}</span>
            </span>
          )}
          {count > 0 && (
            <span data-slot="nav-badge" className="pointer-events-none absolute top-0.5 right-0.5 hidden group-data-[collapsible=icon]:block">
              <Counter value={count} red />
              <span className="sr-only"> {countLabel}</span>
            </span>
          )}
        </NavLink>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

function UserMenu() {
  const me = useMe();
  const navigate = useNavigate();
  const signOut = useSignOut();
  const confirm = useConfirm();
  const toast = useToast();
  const hasOffice = me.memberships.length > 0;
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label={`Perfil de ${me.user.name}`} className="flex items-center gap-2 rounded-full py-1 pr-2 pl-1 text-sm text-muted-foreground hover:bg-muted aria-expanded:bg-muted">
          <Avatar className="size-8">
            {me.user.hasPhoto && <AvatarImage src="/api/v1/me/photo" alt="" />}
            <AvatarFallback aria-hidden className="bg-primary-soft text-xs font-semibold text-primary-soft-foreground">{avatarInitials(me.user.name)}</AvatarFallback>
          </Avatar>
          <span className="max-w-40 truncate max-sm:hidden">{me.user.name}</span>
          <ChevronDownIcon aria-hidden className="size-4.5" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-56">
        <DropdownMenuLabel className="font-normal">
          <span className="block truncate font-semibold text-foreground">{me.user.name}</span>
          <span className="block truncate text-xs text-muted-foreground">{me.user.email}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => navigate(hasOffice ? '/app/profile' : '/superadmin/profile')}><UserIcon />Meu perfil</DropdownMenuItem>
        {hasOffice && <DropdownMenuItem onSelect={() => navigate('/app/workspace')}><ArrowLeft />Voltar ao app</DropdownMenuItem>}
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
  );
}

/**
 * Shell do painel global: menu lateral simples e escuro com os destinos (sem títulos de seção), cabeçalho com a
 * pesquisa e o menu do usuário, e o título de cada página dentro do conteúdo. A página que marca a raiz com
 * `data-full-bleed` (o Atendimento) ocupa a área toda do conteúdo, sem o espaçamento.
 */
export function SuperAdminShell() {
  // As cores do menu escuro valem só com o painel montado, inclusive na gaveta do celular (fora deste nó).
  useEffect(() => {
    document.documentElement.dataset.shell = 'superadmin';
    return () => { delete document.documentElement.dataset.shell; };
  }, []);
  // Criação e edição abrem em gavetas à direita: os avisos ficam no canto inferior esquerdo (como no OdSign), sem cobrir
  // o rodapé da gaveta com o botão principal.
  useToastPosition('bottom-left');
  return <ShellProvider headerHeight="var(--size-sa-header-h)" sidebarWidth="var(--size-sa-sidebar-w)"><SuperAdminContent /></ShellProvider>;
}

function SuperAdminContent() {
  const { open: sidebarOpen } = useSidebar();
  const me = useMe();
  const items = visibleNav(me.user, '', me.features);
  const home = platformHome(me.user);
  // Atendimento: o menu mostra as conversas que pedem a equipe (sem o assistente, também as não lidas).
  const support = useSupportCounts(me.features?.support === true && hasPlatformArea(me.user, 'CLIENTS'));
  const attention = support.data?.attention ?? 0;
  return (
    <>
      <a className="skip-link" href="#conteudo">Pular para o conteúdo</a>
      <header className={cn('fixed inset-x-0 top-0 z-40 flex h-(--shell-header-h) items-center gap-3 border-b border-border bg-background px-4 md:gap-4 md:px-8 lg:left-(--shell-sidebar-width)')}>
        <div className={cn('flex shrink-0 items-center gap-2', sidebarOpen && 'lg:hidden')}>
          <ShellMenuTrigger controls="admin-navigation" />
          {/* Barra superior clara: logo SuperAdmin horizontal em cor, no mínimo da marca (32 px de altura); no celular, o símbolo. */}
          <NavLink to={home} data-slot="logo-link" className={cn('flex h-9 shrink-0 items-center', sidebarOpen && 'lg:hidden')} aria-label="Painel Super Admin">
            <span className="sm:hidden"><LogoSymbol size={28} /></span>
            <span className="max-sm:hidden"><SuperAdminLogo height={32} /></span>
          </NavLink>
        </div>
        <AdminSearch />
        <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-2">
          <AdminMobileSearch />
          <ThemeToggle />
          <UserMenu />
        </div>
      </header>
      <div className="flex flex-1 pt-(--shell-header-h)">
        <ShellSidebar
          id="admin-navigation"
          label="Menu do Super Admin"
          home={home}
          homeLabel="Painel Super Admin"
          logo={<SuperAdminLogo stacked tone="negative" width={128} />}
          headerClassName="h-auto items-start pt-6 pb-5"
          footer={<SidebarFooterInfo />}
        >
          <SidebarGroup className="px-2 py-0">
            <SidebarGroupContent>
              <SidebarMenu className="gap-0.5">
                {items.map((item) => item.to === '/superadmin/support'
                  ? <NavRow key={item.to} item={item} count={attention} countLabel={attention === 1 ? 'conversa pede a equipe' : 'conversas pedem a equipe'} />
                  : <NavRow key={item.to} item={item} />)}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        </ShellSidebar>
        <SidebarInset id="conteudo" className="min-w-0 bg-background p-4 text-foreground md:p-8 has-[>[data-full-bleed]]:p-0">
          <RecoveryBoundary><Outlet /></RecoveryBoundary>
        </SidebarInset>
      </div>
    </>
  );
}

/** Rodapé do menu: volta ao aplicativo (quem participa de um escritório) e a versão em uso. */
function SidebarFooterInfo() {
  const me = useMe();
  const navigate = useNavigate();
  return (
    <div className="px-2 pb-3">
      {me.memberships.length > 0 && (
        <button type="button" onClick={() => navigate('/app/workspace')} className="mx-1 mb-1 flex w-[calc(100%-0.5rem)] items-center gap-2 rounded-sm px-3 py-2 text-sm font-medium text-sa-sidebar-foreground hover:bg-sa-sidebar-hover hover:text-primary-foreground">
          <ArrowLeft size="md" aria-hidden />Voltar ao app
        </button>
      )}
      {me.appVersion && <p className="m-0 px-4 text-[11px] text-sa-sidebar-muted">Versão {me.appVersion}</p>}
    </div>
  );
}
