import type { ReactNode } from 'react';
import { plural } from '@/lib/format';
import { SearchBox } from '@orvya/ui';
import { TabPanel } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { parseMatterRecordNumber } from '@orvya/shared';
import { Badge, EmptyState, Icon, PageHeader, Sub, Table, TableCount, Tabs, type BadgeTone } from '@orvya/ui';
import { api } from '@/lib/api';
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
  { key: 'consultation', label: 'Atendimentos', icon: <Icon name="user-sound" /> },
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
  const query = useQuery({
    queryKey: ['search', q, type],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<SearchResult[]>('/search', { q, type }, { signal }),
    enabled: canSearch,
  });
  const rows = query.data ?? [];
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
                  {plural(rows.length, 'resultado', 'resultados')} para “{q}”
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
            </>
          )}
        </div>
      </TabPanel>
    </>
  );
}
