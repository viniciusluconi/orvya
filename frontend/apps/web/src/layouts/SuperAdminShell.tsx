import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  Icon,
  IconButton,
  draftRegistry,
  LogoSymbol,
  useConfirm,
  useToast,
  useToastPosition,
} from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@orvya/ui/shadcn/dropdown-menu';
import { Sheet, SheetContent, SheetTitle } from '@orvya/ui/shadcn/sheet';
import { hasPlatformArea, hasPlatformPermission, platformHome } from '@orvya/shared';
import { RecoveryBoundary } from '@/components/RecoveryBoundary';
import { errorMessage } from '@/lib/api';
import { useMe, useSignOut } from '@/lib/auth';
import { useSupportChat } from '@/lib/supportChat';
import { DARK_MODE_ENABLED, getAppTheme, setAppTheme, subscribeAppTheme } from '@/lib/theme';
import { ADMIN_NAV_GROUPS, isNavItemActive, visibleNav, type AdminNavItem } from './superAdminNav';
import { AdminSectionProvider, type AdminSectionNav } from './superAdminSection';
import { COMMAND_SHORTCUT, Kbd, SuperAdminCommandBar, type CommandItem } from './SuperAdminCommandBar';

/*
 * Shell do painel global no método do console do Chatwoot (03/12/2026):
 * - a partir de 1024 px, menu lateral claro de 208 px (Slate 2, borda à direita): a marca com a versão, o campo que abre
 *   a barra de comandos (⌘K), os destinos em grupos com rótulo e a conta no rodapé; sem barra superior;
 * - nas Configurações (e em outra página que publique a sua seção), o menu troca os destinos pelos links da seção, com
 *   "Voltar" para o menu principal;
 * - abaixo de 1024 px, barra superior com a marca, a busca e a conta, e uma segunda linha com os destinos que fica
 *   presa no topo quando a marca sai da tela; abaixo de 768 px ela vira barra de abas com ícones, e no celular só os
 *   destinos fixos aparecem, com os demais em "Mais".
 */

/** Item do menu lateral: 32 px, ícone de 16 px em cinza (azul na página atual) e fundo translúcido no hover e na atual. */
const NAV_ITEM =
  'group flex min-h-8 items-center gap-2.5 rounded-full px-3 text-sm text-(--sa-sidebar-foreground) no-underline transition-colors hover:bg-(--sa-alpha-2) hover:text-foreground aria-[current=page]:bg-(--sa-alpha-2) aria-[current=page]:font-medium aria-[current=page]:text-foreground aria-[current=page]:shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--foreground)_12%,transparent)] pointer-coarse:min-h-11 [&_:is(svg,[data-symbol])]:size-4 [&_:is(svg,[data-symbol])]:shrink-0';
const NAV_ICON =
  'flex text-(--sa-faint) transition-colors group-hover:text-foreground group-aria-[current=page]:text-primary';
const GROUP_LABEL = 'm-0 mb-1.5 px-2.5 text-xs font-medium tracking-wider text-(--sa-faint) uppercase';

function useAdminSignOut() {
  const navigate = useNavigate();
  const signOut = useSignOut();
  const confirm = useConfirm();
  const toast = useToast();
  return useCallback(async () => {
    try {
      if (!(await draftRegistry.requestExit(confirm))) return;
      await signOut();
      navigate('/login');
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }, [confirm, navigate, signOut, toast]);
}

function NavItemLink({ item, onNavigate }: { item: AdminNavItem; onNavigate?: () => void }) {
  const { pathname } = useLocation();
  const active = isNavItemActive(item, pathname);
  return (
    <li>
      <Link to={item.to} onClick={onNavigate} aria-current={active ? 'page' : undefined} className={NAV_ITEM}>
        <span aria-hidden className={NAV_ICON}>
          {item.icon}
        </span>
        <span className="min-w-0 truncate">{item.label}</span>
      </Link>
    </li>
  );
}

/** Destinos agrupados: o Painel sozinho no topo e os demais sob o rótulo do grupo. */
function NavGroups({ items, onNavigate }: { items: AdminNavItem[]; onNavigate?: () => void }) {
  const ungrouped = items.filter((item) => !item.group);
  const groups = ADMIN_NAV_GROUPS.map((group) => ({
    group,
    entries: items.filter((item) => item.group === group),
  })).filter((entry) => entry.entries.length);
  const row = (item: AdminNavItem) => <NavItemLink key={item.to} item={item} onNavigate={onNavigate} />;
  return (
    <div className="flex flex-col gap-5">
      {ungrouped.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-0.5 p-0">{ungrouped.map(row)}</ul>
      )}
      {groups.map(({ group, entries }) => (
        <div key={group}>
          <p className={GROUP_LABEL}>{group}</p>
          <ul className="m-0 flex list-none flex-col gap-0.5 p-0">{entries.map(row)}</ul>
        </div>
      ))}
    </div>
  );
}

