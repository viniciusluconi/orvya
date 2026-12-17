import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@orvya/ui/lib/utils';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@orvya/ui/shadcn/dropdown-menu';
import { Icon } from './Icon';
import { TabContent, type TabItem, type TabLinkRenderer } from './Layout';

const ACTIVE_TAB = '.orvya-tab-bar .orvya-tab:is([aria-selected="true"], [aria-current="page"])';

/**
 * Seções de uma página ou aba (17/12/2026, pedido do dono; antes, uma coluna de navegação à esquerda do conteúdo): em
 * todo o app, a aba ativa da barra de abas acima ganha a seta ▾, que abre as seções num menu suspenso (o item aberto
 * marcado), logo abaixo da aba e alinhado à esquerda dela; abre também com o ponteiro sobre a aba. O conteúdo começa com
 * o título da seção aberta; sem uma barra de abas acima, o próprio título (com a seta) abre o menu. Com
 * `renderLink`, os itens são links de rota. Itens com `group` ganham o rótulo do grupo antes do primeiro deles e os com
 * `divider` uma linha antes.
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
  const tabRef = useRef<HTMLElement | null>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [offsets, setOffsets] = useState({ side: 4, align: 0 });
  const place = () => {
    const tab = tabRef.current?.getBoundingClientRect();
    const trigger = triggerRef.current?.getBoundingClientRect();
    if (tab && trigger) setOffsets({ side: tab.bottom - trigger.bottom + 4, align: tab.left - trigger.left });
  };
  const show = () => {
    clearTimeout(closeTimer.current);
    place();
    setOpen(true);
  };
  const hideSoon = () => {
    clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => setOpen(false), 180);
  };
  useEffect(() => () => clearTimeout(closeTimer.current), []);
  useLayoutEffect(() => {
    const own = root.current;
    if (!own) return;
    let tab: HTMLElement | undefined;
    for (let parent = own.parentElement; parent && !tab; parent = parent.parentElement) {
      tab = [...parent.querySelectorAll<HTMLElement>(ACTIVE_TAB)].find(
        (el) => !own.contains(el) && !el.closest('.orvya-tab-ruler'),
      );
    }
    if (!tab) return;
    // A aba já declara as seções dela (TabItem.sectionMenu): a seta e o menu são os da aba; aqui fica só o título.
    if (tab.querySelector('[data-tab-sections]')) {
      setHost(tab);
      return () => setHost(null);
    }
    const span = document.createElement('span');
    span.className = 'section-menu-host';
    tab.appendChild(span);
    tabRef.current = tab;
    setHost(span);
    // Com o ponteiro sobre a aba, o menu abre; saindo da aba e do menu, fecha.
    const enter = () => show();
    const leave = () => hideSoon();
    tab.addEventListener('pointerenter', enter);
    tab.addEventListener('pointerleave', leave);
    return () => {
      tab.removeEventListener('pointerenter', enter);
      tab.removeEventListener('pointerleave', leave);
      span.remove();
      tabRef.current = null;
      setHost(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const visible = items.filter((item) => !item.hidden);
  const current = visible.find((item) => item.key === value);
  const inTab = !!host;
  const menu = (trigger: ReactNode) => (
    <DropdownMenu
      modal={false}
      open={open}
      onOpenChange={(next) => (next ? show() : setOpen(false))}
    >
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        sideOffset={inTab ? offsets.side : 4}
        alignOffset={inTab ? offsets.align : 0}
        collisionPadding={8}
        aria-label={ariaLabel}
        className="z-50 min-w-56 max-w-[calc(100vw-var(--space-5))]"
        onPointerEnter={() => clearTimeout(closeTimer.current)}
        onPointerLeave={() => {
          if (inTab) hideSoon();
        }}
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
              {item.group && item.group !== visible[index - 1]?.group && (
                <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">{item.group}</DropdownMenuLabel>
              )}
              {renderLink ? (
                <DropdownMenuItem asChild>
                  {renderLink(
                    item,
                    { className: 'no-underline', 'aria-current': active ? 'page' : undefined },
                    content,
                  )}
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem aria-current={active || undefined} onSelect={() => onChange?.(item.key)}>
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
              className="section-menu-trigger"
              // A seta fica dentro da aba: o clique não troca de aba nem segue o link dela.
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
              }}
            >
              <Icon name="angle-down" aria-hidden />
            </span>,
          ),
          host,
        )}
      {/* Título da seção aberta; sem barra de abas acima, ele mesmo abre o menu das seções. */}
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
