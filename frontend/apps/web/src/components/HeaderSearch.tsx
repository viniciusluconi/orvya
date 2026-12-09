import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowRightIcon } from '@orvya/ui/icons';
import { Button, highlight, Modal, Popover, SearchBox } from '@orvya/ui';
import { parseMatterRecordNumber } from '@orvya/shared';
import { cn } from '@orvya/ui/lib/utils';
import { Command, CommandItem, CommandList } from '@orvya/ui/shadcn/command';
import { api } from '@/lib/api';
import { useDebounced } from '@/lib/useDebounced';
import { useMe } from '@/lib/auth';
import type { SearchResult } from '@/modules/search/types';

/** Valor do `Command` sem opção ativa (nenhum item tem esse valor). */
const NONE = '-';

export type HeaderSearchResult = Omit<SearchResult, 'type'> & { type: string };

/** Troca a origem dos resultados mantendo o mesmo campo e a mesma lista. Sem histórico e sem página de resultados. */
export interface HeaderSearchSource {
  key: string;
  hint: string;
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
  const term = text.trim();
  const debounced = useDebounced(term, 250);
  const canSearch = term.length >= 2 || (!source && parseMatterRecordNumber(term) !== null);
  const showAll = !source && canSearch;
  // Sem termo não há o que sugerir (desde 09/12/2026, sem as pesquisas recentes): a lista só abre com algo digitado,
  // ou com a dica de uma origem própria (a busca do painel).
  const show = open && (!!term || !!source);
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
  const optionCount = term ? results.length + (showAll ? 1 : 0) : 0;
  // Opções navegáveis na ordem do DOM: resultados e, por último, "Ver todos os resultados".
  const option = (index: number) =>
    list?.querySelectorAll<HTMLElement>('[cmdk-item]:not([aria-disabled="true"])')[index];

  useEffect(() => {
    setOpen(false);
    setActive(-1);
  }, [location.pathname, location.search]);
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k') return;
      const input = form.current?.querySelector('input');
      if (!input || input.getClientRects().length === 0) return;
      event.preventDefault();
      input.focus();
      setOpen(true);
    };
    document.addEventListener('keydown', shortcut);
    return () => document.removeEventListener('keydown', shortcut);
  }, []);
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
    const result = results[index];
    if (!result) return;
    setOpen(false);
    setText('');
    setActive(-1);
    navigate(result.link);
  };
  const message = !term
    ? (source?.hint ?? null)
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
        // O mesmo respiro dos menus e das listas de opções: 4 px em volta, para o destaque arredondado das opções não
        // encostar nas bordas do painel.
        className={cn('rounded-none p-1', active < 0 && 'header-search-no-active')}
        shouldFilter={false}
        value={active >= 0 ? `opcao-${active}` : NONE}
        onValueChange={(value) => {
          const index = Number(value.replace('opcao-', ''));
          if (value.startsWith('opcao-') && Number.isFinite(index)) setActive(index);
        }}
      >
        <CommandList
          ref={setList}
          label="Sugestões de pesquisa"
          aria-busy={pending || undefined}
          className="p-0"
        >
          {message && (
            <CommandItem disabled value="mensagem">
              {message}
            </CommandItem>
          )}
          {term &&
            results.map((result, index) => (
              <CommandItem
                key={`${result.type}:${result.id}`}
                value={`opcao-${index}`}
                className="cursor-pointer flex-col items-start gap-0.5 [overflow-wrap:anywhere]"
                onMouseDown={keepFocus}
                onSelect={() => choose(index)}
              >
                {/* Texto dos resultados no peso 300; o `highlight` deixa em 600 o que a pessoa digitou. */}
                <span className="text-sm font-light text-foreground">{highlight(result.title, term)}</span>
                <span className="flex flex-wrap items-center gap-2 text-xs font-light text-muted-foreground">
                  <span className="sr-only">{result.typeLabel}</span>
                  {result.subtitle && <span>{highlight(result.subtitle, term)}</span>}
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
        // 420 px (desde 09/12/2026; antes, os 565 px da barra da Central de Ajuda), sem crescer no hover nem no foco.
        !inlineResults && 'md:w-[420px]',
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
