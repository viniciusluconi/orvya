import { ExpandableSearch } from '@orvya/ui';
import { TabPanel } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { parseMatterRecordNumber } from '@orvya/shared';
import { Badge, EmptyState, PageHeader, Sub, Table, TableCount, Tabs, type BadgeTone } from '@orvya/ui';
import { api } from '@/lib/api';
import { useMe } from '@/lib/auth';
import { recentItemsKey, rememberRecentItem } from '@/components/recentSearches';
import type { SearchResult, SearchType } from './types';

const TABS: { key: SearchType; label: string }[] = [
  { key: 'all', label: 'Todos' },
  { key: 'task', label: 'Tarefas' },
  { key: 'deadline', label: 'Prazos' },
  { key: 'hearing', label: 'Audiências' },
  { key: 'event', label: 'Eventos' },
  { key: 'lawsuit', label: 'Judiciais' },
  { key: 'case', label: 'Extrajudiciais' },
  { key: 'appeal', label: 'Recursos' },
  { key: 'incident', label: 'Desdobramentos' },
  { key: 'consultation', label: 'Atendimentos' },
  { key: 'contact', label: 'Contatos' },
];
const TONE: Partial<Record<SearchResult['type'], BadgeTone>> = { task: 'primary', deadline: 'danger', hearing: 'warning', event: 'success', contact: 'neutral', consultation: 'info', lawsuit: 'primary', case: 'primary' };

/** Resultados da busca global (doc 01 §1.2 / F-21). */
export default function SearchPage() {
  const [sp, setSp] = useSearchParams();
  const navigate = useNavigate();
  const me = useMe();
  const openResult = (result: SearchResult) => {
    rememberRecentItem(recentItemsKey(me.user.id, me.tenant?.id ?? null), result);
    navigate(result.link);
  };
  const q = (sp.get('q') ?? '').trim();
  const type = (TABS.some((t) => t.key === sp.get('type')) ? sp.get('type') : 'all') as SearchType;
  const [text, setText] = useState(q);
  const canSearch = q.length >= 2 || parseMatterRecordNumber(q) !== null;
  useEffect(() => setText(q), [q]);
  const query = useQuery({
    queryKey: ['search', q, type],
    queryFn: ({ signal }: { signal: AbortSignal }) => api.get<SearchResult[]>('/search', { q, type }, { signal }),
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
        <ExpandableSearch inputLabel="Pesquisar" value={text} onChange={(value) => setText(value)} onClear={() => { setText(''); set('q', ''); }} />
      </form>
      <Tabs<SearchType> idPrefix="tabs-searchpage-1" value={type} onChange={(k) => set('type', k === 'all' ? '' : k)} items={TABS} ariaLabel="Tipos de resultado" /><TabPanel idPrefix="tabs-searchpage-1" value={type}>
      <div className="mt-5">
        {!canSearch ? (
          <EmptyState compact illustration="empty" title="Digite ao menos 2 caracteres ou o número da ficha" description="Pesquise por contato, título, CNJ ou ficha do processo, tarefa, evento, prazo, audiência ou atendimento." />
        ) : (
          <>
            {!query.isLoading && !query.isError && (
              <TableCount>
                {rows.length} resultado(s) para “{q}”
              </TableCount>
            )}
            <Table<SearchResult>
              caption="Resultados da pesquisa"
              rows={rows}
              loading={query.isLoading} error={query.isError ? <ErrorCard error={query.error} onRetry={() => query.refetch()} /> : undefined}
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
                        className={['task', 'event', 'deadline', 'hearing'].includes(r.type) ? 'text-[length:var(--text-xs)] font-semibold text-foreground' : 'text-primary-text transition-colors hover:text-primary-text-hover'}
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
                { key: 'type', header: 'Tipo', width: 180, render: (r) => <Badge tone={TONE[r.type] ?? 'neutral'}>{r.typeLabel}</Badge> },
              ]}
              empty={<EmptyState compact illustration="empty" title="Nenhum resultado encontrado" description="Verifique o termo pesquisado ou selecione outra aba." />}
            />
          </>
        )}
      </div>
    </TabPanel></>
  );
}
