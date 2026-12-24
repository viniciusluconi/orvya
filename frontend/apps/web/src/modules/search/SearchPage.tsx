import type { ReactNode } from 'react';
import { plural } from '@/lib/format';
import { SearchBox } from '@orvya/ui';
import { TabPanel } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { parseMatterRecordNumber } from '@orvya/shared';
import {
  Badge,
  Button,
  EmptyState,
  Icon,
  PageHeader,
  Pagination,
  Sub,
  Table,
  TableCount,
  Tabs,
  type BadgeTone,
} from '@orvya/ui';
import { api } from '@/lib/api';
import { toCursorPage, usePagedQuery, type CursorPage } from '@/lib/usePagedQuery';
import type { SearchResult, SearchType } from './types';

const TABS: { key: SearchType; label: string; icon: ReactNode }[] = [
  { key: 'all', label: 'Todos', icon: <Icon name="search" /> },
  { key: 'task', label: 'Tarefas', icon: <Icon name="clipboard-list" /> },
  { key: 'deadline', label: 'Prazos', icon: <Icon name="stopwatch" /> },
  { key: 'hearing', label: 'Audiências', icon: <Icon name="gavel" /> },
  { key: 'event', label: 'Eventos', icon: <Icon name="calendar-alt" /> },
  { key: 'lawsuit', label: 'Judiciais', icon: <Icon name="landmark" /> },
  { key: 'case', label: 'Extrajudiciais', icon: <Icon name="briefcase" /> },
  { key: 'appeal', label: 'Recursos', icon: <Icon name="layer-group" /> },
  { key: 'incident', label: 'Desdobramentos', icon: <Icon name="sitemap" /> },
  { key: 'consultation', label: 'Atendimentos', icon: <Icon name="user-calendar" /> },
  { key: 'contact', label: 'Contatos', icon: <Icon name="user" /> },
];
const TONE: Partial<Record<SearchResult['type'], BadgeTone>> = {
  task: 'primary',
  deadline: 'danger',
  hearing: 'warning',
  event: 'success',
  contact: 'neutral',
  consultation: 'info',
  lawsuit: 'primary',
  case: 'primary',
};

/** Página com o total de cada tipo; a API anterior a `totals` responde só a lista. */
type SearchPageData = CursorPage<SearchResult> & { totals?: Partial<Record<SearchResult['type'], number>> };

/** Resultados por tipo na aba Todos; as outras abas paginam. */
const PER_TYPE = 20;

/** Resultados da busca global (doc 01 §1.2 / F-21). */
export default function SearchPage() {
  const [sp, setSp] = useSearchParams();
  const navigate = useNavigate();
  const openResult = (result: SearchResult) => navigate(result.link);
  const q = (sp.get('q') ?? '').trim();
  const type = (TABS.some((t) => t.key === sp.get('type')) ? sp.get('type') : 'all') as SearchType;
  const [text, setText] = useState(q);
  const canSearch = q.length >= 2 || parseMatterRecordNumber(q) !== null;
  useEffect(() => setText(q), [q]);
  const { query, rows, total, data, pagination } = usePagedQuery({
    queryKey: ['search', q, type],
    queryFn: async (page, signal, offset): Promise<SearchPageData> => {
      const params = type === 'all' ? { limit: PER_TYPE } : page;
      const res = await api.get<SearchResult[] | SearchPageData>(
        '/search',
        { q, type, totals: 1, ...params },
        { signal },
      );
      return Array.isArray(res) && type === 'all'
        ? { items: res, total: res.length }
        : toCursorPage(res, offset, page.limit);
    },
    enabled: canSearch,
  });
  // Na aba Todos, os tipos com mais resultados do que os mostrados: a aba de cada um traz todos.
  const cut =
    type === 'all'
      ? TABS.filter((t) => t.key !== 'all' && (data?.totals?.[t.key as SearchResult['type']] ?? 0) > PER_TYPE)
      : [];
  const set = (k: string, v: string) => {
    const n = new URLSearchParams(sp);
    if (v) n.set(k, v);
    else n.delete(k);
    setSp(n, { replace: k === 'type' });
  };
  return (
    <>
      <PageHeader title="Resultados da pesquisa" />
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          set('q', text.trim());
        }}
        className="mb-5 max-w-full"
      >
        <SearchBox
          inputLabel="Pesquisar"
          value={text}
          onChange={(value) => setText(value)}
          onClear={() => {
            setText('');
            set('q', '');
          }}
        />
      </form>
      <Tabs<SearchType>
        idPrefix="tabs-searchpage-1"
        value={type}
        onChange={(k) => set('type', k === 'all' ? '' : k)}
        items={TABS}
        ariaLabel="Tipos de resultado"
      />
      <TabPanel idPrefix="tabs-searchpage-1" value={type}>
        <div className="mt-5">
          {!canSearch ? (
            <EmptyState
              compact
              illustration="search"
              title="Digite ao menos 2 caracteres"
              description="Ou o número da ficha do processo."
            />
          ) : (
            <>
              {!query.isLoading && !query.isError && (
                <TableCount>
                  {plural(total, 'resultado', 'resultados')} para “{q}”
                </TableCount>
              )}
              <Table<SearchResult>
                caption="Resultados da pesquisa"
                rows={rows}
                loading={query.isLoading}
                error={
                  query.isError ? (
                    <ErrorCard error={query.error} onRetry={() => query.refetch()} />
                  ) : undefined
                }
                rowKey={(r) => `${r.type}:${r.id}`}
                onRowClick={openResult}
                columns={[
                  {
                    key: 'name',
                    header: 'Nome',
                    render: (r) => (
                      <div>
                        <a
                          data-slot="link"
                          className={
                            ['task', 'event', 'deadline', 'hearing'].includes(r.type)
                              ? 'text-[length:var(--text-xs)] font-medium text-foreground'
                              : 'font-medium text-primary-text transition-colors hover:text-primary-text-hover'
                          }
                          href={r.link}
                          onClick={(e) => {
                            if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                            e.preventDefault();
                            openResult(r);
                          }}
                        >
                          {r.title}
                        </a>
                        {r.subtitle && <Sub>{r.subtitle}</Sub>}
                      </div>
                    ),
                  },
                  {
                    key: 'type',
                    header: 'Tipo',
                    width: 180,
                    render: (r) => <Badge tone={TONE[r.type] ?? 'neutral'}>{r.typeLabel}</Badge>,
                  },
                ]}
                empty={
                  <EmptyState
                    compact
                    illustration="search"
                    title="Nenhum resultado encontrado"
                    description="Tente outro termo ou outra aba."
                  />
                }
              />
              {type !== 'all' && <Pagination {...pagination} />}
              {cut.length > 0 && (
                <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted-foreground">
                  <span>Esta aba mostra os {PER_TYPE} primeiros de cada tipo. Ver todos:</span>
                  {cut.map((t) => (
                    <Button key={t.key} variant="link" onClick={() => set('type', t.key)}>
                      {t.label} (
                      {(data?.totals?.[t.key as SearchResult['type']] ?? 0).toLocaleString('pt-BR')})
                    </Button>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </TabPanel>
    </>
  );
}
