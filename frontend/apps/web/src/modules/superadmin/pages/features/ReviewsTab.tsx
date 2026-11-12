import { useState } from 'react';
import { Link } from 'react-router-dom';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Banner, Button, Modal, Tooltip, useToast } from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { dateTime, relative } from '@/lib/format';
import { useSaPerms, type AdminPage } from '../../ui';
import { integrationPath } from '../../paths';
import { DataTable, FilterBar, FilterMenu, SearchInput, TablePagination, ToneBadge, useListParams, type DataColumn } from '../../kit';
import { ReviewDrawer } from './ReviewDrawer';
import { isReviewActive, REVIEW_KIND_LABEL, REVIEW_KIND_TEXT, REVIEW_STATUS_LABEL, REVIEW_STATUS_TONE, type ReviewCatalog, type ReviewRow, type ReviewTarget } from './reviewTypes';

/** Por que o botão de revisão está desligado para este alvo (ou `null` se pode revisar). */
export function reviewBlockReason(catalog: ReviewCatalog | undefined, target: ReviewTarget) {
  if (!catalog) return 'Carregando…';
  if (catalog.blockers.length) return 'Indisponível: há pré-requisito pendente (veja o aviso acima).';
  if (catalog.running) return catalog.running.key === target.key ? 'Revisão em andamento' : 'Outra revisão em andamento';
  const at = target.lastReview?.availableAt;
  if (at && new Date(at) > new Date()) return `Disponível a partir de ${dateTime(at)}`;
  return null;
}

