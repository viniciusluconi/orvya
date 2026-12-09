import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowRightIcon, HistoryIcon, Trash2 } from '@orvya/ui/icons';
import { Button, IconButton, highlight, Icon, Modal, Popover, SearchBox } from '@orvya/ui';
import { parseMatterRecordNumber } from '@orvya/shared';
import { cn } from '@orvya/ui/lib/utils';
import { Command, CommandItem, CommandList } from '@orvya/ui/shadcn/command';
import { api } from '@/lib/api';
import { useDebounced } from '@/lib/useDebounced';
import { useMe } from '@/lib/auth';
import { readRecentSearches, writeRecentSearches, recentItemsKey, type RecentItem } from './recentSearches';
import type { SearchResult } from '@/modules/search/types';

/** Valor do `Command` sem opção ativa (nenhum item tem esse valor). */
const NONE = '-';
const RESULT_ICONS = {
  task: 'check-circle',
  deadline: 'stopwatch',
  hearing: 'gavel',
  event: 'calendar-alt',
  lawsuit: 'gavel',
  case: 'folder',
  appeal: 'layer-group',
  incident: 'sitemap',
  consultation: 'comment-alt',
  contact: 'user',
} as const;

export type HeaderSearchResult = Omit<SearchResult, 'type'> & { type: string };

/** Troca a origem dos resultados mantendo o mesmo campo e a mesma lista. Sem histórico e sem página de resultados. */
export interface HeaderSearchSource {
  key: string;
  hint: string;
  icons: Record<string, string>;
  search: (term: string, signal: AbortSignal) => Promise<HeaderSearchResult[]>;
}

/**
 * Busca dos cabeçalhos no celular: o destino escolhido fecha o modal tanto no escritório quanto no painel. No celular o
 * modal fica preso ao topo: o campo não pula enquanto os resultados crescem, e a lista fica acima do teclado.
 */
export function useMobileHeaderSearch(source?: HeaderSearchSource) {
  const { key } = useLocation();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [key]);
  return {
    show: () => setOpen(true),
    dialog: (
      <Modal
        open={open}
        title={source ? 'Pesquisar no painel' : 'Pesquisar no escritório'}
        onClose={() => setOpen(false)}
      >
        <HeaderSearch source={source} inlineResults />
      </Modal>
    ),
  };
}

/**
 * Pesquisa global do cabeçalho: o campo fica no cabeçalho (combobox) e as sugestões num `Popover`
 * com `Command`. O teclado é tratado aqui para manter o comportamento original: nenhuma sugestão vem
 * pré-selecionada, Enter sem sugestão ativa abre a página de resultados e Esc fecha só a lista.
 */
