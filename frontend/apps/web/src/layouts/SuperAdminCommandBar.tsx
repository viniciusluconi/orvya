import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Icon } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@orvya/ui/shadcn/dialog';
import { hasFullPlatformAccess, INVOICE_STATUS_LABEL, TENANT_STATUS_LABEL } from '@orvya/shared';
import { api } from '@/lib/api';
import { useMe } from '@/lib/auth';
import { money } from '@/lib/format';
import { visibleNav } from './superAdminNav';

interface SearchResults {
  tenants: { id: string; name: string; slug: string; status: string }[];
  users: { id: string; name: string; email: string }[];
  invoices: {
    id: string;
    asaasPaymentId: string | null;
    tenantName: string;
    value: string;
    status: string;
  }[];
}

/** Uma linha da barra de comandos: um destino do menu, uma ação ou um registro encontrado na pesquisa. */
export interface CommandItem {
  id: string;
  label: string;
  hint?: string | null;
  icon: ReactNode;
  /** Rótulo do grupo em que a linha aparece. */
  group: string;
  keywords?: string;
  run: () => void;
}

const normalize = (value: string) => value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Tecla da barra de comandos no sistema do usuário. */
export const COMMAND_SHORTCUT =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)
    ? '⌘K'
    : 'Ctrl K';

export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <kbd
      className={cn(
        'inline-flex h-5 min-w-5 items-center justify-center rounded-md border border-border px-1 font-sans text-xs text-muted-foreground',
        className,
      )}
    >
      {children}
    </kbd>
  );
}