/** Botão "Revisar" com a confirmação do que a IA fará (e não fará). */
export function StartReviewButton({ target, catalog, onStarted, size = 'sm' }: { target: ReviewTarget; catalog?: ReviewCatalog; onStarted: (id: string) => void; size?: 'sm' | 'lg' }) {
  const perms = useSaPerms();
  const toast = useToast();
  const qc = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const start = useMutation({
    mutationFn: () => api.post<ReviewRow>('/superadmin/reviews', { key: target.key }),
    onMutate: () => toast.loading('Colocando a revisão na fila…'),
    onSuccess: (r, _v, id) => { toast.success('Revisão na fila. Acompanhe o andamento no relatório.', { id }); setConfirming(false); void qc.invalidateQueries({ queryKey: ['sa', 'reviews'] }); onStarted(r.id); },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  if (!perms.canWrite || !perms.canOperations) return null;
  const reason = reviewBlockReason(catalog, target);
  const text = REVIEW_KIND_TEXT[target.kind] ?? REVIEW_KIND_TEXT.module;
  return (
    <>
      <Tooltip content={reason ?? undefined}>
        <span className="inline-flex"><Button size={size} variant="outline" disabled={!!reason} onClick={() => setConfirming(true)}>Revisar</Button></span>
      </Tooltip>
      <Modal
        open={confirming}
        onClose={() => setConfirming(false)}
        title={`Revisar ${text.title} · ${target.name}`}
        footer={<><Button variant="ghost" onClick={() => setConfirming(false)}>Cancelar</Button><Button loading={start.isPending} onClick={() => start.mutate()}>Iniciar revisão</Button></>}
      >
        <div className="space-y-3 text-sm">
          <p className="m-0">A IA ({catalog?.settings.modelLabel ?? 'modelo configurado'}, esforço {catalog?.settings.effort ?? '—'}) lê o código {text.of} no repositório local ({target.scope}), corrige o que encontrar, roda as verificações e registra a integridade em <code>{target.docPath}</code>.</p>
          {target.kind === 'design' && <p className="m-0">A revisão abrange o aplicativo, o Super Admin e as telas públicas: junta componentes duplicados em um só (em packages/ui), migra todos os usos e padroniza tokens, componentes, UI e UX pela identidade visual, sem mudar regras de negócio nem o backend.</p>}
          <p className="m-0">Nada é commitado, enviado ao GitHub ou publicado. Os originais dos arquivos alterados ficam guardados e o relatório mostra as diferenças. Sem terminal livre: a IA só usa as ferramentas da revisão, fora de segredos, dependências e infraestrutura.</p>
          <p className="m-0">Uma revisão por vez; depois de concluída, {text.noun} só pode ser {text.reviewed} de novo após o intervalo mínimo. A revisão usa a conta configurada em Integrações › Anthropic e consome créditos ou o limite da assinatura.</p>
        </div>
      </Modal>
    </>
  );
}

/** Pré-requisitos que faltam para revisar (Anthropic, executor, verificações), com o caminho para resolver. */
export function ReviewBlockers({ catalog }: { catalog?: ReviewCatalog }) {
  if (!catalog || catalog.blockers.length === 0) return null;
  return (
    <div className="mb-4">
      <Banner tone="warning" title="Revisão por IA indisponível">
        <ul className="m-0 list-disc pl-5">{catalog.blockers.map((b) => <li key={b}>{b}</li>)}</ul>
        <p className="mt-2 mb-0">Configure em <Link to={integrationPath('anthropic')}>Integrações › Anthropic</Link>.</p>
      </Banner>
    </div>
  );
}

/** Revisões por IA: alvos (módulos e integrações do Orvya), pré-requisitos e o histórico completo. */
export function ReviewsTab({ catalog, onOpen }: { catalog?: ReviewCatalog; onOpen: (id: string) => void }) {
  const list = useListParams(['q', 'status', 'target'] as const);
  const history = useQuery({
    queryKey: ['sa', 'reviews', 'list', list.apiQuery],
    queryFn: ({ signal }) => api.get<AdminPage<ReviewRow>>('/superadmin/reviews', list.apiQuery, { signal }),
    placeholderData: keepPreviousData,
    refetchInterval: catalog?.running ? 10_000 : false,
  });
  const targets = catalog?.targets ?? [];
  const targetName = new Map(targets.map((t) => [t.key, t.name]));
  const columns: DataColumn<ReviewRow>[] = [
    { key: 'target', header: 'Alvo', render: (r) => <span><span className="font-semibold">{r.targetName}</span><span className="block text-xs text-muted-foreground">{REVIEW_KIND_LABEL[r.kind] ?? REVIEW_KIND_LABEL.module}</span></span> },
    { key: 'status', header: 'Situação', render: (r) => <ToneBadge tone={REVIEW_STATUS_TONE[r.status]}>{REVIEW_STATUS_LABEL[r.status]}</ToneBadge> },
    { key: 'summary', header: 'Resultado', hideBelow: 'lg', render: (r) => <span className="line-clamp-2 max-w-md text-muted-foreground">{r.summary ?? (isReviewActive(r.status) ? 'Em andamento…' : '—')}</span> },
    { key: 'requestedBy', header: 'Pedida por', hideBelow: 'xl', render: (r) => r.requestedBy?.name ?? '—' },
    { key: 'queuedAt', header: 'Quando', render: (r) => <span className="whitespace-nowrap text-muted-foreground" title={dateTime(r.queuedAt)}>{relative(r.queuedAt)}</span> },
  ];
  return (
    <>
      <FilterBar>
        <SearchInput value={list.filters.q} placeholder="Resultado da revisão" onChange={(value) => list.setFilter({ q: value })} />
        <FilterMenu label="Situação" value={list.filters.status} placeholder="Todas as situações" allLabel="Todas as situações" options={Object.entries(REVIEW_STATUS_LABEL).map(([value, label]) => ({ value, label }))} onChange={(value) => list.setFilter({ status: value })} />
        <FilterMenu label="Alvo" value={list.filters.target} placeholder="Todos os alvos" allLabel="Todos os alvos" options={targets.map((t) => ({ value: t.key, label: t.name }))} onChange={(value) => list.setFilter({ target: value })} />
      </FilterBar>
      <DataTable
        caption="Histórico de revisões"
        columns={columns}
        rows={history.data?.data}
        rowKey={(r) => r.id}
        loading={history.isLoading}
        refreshing={history.isPlaceholderData}
        error={history.error}
        onRetry={history.refetch}
        onRowClick={(r) => onOpen(r.id)}
        rowLabel={(r) => `Abrir revisão de ${targetName.get(r.targetKey) ?? r.targetName}`}
        empty={list.hasFilters ? { title: 'Nenhuma revisão encontrada', description: 'Ajuste os filtros.' } : { title: 'Nenhuma revisão feita ainda', description: 'Revise um módulo no catálogo ou uma integração em Integrações.' }}
      />
      {history.data && <TablePagination page={history.data.page} pageSize={history.data.pageSize} total={history.data.total} onPage={list.setPage} onPageSize={list.setPageSize} />}
    </>
  );
}

export { ReviewDrawer };