export function HeaderSearch({
  className,
  source,
  inlineResults,
}: {
  className?: string;
  source?: HeaderSearchSource;
  inlineResults?: boolean;
}) {
  const me = useMe();
  const navigate = useNavigate();
  const location = useLocation();
  const form = useRef<HTMLFormElement>(null);
  const [list, setList] = useState<HTMLDivElement | null>(null);
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const historyKey = recentItemsKey(me.user.id, me.tenant?.id ?? null);
  const [history, setHistory] = useState(() => ({ key: historyKey, items: readRecentSearches(historyKey) }));
  const recent = !source && history.key === historyKey ? history.items : [];
  useEffect(() => {
    setHistory({ key: historyKey, items: readRecentSearches(historyKey) });
  }, [historyKey]);
  const saveRecent = (items: RecentItem[]) =>
    setHistory({ key: historyKey, items: writeRecentSearches(historyKey, items) });
  const remember = (value: RecentItem) => saveRecent([value, ...readRecentSearches(historyKey)]);
  const term = text.trim();
  const debounced = useDebounced(term, 250);
  const canSearch = term.length >= 2 || (!source && parseMatterRecordNumber(term) !== null);
  const showAll = !source && canSearch;
  const show = open;
  const query = useQuery({
    queryKey: ['search', 'header', source?.key, me.user.id, me.tenant?.id, debounced],
    queryFn: ({ signal }: { signal: AbortSignal }): Promise<HeaderSearchResult[]> =>
      source
        ? source.search(debounced, signal)
        : api.get<SearchResult[]>('/search', { q: debounced, type: 'all', limit: 3 }, { signal }),
    enabled: show && canSearch && debounced === term,
    staleTime: 30_000,
    retry: false,
  });
  const pending = canSearch && (debounced !== term || query.isFetching);
  const results = !pending && debounced === term ? (query.data ?? []).slice(0, source ? 12 : 8) : [];
  const optionCount = term ? results.length + (showAll ? 1 : 0) : recent.length;
  // Opções navegáveis na ordem do DOM: resultados e, por último, "Ver todos os resultados".
  const option = (index: number) =>
    list?.querySelectorAll<HTMLElement>('[cmdk-item]:not([aria-disabled="true"])')[index];

  useEffect(() => {
    setOpen(false);
    setActive(-1);
  }, [location.pathname, location.search]);
  useEffect(() => {
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (form.current?.contains(target) || list?.closest('[data-slot="popover-content"]')?.contains(target))
        return;
      setOpen(false);
      setActive(-1);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [list]);
  useEffect(() => {
    if (show && active >= 0) option(active)?.scrollIntoView?.({ block: 'nearest' });
  });

  const allResults = (searchTerm = term) => {
    if (source) {
      if (results.length) choose(0);
      return;
    }
    if (searchTerm === term && !canSearch) return;
    if (!searchTerm) return;
    setOpen(false);
    setActive(-1);
    navigate(`/app/search?q=${encodeURIComponent(searchTerm)}`);
  };
  const choose = (index: number) => {
    if (term && index >= results.length) {
      allResults();
      return;
    }
    const result = term ? results[index] : recent[index];
    if (!result) return;
    if (!source) remember(result as RecentItem);
    setOpen(false);
    setText('');
    setActive(-1);
    navigate(result.link);
  };
  const message = !term
    ? source
      ? source.hint
      : recent.length
        ? null
        : 'Nenhum item recente.'
    : !canSearch
      ? source
        ? 'Digite ao menos 2 caracteres.'
        : 'Digite ao menos 2 caracteres ou o número da ficha.'
      : pending
        ? 'Pesquisando…'
        : query.isError
          ? 'Não foi possível carregar a pesquisa.'
          : results.length === 0
            ? 'Nenhum resultado encontrado.'
            : null;
  const keepFocus = (event: { preventDefault: () => void }) => event.preventDefault();

  const field = (
    <SearchBox
      appearance="outline"
      inputLabel="Pesquisar"
      role="combobox"
      aria-autocomplete="list"
      aria-expanded={show}
      aria-controls={show ? list?.id : undefined}
      aria-activedescendant={show && active >= 0 ? option(active)?.id : undefined}
      className="w-full"
      value={text}
      maxLength={100}
      clearOnEscape={false}
      onClick={() => setOpen(true)}
      onFocus={() => setOpen(true)}
      onChange={(next) => {
        setText(next);
        setActive(-1);
        setOpen(true);
      }}
      onKeyDown={(event) => {
        if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && (optionCount > 0 || canSearch)) {
          event.preventDefault();
          setOpen(true);
          setActive((value) =>
            event.key === 'ArrowDown'
              ? Math.min(value + 1, optionCount - 1)
              : value < 0
                ? optionCount - 1
                : Math.max(0, value - 1),
          );
        } else if (event.key === 'Enter' && show && active >= 0 && !pending) {
          event.preventDefault();
          choose(active);
        } else if (event.key === 'Escape' && show) {
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
          setActive(-1);
        }
      }}
    />
  );
  const suggestions = (
    <>
      <Command
        className="rounded-none py-1"
        shouldFilter={false}
        value={active >= 0 ? `opcao-${active}` : NONE}
        onValueChange={(value) => {
          const index = Number(value.replace('opcao-', ''));
          if (value.startsWith('opcao-') && Number.isFinite(index)) setActive(index);
        }}
      >
        {!term && (
          <div className="px-2 py-2 text-xs font-normal text-muted-foreground">Pesquisas recentes</div>
        )}
        <CommandList
          ref={setList}
          label="Sugestões de pesquisa"
          aria-busy={pending || undefined}
          className="py-0"
        >
          {message && (
            <CommandItem disabled value="mensagem">
              {message}
            </CommandItem>
          )}
          {!term &&
            recent.map((value, index) => (
              <div key={`${value.type}:${value.id}`} className="header-search-recent-row group/recent">
                <CommandItem
                  value={`opcao-${index}`}
                  className="min-w-0 flex-1 gap-3 px-2 py-3"
                  onMouseDown={keepFocus}
                  onSelect={() => choose(index)}
                >
                  <HistoryIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="min-w-0 truncate">{value.title}</span>
                </CommandItem>
                <IconButton
                  label={`Excluir item recente: ${value.title}`}
                  className="header-search-recent-remove mr-2 shrink-0"
                  onMouseDown={keepFocus}
                  onClick={(event) => {
                    event.stopPropagation();
                    saveRecent(recent.filter((item) => item.type !== value.type || item.id !== value.id));
                    setActive(-1);
                  }}
                >
                  <Trash2 aria-hidden />
                </IconButton>
              </div>
            ))}
          {term &&
            results.map((result, index) => (
              <CommandItem
                key={`${result.type}:${result.id}`}
                value={`opcao-${index}`}
                className="cursor-pointer flex-col items-start gap-0.5 [overflow-wrap:anywhere]"
                onMouseDown={keepFocus}
                onSelect={() => choose(index)}
              >
                <span className="text-sm text-foreground">{highlight(result.title, term)}</span>
                <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <Icon
                    name={
                      ((source?.icons ?? RESULT_ICONS) as Record<string, string>)[
                        result.type
                      ] as ComponentProps<typeof Icon>['name']
                    }
                    size="xs"
                    aria-label={result.typeLabel}
                    title={result.typeLabel}
                    className="shrink-0"
                  />
                  {result.subtitle && <span>{result.subtitle}</span>}
                </span>
              </CommandItem>
            ))}
          {term && showAll && (
            <CommandItem
              value={`opcao-${results.length}`}
              className="cursor-pointer justify-between text-primary-text data-[selected=true]:text-primary-text-hover"
              onMouseDown={keepFocus}
              onSelect={() => allResults()}
            >
              <span className="min-w-0 [overflow-wrap:anywhere]">
                Ver todos os resultados para “<b className="font-semibold">{term}</b>”
              </span>{' '}
              <ArrowRightIcon />
            </CommandItem>
          )}
        </CommandList>
      </Command>
      {canSearch && query.isError && (
        <Button
          type="button"
          variant="link"
          size="sm"
          onMouseDown={keepFocus}
          onClick={() => void query.refetch()}
        >
          Tentar novamente
        </Button>
      )}
    </>
  );
  return (
    <form
      ref={form}
      className={cn(
        'header-search relative w-full min-w-0 max-w-full shrink',
        // Sempre no tamanho expandido (480 px), sem crescer no hover nem no foco (desde 26/11/2026).
        !inlineResults && 'md:w-(--size-search-header-w)',
        className,
      )}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node)) setOpen(false);
      }}
      role="search"
      aria-label="Pesquisa global"
      onSubmit={(event) => {
        event.preventDefault();
        allResults();
      }}
    >
      {field}
      {/* No celular os resultados rolam no corpo do próprio diálogo: não ficam cortados por um popover dentro dele. */}
      {inlineResults ? (
        show && <div className="header-search-results">{suggestions}</div>
      ) : (
        <Popover
          variant="filter"
          anchor={form}
          open={show}
          onClose={() => setOpen(false)}
          label="Sugestões de pesquisa"
          matchWidth
          portalContainer={form.current}
          sideOffset={0}
          className="header-search-results"
        >
          {suggestions}
        </Popover>
      )}
    </form>
  );
}
