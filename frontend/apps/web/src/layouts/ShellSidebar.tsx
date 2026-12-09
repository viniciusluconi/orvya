import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  Counter,
  HEADER_LOGO_OFFSET,
  IconButton,
  Logo,
  Tooltip,
  SIDEBAR_LOGO_WIDTH,
  useOverlayFocus,
  useModalNavigation,
} from '@orvya/ui';
import { MobileMenuButton, MobileNavigation } from './MobileNavigation';
import { ThemeToggle } from '@/components/ThemeToggle';
import { DARK_MODE_ENABLED } from '@/lib/theme';
import { Menu } from '@orvya/ui/icons';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from '@orvya/ui/shadcn/sidebar';
import { closeButtonClass, cn } from '@orvya/ui/lib/utils';

/**
 * Infraestrutura comum dos shells autenticados (escritório e Super Admin) sobre o `Sidebar` do shadcn.
 * - A partir de 1024px (`lg`) o menu é fixo e pode ser recolhido para exibir apenas ícones.
 * - Entre 768px e 1023px ele vira gaveta sobreposta ao conteúdo (abre pelo botão "Abrir menu").
 * - Abaixo de 768px a navegação ocupa a tela abaixo do cabeçalho.
 * A lateral ocupa a altura abaixo dos avisos do topo; no desktop, o cabeçalho começa à sua direita.
 */
const WIDE = '(min-width: 1024px)';
const subscribeWide = (change: () => void) => {
  const media = window.matchMedia?.(WIDE);
  media?.addEventListener('change', change);
  return () => media?.removeEventListener('change', change);
};
const readWide = () => window.matchMedia?.(WIDE).matches ?? true;

function useWide() {
  return useSyncExternalStore(subscribeWide, readWide, () => true);
}