/** Registros da pesquisa do painel (escritórios, usuários e cobranças), só para quem tem acesso total. */
function useRecordSearch(term: string, enabled: boolean) {
  const [state, setState] = useState<{ term: string; data: SearchResults | null; loading: boolean }>({
    term: '',
    data: null,
    loading: false,
  });
  useEffect(() => {
    const query = term.trim();
    if (!enabled || query.length < 2) {
      setState({ term: query, data: null, loading: false });
      return;
    }
    setState((previous) => ({ ...previous, loading: true }));
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      api
        .get<SearchResults>('/superadmin/search', { q: query }, { signal: controller.signal })
        .then((data) => setState({ term: query, data, loading: false }))
        .catch(() => {
          if (!controller.signal.aborted) setState({ term: query, data: null, loading: false });
        });
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [term, enabled]);
  return state;
}

/**
 * Barra de comandos do console do Chatwoot: abre com ⌘K / Ctrl K ou pelo campo do menu, no alto da tela. Lista os
 * destinos do menu, as ações rápidas e, digitando, os escritórios, usuários e cobranças encontrados. Setas movem a
 * seleção, Enter abre e Esc fecha.
 */
export function SuperAdminCommandBar({
  open,
  onOpenChange,
  actions,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  actions: CommandItem[];
}) {
  const me = useMe();
  const navigate = useNavigate();
  const full = hasFullPlatformAccess(me.user);
  const [term, setTerm] = useState('');
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const search = useRecordSearch(term, open && full);

  useEffect(() => {
    if (!open) {
      setTerm('');
      setActive(0);
    }
  }, [open]);

  const items = useMemo<CommandItem[]>(() => {
    const query = normalize(term.trim());
    const matches = (item: { label: string; keywords?: string; hint?: string | null }) =>
      !query || normalize(`${item.label} ${item.keywords ?? ''} ${item.hint ?? ''}`).includes(query);
    const go = (to: string) => () => navigate(to);
    const pages: CommandItem[] = visibleNav(me.user, '', me.features).map((item) => ({
      id: `page:${item.to}`,
      label: item.label,
      hint: item.group ?? null,
      icon: item.icon,
      group: 'Ir para',
      keywords: item.keywords,
      run: go(item.to),
    }));
    const records: CommandItem[] = search.data
      ? [
          ...search.data.tenants.map((t) => ({
            id: `tenant:${t.id}`,
            label: t.name,
            hint: TENANT_STATUS_LABEL[t.status as keyof typeof TENANT_STATUS_LABEL] ?? t.status,
            icon: <Icon name="landmark" />,
            group: 'Escritórios',
            run: go(`/superadmin/accounts/offices/${t.id}`),
          })),
          ...search.data.users.map((u) => ({
            id: `user:${u.id}`,
            label: u.name,
            hint: u.email,
            icon: <Icon name="user" />,
            group: 'Usuários',
            run: go(`/superadmin/accounts/users/${u.id}`),
          })),
          ...search.data.invoices.map((i) => ({
            id: `invoice:${i.id}`,
            label: `${i.tenantName} · ${money(i.value)}`,
            hint: INVOICE_STATUS_LABEL[i.status as keyof typeof INVOICE_STATUS_LABEL] ?? i.status,
            icon: <Icon name="receipt" />,
            group: 'Cobranças',
            run: go(`/superadmin/billing/invoices/${i.id}`),
          })),
        ]
      : [];
    return [...pages.filter(matches), ...actions.filter(matches), ...records];
  }, [term, me.user, me.features, actions, search.data, navigate]);

  useEffect(() => {
    setActive(0);
  }, [term]);
  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[data-command-index="${active}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const choose = (item: CommandItem | undefined) => {
    if (!item) return;
    onOpenChange(false);
    item.run();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive((index) => (items.length ? (index + 1) % items.length : 0));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((index) => (items.length ? (index - 1 + items.length) % items.length : 0));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      choose(items[active]);
    }
  };

  const groups = items.reduce<{ label: string; entries: { item: CommandItem; index: number }[] }[]>(
    (list, item, index) => {
      const last = list[list.length - 1];
      if (last?.label === item.group) last.entries.push({ item, index });
      else list.push({ label: item.group, entries: [{ item, index }] });
      return list;
    },
    [],
  );
  const searching = search.loading && term.trim().length >= 2;
  const activeId = items[active] ? `command-${items[active].id}` : undefined;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        aria-describedby={undefined}
        className="mt-4 mb-auto w-[calc(100%-2rem)] max-w-xl gap-0 self-start overflow-hidden rounded-2xl p-0 shadow-xl sm:mt-24 sm:max-w-xl"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement)
            .querySelector<HTMLInputElement>('[data-command-input]')
            ?.focus();
        }}
      >
        <DialogTitle className="sr-only">Barra de comandos</DialogTitle>
        <DialogDescription className="sr-only">
          Ir para uma página, executar uma ação ou buscar escritórios, usuários e cobranças.
        </DialogDescription>
        <div className="flex h-12 items-center gap-2.5 border-b border-border px-4">
          <Icon name="search" size="xs" className="shrink-0 text-(--sa-faint)" />
          <input
            data-command-input
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls="sa-command-list"
            aria-activedescendant={activeId}
            aria-label="Buscar ou ir para"
            placeholder={
              full ? 'Buscar páginas, escritórios, usuários e cobranças…' : 'Buscar páginas e ações…'
            }
            autoComplete="off"
            spellCheck={false}
            value={term}
            onChange={(event) => setTerm(event.target.value)}
            onKeyDown={onKeyDown}
            className="min-w-0 flex-1 border-0 bg-transparent p-0 text-sm text-foreground outline-none placeholder:text-(--sa-faint) focus:ring-0"
          />
          <Kbd>esc</Kbd>
        </div>
        <div
          ref={listRef}
          id="sa-command-list"
          role="listbox"
          aria-label="Comandos"
          className="max-h-[60dvh] overflow-y-auto px-2 pb-2"
        >
          {groups.map((group) => (
            <div key={group.label} role="group" aria-label={group.label}>
              <p className="m-0 px-3 pt-3 pb-1.5 text-xs font-medium tracking-wider text-(--sa-faint) uppercase">
                {group.label}
              </p>
              {group.entries.map(({ item, index }) => (
                <div
                  key={item.id}
                  id={`command-${item.id}`}
                  role="option"
                  aria-selected={index === active}
                  data-command-index={index}
                  onMouseMove={() => setActive(index)}
                  onClick={() => choose(item)}
                  className="flex min-h-10 cursor-pointer items-center gap-2.5 rounded-full px-3 text-sm text-foreground aria-selected:bg-(--sa-alpha-2) [&_:is(svg,[data-symbol])]:size-4 [&_:is(svg,[data-symbol])]:shrink-0"
                >
                  <span className="flex text-(--sa-faint)">{item.icon}</span>
                  <span className="min-w-0 truncate">{item.label}</span>
                  {item.hint && (
                    <span className="ml-auto min-w-0 shrink truncate pl-3 text-xs text-muted-foreground">
                      {item.hint}
                    </span>
                  )}
                </div>
              ))}
            </div>
          ))}
          {searching && (
            <div className="space-y-4 px-3 py-4" aria-hidden>
              {[0, 1, 2].map((row) => (
                <div key={row} className="flex items-center gap-2.5">
                  <span className="size-4 animate-pulse rounded bg-muted" />
                  <span className="h-3 w-48 animate-pulse rounded bg-muted" />
                </div>
              ))}
            </div>
          )}
          {!items.length && !searching && (
            <p className="m-0 px-3 py-8 text-center text-sm text-muted-foreground">Nada encontrado.</p>
          )}
        </div>
        <footer className="flex items-center gap-4 border-t border-border px-4 py-2 text-xs text-(--sa-faint) max-md:hidden">
          <span className="inline-flex items-center gap-1.5">
            <Kbd>↑↓</Kbd>navegar
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Kbd>↵</Kbd>abrir
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Kbd>esc</Kbd>fechar
          </span>
        </footer>
      </DialogContent>
    </Dialog>
  );
}