/** Links da seção que tomou o menu (ex.: as abas das Configurações). */
function SectionLinks({ section, onNavigate }: { section: AdminSectionNav; onNavigate?: () => void }) {
  return (
    <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
      {section.items.map((item) => (
        <li key={item.key}>
          <Link
            to={item.to}
            onClick={onNavigate}
            aria-current={item.active ? 'page' : undefined}
            className={NAV_ITEM}
          >
            {item.icon && (
              <span aria-hidden className={NAV_ICON}>
                {item.icon}
              </span>
            )}
            <span className="min-w-0 truncate">{item.label}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** Marca: o símbolo, "Orvya" com a versão em uso e "Console Admin" embaixo. */
function Brand({ home }: { home: string }) {
  const me = useMe();
  return (
    <div className="flex h-14 shrink-0 items-center gap-3">
      <Link to={home} tabIndex={-1} aria-hidden className="flex shrink-0">
        <LogoSymbol size={32} />
      </Link>
      <div className="min-w-0 whitespace-nowrap">
        <div className="flex items-baseline gap-1.5 leading-5">
          <Link
            to={home}
            className="text-sm font-medium text-foreground no-underline"
            aria-label="Console Admin"
          >
            Orvya
          </Link>
          {me.appVersion && (
            <span data-app-footer className="text-xs text-(--sa-faint) tabular-nums">
              v{me.appVersion}
            </span>
          )}
        </div>
        <div className="text-xs leading-4 text-(--sa-faint)">Console Admin</div>
      </div>
    </div>
  );
}

/** Setas de abrir a conta (chevrons-up-down do Lucide), as mesmas do console do Chatwoot. */
function ChevronsUpDown() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="size-4 shrink-0 text-(--sa-faint)"
    >
      <path d="m7 15 5 5 5-5" />
      <path d="m7 9 5-5 5 5" />
    </svg>
  );
}

function useTheme() {
  return useSyncExternalStore(subscribeAppTheme, getAppTheme, () => 'light' as const);
}

/** Conta: no menu lateral, linha com a foto, o nome e as setas; abre para cima. No celular, só a foto. */
function AccountMenu({ expanded = false, onSignOut }: { expanded?: boolean; onSignOut: () => void }) {
  const me = useMe();
  const navigate = useNavigate();
  const theme = useTheme();
  const hasOffice = me.memberships.length > 0;
  const initial = (me.user.name || me.user.email || '?').trim().charAt(0).toUpperCase();
  const avatar = (
    <span
      aria-hidden
      className={cn(
        'grid shrink-0 place-items-center rounded-full border border-border bg-muted text-xs font-medium text-muted-foreground uppercase',
        expanded ? 'size-7' : 'size-9',
      )}
    >
      {initial}
    </span>
  );
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        {expanded ? (
          <button
            type="button"
            aria-label={me.user.name}
            className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg border-0 bg-transparent px-2 py-1 text-left text-(--sa-sidebar-foreground) transition-colors outline-none hover:bg-(--sa-alpha-2) hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            {avatar}
            <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
              {me.user.name}
            </span>
            <ChevronsUpDown />
          </button>
        ) : (
          <button
            type="button"
            aria-label={me.user.name}
            className="flex cursor-pointer rounded-full border-0 bg-transparent p-0 outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {avatar}
          </button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side={expanded ? 'top' : 'bottom'}
        align={expanded ? 'start' : 'end'}
        sideOffset={8}
        className={cn(
          'rounded-xl p-1',
          expanded ? 'w-(--radix-dropdown-menu-trigger-width) min-w-56' : 'w-64',
        )}
      >
        <DropdownMenuLabel className="border-b border-border px-2.5 py-2 font-normal tracking-normal normal-case">
          <span className="block truncate text-sm font-medium text-foreground">{me.user.name}</span>
          <span className="block truncate text-xs font-normal text-muted-foreground">{me.user.email}</span>
        </DropdownMenuLabel>
        {DARK_MODE_ENABLED && (
          <div className="flex items-center justify-between gap-3 px-2.5 py-2">
            <span className="text-sm text-muted-foreground">Tema</span>
            <div
              role="group"
              aria-label="Tema"
              className="flex gap-0.5 rounded-lg border border-border p-0.5"
            >
              {(
                [
                  ['light', 'Claro', 'sun'],
                  ['dark', 'Escuro', 'moon'],
                ] as const
              ).map(([value, label, icon]) => (
                <button
                  key={value}
                  type="button"
                  title={label}
                  aria-label={label}
                  aria-pressed={theme === value}
                  onClick={() => setAppTheme(value)}
                  className="grid size-7 cursor-pointer place-items-center rounded-md border-0 bg-transparent text-(--sa-faint) transition-colors hover:text-foreground aria-pressed:bg-(--sa-alpha-2) aria-pressed:text-foreground"
                >
                  <Icon name={icon} size="xs" />
                </button>
              ))}
            </div>
          </div>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => navigate(hasOffice ? '/app/profile' : '/superadmin/profile')}>
          <Icon name="user" />
          Meu perfil
        </DropdownMenuItem>
        {hasOffice && (
          <DropdownMenuItem onSelect={() => navigate('/app/workspace')}>
            <Icon name="arrow-left" />
            Voltar ao app
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={onSignOut}>
          <Icon name="sign-out" />
          Sair
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Barra fina no topo enquanto a próxima página carrega (fallback do Suspense das rotas). */
function RouteProgress() {
  return (
    <div
      role="progressbar"
      aria-label="Carregando página"
      className="pointer-events-none fixed inset-x-0 top-0 z-50 h-0.5"
    >
      <div className="sa-page-progress h-full origin-left bg-primary" />
    </div>
  );
}

export function SuperAdminShell() {
  // Os tokens do console (styles/superadmin.css) valem só com o painel montado, inclusive nas gavetas e nos menus,
  // que são renderizados fora deste nó.
  useEffect(() => {
    document.documentElement.dataset.shell = 'superadmin';
    return () => {
      delete document.documentElement.dataset.shell;
    };
  }, []);
  // Criação e edição abrem em gavetas à direita: os avisos ficam no canto inferior esquerdo, sem cobrir o rodapé da
  // gaveta com o botão principal.
  useToastPosition('bottom-left');
  const [section, setSection] = useState<AdminSectionNav | null>(null);
  return (
    <AdminSectionProvider value={setSection}>
      <SuperAdminLayout section={section} />
    </AdminSectionProvider>
  );
}

function SuperAdminLayout({ section }: { section: AdminSectionNav | null }) {
  const me = useMe();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const signOut = useAdminSignOut();
  // Chat do suporte, como no app dos escritórios.
  // Na CLI não entra nenhum código de fora: ali se digita a senha do root (docs/modulos/cli.md).
  useSupportChat(pathname === '/superadmin/cli' ? null : me.supportChat, me.user);
  const [commandOpen, setCommandOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const items = visibleNav(me.user, '', me.features);
  const home = platformHome(me.user);
  const moreItems = items.filter((item) => !item.pinned);
  const moreActive = moreItems.some((item) => isNavItemActive(item, pathname));

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // Com a CLI aberta, o teclado é do terminal.
      if (document.documentElement.dataset.odsWorkspace) return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setCommandOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const canNewOffice =
    hasPlatformArea(me.user, 'CLIENTS') &&
    hasPlatformPermission(me.user.platformRole, 'platform.write', me.user);
  const actions = useMemo<CommandItem[]>(
    () => [
      ...(canNewOffice
        ? [
            {
              id: 'action:new-office',
              label: 'Novo escritório',
              icon: <Icon name="plus" />,
              group: 'Ações',
              keywords: 'criar cadastrar conta cliente',
              run: () => navigate('/superadmin/accounts?new=office'),
            },
          ]
        : []),
      {
        id: 'action:profile',
        label: 'Meu perfil',
        icon: <Icon name="user" />,
        group: 'Ações',
        keywords: 'conta senha',
        run: () => navigate(me.memberships.length > 0 ? '/app/profile' : '/superadmin/profile'),
      },
      ...(me.memberships.length > 0
        ? [
            {
              id: 'action:app',
              label: 'Voltar ao app',
              icon: <Icon name="arrow-left" />,
              group: 'Ações',
              keywords: 'escritório área de trabalho',
              run: () => navigate('/app/workspace'),
            },
          ]
        : []),
      {
        id: 'action:logout',
        label: 'Sair',
        icon: <Icon name="sign-out" />,
        group: 'Ações',
        keywords: 'logout encerrar sessão',
        run: () => {
          void signOut();
        },
      },
    ],
    [canNewOffice, me.memberships.length, navigate, signOut],
  );

  const searchButton = (
    <button
      type="button"
      aria-haspopup="dialog"
      onClick={() => setCommandOpen(true)}
      className="flex h-9 w-full cursor-pointer items-center gap-2 rounded-lg border border-border bg-card px-2.5 text-sm text-(--sa-faint) transition-colors outline-none hover:border-(--sa-slate-7) hover:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Icon name="search" size="xs" className="shrink-0" />
      <span className="min-w-0 flex-1 truncate text-left">Buscar…</span>
      <Kbd>{COMMAND_SHORTCUT}</Kbd>
    </button>
  );

  // Abas do tablet e do celular: 56 px com ícone e nome curto embaixo; a partir de 768 px, pílulas de 36 px só com o nome.
  const tab =
    'flex h-14 min-w-0 flex-col items-center justify-center gap-0.5 border-0 border-b-2 border-solid border-transparent bg-transparent text-[0.6875rem] font-medium text-muted-foreground no-underline transition-colors hover:text-foreground aria-[current=page]:border-primary aria-[current=page]:text-foreground md:h-9 md:shrink-0 md:flex-row md:rounded-full md:border-b-0 md:px-2.5 md:text-sm md:font-normal md:hover:bg-(--sa-alpha-2) md:aria-[current=page]:bg-(--sa-alpha-2) md:aria-[current=page]:font-medium [&_:is(svg,[data-symbol])]:size-5';

  return (
    <div
      style={{ '--shell-header-h': '3.5rem' } as CSSProperties}
      className="min-h-dvh bg-background text-foreground lg:flex lg:[--shell-header-h:0px]!"
    >
      <a className="skip-link" href="#conteudo">
        Pular para o conteúdo
      </a>

      {/* Menu lateral, a partir de 1024 px. */}
      <aside
        id="admin-navigation"
        aria-label="Menu do Console Admin"
        className="hidden border-0 border-r border-solid border-border bg-(--sa-sidebar) lg:sticky lg:top-0 lg:flex lg:h-dvh lg:w-52 lg:shrink-0 lg:flex-col"
      >
        <div className="shrink-0 px-4">
          <Brand home={home} />
        </div>
        <div className="shrink-0 px-3 pt-1">{searchButton}</div>
        <nav
          aria-label={section ? section.label : 'Destinos do painel'}
          className="min-h-0 flex-1 overflow-y-auto px-2 pt-3 pb-4"
        >
          {section ? (
            <>
              <ul className="m-0 mb-4 list-none p-0">
                <li>
                  <Link to={home} className={NAV_ITEM}>
                    <span aria-hidden className={NAV_ICON}>
                      <Icon name="arrow-left" />
                    </span>
                    <span>Voltar</span>
                  </Link>
                </li>
              </ul>
              <h2 className="m-0 mb-2 px-2.5 text-sm font-medium text-foreground">{section.label}</h2>
              <SectionLinks section={section} />
            </>
          ) : (
            <NavGroups items={items} />
          )}
        </nav>
        <div className="shrink-0 border-0 border-t border-solid border-border p-1">
          <AccountMenu expanded onSignOut={() => void signOut()} />
        </div>
      </aside>

      {/* Barra superior com a segunda linha de destinos, abaixo de 1024 px. A marca sai da tela e os destinos ficam. */}
      <header
        data-app-header=""
        className="sticky -top-14 z-30 border-0 border-b border-solid border-border bg-background lg:hidden"
      >
        <div className="flex flex-wrap items-center gap-x-3 px-[clamp(1rem,3vw,3rem)]">
          <Brand home={home} />
          <IconButton
            label="Buscar ou ir para"
            aria-haspopup="dialog"
            className="ml-auto"
            onClick={() => setCommandOpen(true)}
          >
            <Icon name="search" />
          </IconButton>
          <AccountMenu onSignOut={() => void signOut()} />
          <nav
            aria-label="Destinos do painel"
            className="grid w-full auto-cols-fr grid-flow-col md:flex md:gap-0.5 md:overflow-x-auto md:pb-2.5"
          >
            {items.map((item) => {
              const active = isNavItemActive(item, pathname);
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  aria-current={active ? 'page' : undefined}
                  className={cn(tab, !item.pinned && 'hidden sm:flex')}
                >
                  <span aria-hidden className="flex md:hidden">
                    {item.icon}
                  </span>
                  {item.tabLabel ? (
                    <>
                      <span className="md:hidden">{item.tabLabel}</span>
                      <span className="hidden md:inline">{item.label}</span>
                    </>
                  ) : (
                    <span className="max-w-full truncate">{item.label}</span>
                  )}
                </Link>
              );
            })}
            {moreItems.length > 0 && (
              <button
                type="button"
                aria-haspopup="dialog"
                aria-current={moreActive ? 'page' : undefined}
                onClick={() => setMoreOpen(true)}
                className={cn(tab, 'cursor-pointer sm:hidden')}
              >
                <Icon name="ellipsis-h" aria-hidden />
                Mais
              </button>
            )}
          </nav>
        </div>
      </header>

      <Sheet open={moreOpen} onOpenChange={setMoreOpen}>
        <SheetContent side="top" className="rounded-b-2xl px-[clamp(1rem,3vw,3rem)] pt-2 pb-4">
          <SheetTitle className="flex h-11 items-center text-xs font-medium tracking-wider text-(--sa-faint) uppercase">
            Mais
          </SheetTitle>
          <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
            {moreItems.map((item) => (
              <NavItemLink key={item.to} item={item} onNavigate={() => setMoreOpen(false)} />
            ))}
          </ul>
        </SheetContent>
      </Sheet>

      <main
        id="conteudo"
        tabIndex={-1}
        className="mx-auto w-full max-w-[120rem] min-w-0 flex-1 px-[clamp(1rem,3vw,3rem)] pt-6 pb-12 outline-none lg:pt-8 has-[>[data-full-bleed]]:max-w-none has-[>[data-full-bleed]]:p-0"
      >
        <RecoveryBoundary>
          <Suspense fallback={<RouteProgress />}>
            <Outlet />
          </Suspense>
        </RecoveryBoundary>
      </main>

      <SuperAdminCommandBar open={commandOpen} onOpenChange={setCommandOpen} actions={actions} />
    </div>
  );
}