/** Menu recolhido ou expandido no desktop, lembrado entre recargas (o escritório e o Super Admin usam a mesma escolha). */
const COLLAPSED_KEY = 'orvya.sidebar.collapsed';
function readCollapsed() {
  try {
    return window.localStorage.getItem(COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}
function writeCollapsed(collapsed: boolean) {
  try {
    window.localStorage.setItem(COLLAPSED_KEY, collapsed ? '1' : '0');
  } catch {
    /* armazenamento indisponível: vale só nesta aba */
  }
}

export function ShellProvider({
  headerHeight,
  topOffset = '0px',
  compact = false,
  sidebarWidth = 'var(--size-sidebar-w)',
  children,
}: {
  headerHeight: string;
  topOffset?: string;
  compact?: boolean;
  sidebarWidth?: string;
  children: ReactNode;
}) {
  const wide = useWide();
  const [drawer, setDrawer] = useState(false);
  const [expanded, setExpanded] = useState(() => !readCollapsed());
  const sidebarExpanded = expanded && !compact;
  return (
    <SidebarProvider
      open={wide ? sidebarExpanded : drawer}
      onOpenChange={(open) => {
        if (wide) {
          setExpanded(open);
          writeCollapsed(!open);
        } else setDrawer(open);
      }}
      style={
        {
          '--sidebar-width': sidebarWidth,
          '--shell-header-h': headerHeight,
          '--shell-top-offset': topOffset,
          '--shell-sidebar-width':
            wide && !sidebarExpanded ? 'var(--sidebar-width-icon)' : 'var(--sidebar-width)',
        } as CSSProperties
      }
      className="flex-col max-lg:[&_[data-slot=sidebar-gap]]:w-0"
    >
      {children}
    </SidebarProvider>
  );
}

/**
 * Botão do menu no cabeçalho, para a gaveta do tablet e do celular. No desktop o menu é fixo e o botão de recolher e
 * expandir fica no topo do próprio menu, no mesmo lugar nos dois estados.
 */
export function ShellMenuTrigger({ controls }: { controls: string }) {
  const { isMobile, open, openMobile, toggleSidebar } = useSidebar();
  const wide = useWide();
  if (wide) return null;
  if (isMobile) return <MobileMenuButton controls={controls} open={openMobile} onClick={toggleSidebar} />;
  return (
    <SidebarTrigger
      className="shrink-0"
      aria-label="Abrir menu"
      aria-controls={controls}
      aria-expanded={open}
    />
  );
}

/**
 * Contador em azul claro de um item do menu lateral, o mesmo no escritório e no Super Admin: à direita do item no menu
 * expandido (desde 08/12/2026; antes, logo depois do rótulo) e, no recuado, um selo sobre o ícone, como o do sino no cabeçalho, em vez de sumir. É o contador sólido
 * (`Counter solid`) em azul claro, o mesmo dos dias do calendário da área de trabalho; o vermelho fica para o sino.
 * `label` completa o nome do item para leitores de tela (ex.: "a tratar"); `className` vai para os dois contadores.
 */

export function ShellNavCount({
  count,
  label,
  className,
}: {
  count?: number;
  label?: string;
  className?: string;
}) {
  if (!count) return null;
  return (
    <>
      <span className="ml-auto shrink-0 group-data-[collapsible=icon]:hidden">
        <Counter value={count} tone="neutral" className={className} />
        <span className="sr-only"> {label}</span>
      </span>
      <span
        data-slot="nav-badge"
        className="pointer-events-none absolute top-0.5 right-0.5 hidden group-data-[collapsible=icon]:block"
      >
        <Counter value={count} tone="neutral" className={className} />
        <span className="sr-only"> {label}</span>
      </span>
    </>
  );
}

/** Navegação lateral com o landmark `nav` nomeado, fechando ao navegar. */
export function ShellSidebar({
  id,
  label,
  home = '/app/workspace',
  homeLabel = 'Orvya — Área de trabalho',
  className,
  footer,
  notice,
  invertedLogo,
  logo,
  headerClassName,
  children,
}: {
  id: string;
  label: string;
  home?: string;
  homeLabel?: string;
  className?: string;
  footer?: ReactNode;
  /** Aviso no fim do menu, acima do rodapé e visível também no menu recuado (ex.: teste grátis e assinatura). */ notice?: ReactNode;
  /** Logotipo claro, para menus de fundo escuro. */ invertedLogo?: boolean;
  /** Outro logo no topo do menu (ex.: SuperAdmin empilhado). */ logo?: ReactNode;
  headerClassName?: string;
  children: ReactNode;
}) {
  const { isMobile, open, openMobile, setOpen, setOpenMobile } = useSidebar();
  const wide = useWide();
  const drawer = !isMobile && !wide;
  const nav = useRef<HTMLElement>(null);
  const { pathname, search } = useLocation();
  const close = () => {
    if (isMobile) setOpenMobile(false);
    else if (!wide) setOpen(false);
  };
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    closeRef.current();
  }, [pathname, search]);
  const navigation = useModalNavigation({ open: drawer && open });
  useOverlayFocus({ open: navigation.state.active, content: nav, onClose: close, modal: true });
  const content = (
    <>
      {/* Sem respiro acima do primeiro item (desde 09/12/2026; antes, 4 px): o menu começa mais perto da logo. */}
      <SidebarContent className="gap-3 px-0 pt-0 pb-4 group-data-[collapsible=icon]:items-center group-data-[collapsible=icon]:[&_[data-sidebar=menu-button]>span:not([data-slot=icon],[data-slot=nav-badge])]:sr-only group-data-[collapsible=icon]:[&_[data-sidebar=menu-button]]:mx-auto">
        {children}
      </SidebarContent>
      {isMobile && DARK_MODE_ENABLED && (
        <div className="flex items-center justify-between px-4 py-2 text-sm">
          <span>Modo escuro</span>
          <ThemeToggle />
        </div>
      )}
      {notice}
      {footer && <SidebarFooter className="p-0 group-data-[collapsible=icon]:hidden">{footer}</SidebarFooter>}
    </>
  );
  if (isMobile)
    return (
      <MobileNavigation sidebar id={id} label={label} open={openMobile} onClose={close}>
        {content}
      </MobileNavigation>
    );
  return (
    <>
      {navigation.state.active && (
        <div aria-hidden className="fixed inset-0 z-40 bg-modal-overlay/40" onMouseDown={close} />
      )}
      <Sidebar
        collapsible={wide ? 'icon' : 'offcanvas'}
        className={cn(
          'top-(--shell-top-offset)! z-50 h-[calc(100svh-var(--shell-top-offset))]! group-data-[side=left]:border-r-0',
          drawer && open && 'shadow-none',
        )}
        inert={drawer && !navigation.state.active}
        style={drawer && open && !navigation.state.active ? { display: 'none' } : undefined}
      >
        <nav
          id={id}
          ref={nav}
          role={drawer ? 'dialog' : undefined}
          aria-modal={drawer && open ? true : undefined}
          data-overlay-layer={navigation.state.active ? '' : undefined}
          aria-label={label}
          tabIndex={-1}
          className={cn(
            'no-scrollbar flex min-h-0 w-full flex-1 flex-col overflow-x-hidden overflow-y-auto overscroll-contain border-sidebar-border outline-none *:shrink-0 md:border-r group-data-[collapsible=icon]:w-full',
            className,
          )}
        >
          {/* Recuado, o topo mantém a altura do expandido (os itens não mudam de lugar) e mostra só o botão de expandir. A logo e o
              botão ficam centrados na faixa do cabeçalho (os 8 px a mais vão embaixo, desde 26/11/2026); o deslocamento de 4 px
              da logo (HEADER_LOGO_OFFSET) compensa a perna do "y" e centra o símbolo e as letras. */}
          <SidebarHeader
            className={cn(
              'h-[calc(var(--shell-header-h)+8px)] shrink-0 flex-row items-center justify-between px-4 pt-0 pb-2 md:px-6 lg:pr-2',
              headerClassName,
              'group-data-[collapsible=icon]:h-[calc(var(--shell-header-h)+8px)] group-data-[collapsible=icon]:items-center group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0 group-data-[collapsible=icon]:pt-0 group-data-[collapsible=icon]:pb-2',
            )}
          >
            <Link
              to={home}
              data-slot="logo-link"
              className={cn(
                'flex min-w-0 items-center group-data-[collapsible=icon]:hidden',
                !logo && HEADER_LOGO_OFFSET,
              )}
              aria-label={homeLabel}
            >
              {logo ?? <Logo width={SIDEBAR_LOGO_WIDTH} inverted={invertedLogo} />}
            </Link>
            {wide && (
              <Tooltip content={open ? 'Recolher menu' : 'Expandir menu'} side={open ? 'bottom' : 'right'}>
                <SidebarTrigger
                  className="shrink-0 group-data-[collapsible=icon]:size-[38px]"
                  aria-label={open ? 'Recolher menu' : 'Expandir menu'}
                  aria-controls={id}
                  aria-expanded={open}
                />
              </Tooltip>
            )}
            {drawer && (
              <IconButton className={closeButtonClass} label="Fechar menu" onClick={close}>
                <Menu className="size-[16px]!" />
              </IconButton>
            )}
          </SidebarHeader>
          {content}
        </nav>
      </Sidebar>
    </>
  );
}
