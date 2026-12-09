import { draftRegistry, useConfirm } from '@orvya/ui';
import { RecoveryBoundary } from '@/components/RecoveryBoundary';
import { Suspense } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Navigate, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { LogOutIcon, UserIcon } from '@orvya/ui/icons';
import {
  Button,
  EmptyState,
  HEADER_LOGO_OFFSET,
  HEADER_LOGO_WIDTH,
  Logo,
  LogoSymbol,
  PageLoading,
  useToast,
} from '@orvya/ui';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@orvya/ui/shadcn/dropdown-menu';
import { api, errorMessage } from '@/lib/api';
import { useMe, useSignOut } from '@/lib/auth';
import { MobileMenuButton, MobileNavigation, useMobileMenu } from './MobileNavigation';
import { ShellProfileButton } from './ShellUser';

const MAIN = 'mx-auto w-full max-w-[1100px] px-4 pt-5 pb-8 md:px-6 md:pt-6 md:pb-10';

/** Shell do Portal do Cliente (sessão própria, doc 01 §3.23). */
export function PortalShell() {
  const me = useMe();
  const menu = useMobileMenu();
  const navigate = useNavigate();
  const signOut = useSignOut();
  const confirm = useConfirm();
  const toast = useToast();
  const isPortal = me.sessionKind === 'PORTAL';
  const available = isPortal && me.features.customerPortal !== false;
  const info = useQuery({
    queryKey: ['portal', 'me'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<{ office: { name: string } | null; contact: { name: string } }>('/portal/me', undefined, {
        signal,
      }),
    enabled: available,
    retry: false,
  });
  // Novidades só entra no menu quando há comunicado publicado: ainda não há tela para escrevê-los, e a aba ficaria sempre vazia.
  const news = useQuery({
    queryKey: ['portal', 'news'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<unknown[]>('/portal/news', undefined, { signal }),
    enabled: available,
    retry: false,
    staleTime: 300_000,
  });
  const logout = async () => {
    try {
      if (!(await draftRegistry.requestExit(confirm))) return;
      await signOut();
      navigate('/login');
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };
  if (!isPortal) {
    if (me.tenant) return <Navigate to="/app/workspace" replace />;
    if (me.user.platformRole !== 'NONE') return <Navigate to="/superadmin" replace />;
    return (
      <main className={MAIN}>
        <EmptyState
          level={1}
          illustration="lock"
          title="Acesso não disponível"
          description="Sua conta não possui acesso ativo a um escritório ou ao Portal do Cliente."
          action={<Button onClick={logout}>Sair</Button>}
        />
      </main>
    );
  }
  if (!available)
    return (
      <main className={MAIN}>
        <EmptyState
          level={1}
          illustration="lock"
          title="Portal indisponível"
          description="O plano atual do escritório não inclui o portal do cliente."
          action={<Button onClick={logout}>Sair</Button>}
        />
      </main>
    );
  const links: [string, string][] = [
    ['/portal', 'Meus processos'],
    ['/portal/payments', 'Pagamentos'],
    ...(news.data?.length ? [['/portal/news', 'Novidades'] as [string, string]] : []),
    ['/portal/profile', 'Meu perfil'],
  ];
  return (
    <div className="flex min-h-svh flex-col">
      <a className="skip-link" href="#conteudo">
        Pular para o conteúdo
      </a>
      <header data-app-header="" className="sticky top-0 z-40 border-b border-border bg-background">
        <div className="mx-auto flex min-h-(--size-header-h) max-w-[1100px] flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2 md:gap-6 md:px-6">
          <div className="flex items-center gap-2 md:hidden">
            <MobileMenuButton
              controls="portal-navigation"
              open={menu.open}
              onClick={() => menu.setOpen(!menu.open)}
            />
            <LogoSymbol size={28} label="Orvya" />
          </div>
          <span className={`hidden shrink-0 md:block ${HEADER_LOGO_OFFSET}`}>
            <Logo width={HEADER_LOGO_WIDTH} />
          </span>
          {info.data?.office && (
            <span className="hidden text-sm text-muted-foreground md:block md:border-l md:border-border md:pl-4">
              Portal do Cliente · {info.data.office.name}
            </span>
          )}
          <nav
            aria-label="Portal do cliente"
            className="hidden flex-wrap gap-1 rounded-lg bg-muted p-1 md:flex"
          >
            {/* Página atual em 500, como no menu lateral do app; o `!` vence o 600 que a regra global dá aos botões. */}
            {links.map(([to, label]) => (
              <Button
                key={to}
                asChild
                variant="ghost"
                size="sm"
                className="aria-[current=page]:bg-background aria-[current=page]:font-medium! aria-[current=page]:text-foreground"
              >
                <NavLink to={to} end={to === '/portal'}>
                  {label}
                </NavLink>
              </Button>
            ))}
          </nav>
          <span className="flex-1" />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              {/* O mesmo botão da pessoa do aplicativo e do Super Admin, com o nome visível ao lado das iniciais. */}
              <ShellProfileButton name={me.user.name} showName />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-44">
              <DropdownMenuItem onSelect={() => navigate('/portal/profile')}>
                <UserIcon />
                Meu perfil
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => void logout()}>
                <LogOutIcon />
                Sair
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>
      {menu.mobile && (
        <MobileNavigation
          id="portal-navigation"
          label="Portal do cliente"
          open={menu.open}
          onClose={() => menu.setOpen(false)}
        >
          <div className="mobile-menu-links">
            {info.data?.office && (
              <p className="px-3 text-sm text-muted-foreground">
                Portal do Cliente · {info.data.office.name}
              </p>
            )}
            {links.map(([to, label]) => (
              <NavLink key={to} to={to} end={to === '/portal'}>
                {label}
              </NavLink>
            ))}
          </div>
        </MobileNavigation>
      )}
      <main className={MAIN} id="conteudo" inert={menu.open}>
        <Suspense fallback={<PageLoading />}>
          <RecoveryBoundary>
            <Outlet />
          </RecoveryBoundary>
        </Suspense>
      </main>
      <footer inert={menu.open} className="mt-auto p-6 text-center text-xs text-muted-foreground">
        © {new Date().getFullYear()} Orvya — Portal do Cliente
      </footer>
    </div>
  );
}
