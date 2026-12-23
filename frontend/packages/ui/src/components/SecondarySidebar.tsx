import { Fragment, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@orvya/ui/lib/utils';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@orvya/ui/shadcn/dropdown-menu';
import { useTabMenu } from '@orvya/ui/hooks/use-tab-menu';
import { Icon } from './Icon';
import { TabContent, type TabItem, type TabLinkRenderer } from './Layout';

const ACTIVE_TAB = '.orvya-tab-bar .orvya-tab:is([aria-selected="true"], [aria-current="page"])';

/** A barra pode seguir na página sem aparecer (no processo, em tela estreita, as abas viram uma lista). */
const isShown = (el: HTMLElement) => {
  for (let node: HTMLElement | null = el; node; node = node.parentElement)
    if (getComputedStyle(node).display === 'none') return false;
  return true;
};

/** Aba ativa, à vista, da barra de abas mais próxima acima do conteúdo (fora dele). */
function findHostTab(own: HTMLElement) {
  for (let parent = own.parentElement; parent; parent = parent.parentElement) {
    const tabs = [...parent.querySelectorAll<HTMLElement>(ACTIVE_TAB)].filter(
      (el) => !own.contains(el) && !el.closest('.orvya-tab-ruler'),
    );
    if (tabs.length > 0) return tabs.find(isShown);
  }
  return undefined;
}

/**
 * Seções de uma página ou aba (17/12/2026, pedido do dono; antes, uma coluna de navegação à esquerda do conteúdo): em
 * todo o app, a aba ativa da barra de abas acima ganha a seta ▾, que abre as seções num menu suspenso (o item aberto
 * marcado), logo abaixo da aba e alinhado à esquerda dela; abre também com o mouse sobre a aba. O conteúdo começa com
 * o título da seção aberta; sem uma barra de abas à vista acima, o próprio título (com a seta) abre o menu. Com
 * `renderLink`, os itens são links de rota. Itens com `divider` ganham uma linha antes; o menu não tem títulos de grupo
 * (22/12/2026, pedido do dono).
 */
export function SecondarySidebar<K extends string>({
  items,
  value,
  onChange,
  renderLink,
  ariaLabel,
  children,
  className,
}: {
  items: TabItem<K>[];
  value: K;
  onChange?: (key: K) => void;
  renderLink?: TabLinkRenderer<K>;
  ariaLabel: string;
  children: ReactNode;
  className?: string;
}) {
  const root = useRef<HTMLDivElement>(null);
  // Lugar da seta dentro da aba ativa da barra de abas mais próxima acima (fora deste conteúdo).
  const [host, setHost] = useState<HTMLElement | null>(null);
  const { open, offsets, attach, onOpenChange, triggerRef, triggerProps, contentProps, itemProps } =
    useTabMenu();
  // Muda quando a largura da tela mostra ou esconde a barra de abas, e o menu troca de lugar (aba ou título).
  const [moved, setMoved] = useState(0);
  useLayoutEffect(() => {
    const own = root.current;
    if (!own) return;
    const tab = findHostTab(own);
    const recheck = () => {
      if (findHostTab(own) !== tab) setMoved((n) => n + 1);
    };
    window.addEventListener('resize', recheck);
    const stop = () => window.removeEventListener('resize', recheck);
    if (!tab) return stop;
    // A aba já declara as seções dela (TabItem.sectionMenu): a seta e o menu são os da aba; aqui fica só o título.
    if (tab.querySelector('[data-tab-sections]')) {
      setHost(tab);
      return () => {
        stop();
        setHost(null);
      };
    }
    const span = document.createElement('span');
    span.className = 'section-menu-host';
    tab.appendChild(span);
    setHost(span);
    const detach = attach(tab);
    return () => {
      stop();
      detach();
      span.remove();
      setHost(null);
    };
  }, [attach, moved]);

  const visible = items.filter((item) => !item.hidden);
  const current = visible.find((item) => item.key === value);
  const inTab = !!host;
  const menu = (trigger: ReactNode) => (
    <DropdownMenu modal={false} open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        sideOffset={inTab ? offsets.side : 4}
        alignOffset={inTab ? offsets.align : 0}
        collisionPadding={8}
        aria-label={ariaLabel}
        className="z-50 min-w-56 max-w-[calc(100vw-var(--space-5))]"
        {...contentProps}
      >
        {visible.map((item, index) => {
          const active = item.key === value;
          const content = (
            <>
              <TabContent item={item} sidebar />
              <Icon name="check" className={cn('ml-1 shrink-0', !active && 'invisible')} aria-hidden />
            </>
          );
          return (
            <Fragment key={item.key}>
              {item.divider && index > 0 && <DropdownMenuSeparator />}
              {renderLink ? (
                <DropdownMenuItem asChild {...itemProps}>
                  {renderLink(
                    item,
                    { className: 'no-underline', 'aria-current': active ? 'page' : undefined },
                    content,
                  )}
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem
                  {...itemProps}
                  aria-current={active || undefined}
                  onSelect={() => onChange?.(item.key)}
                >
                  {content}
                </DropdownMenuItem>
              )}
            </Fragment>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  // A aba tem o menu dela (seções declaradas): só o título aqui.
  const tabOwnsMenu = !!host && host.classList.contains('orvya-tab');
  return (
    <div ref={root} className={cn('flex min-w-0 flex-col gap-4', className)}>
      {host &&
        !tabOwnsMenu &&
        createPortal(
          menu(
            <span
              ref={(el) => {
                triggerRef.current = el;
              }}
              role="button"
              tabIndex={0}
              aria-label={`${ariaLabel}${current ? `: ${current.label}` : ''}`}
              {...triggerProps}
            >
              <Icon name="angle-down" aria-hidden />
            </span>,
          ),
          host,
        )}
      {/* Título da seção aberta; sem barra de abas à vista, ele mesmo abre o menu das seções. */}
      {host ? (
        current && <h2 className="section-page-title">{current.label}</h2>
      ) : (
        <h2 className="section-page-title">
          {menu(
            <button
              ref={(el) => {
                triggerRef.current = el;
              }}
              type="button"
              className="section-menu-button"
              aria-label={`${ariaLabel}${current ? `: ${current.label}` : ''}`}
            >
              {current ? current.label : ariaLabel}
              <Icon name="angle-down" aria-hidden />
            </button>,
          )}
        </h2>
      )}
      <div className="section-page-body flex min-w-0 flex-1 flex-col gap-4">{children}</div>
    </div>
  );
}
