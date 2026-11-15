import { Badge, Button, COLUMN_WIDTH, EmptyState, FilterButton, FilterChips, SearchBox, Table, Toolbar, type Column, type FilterGroup } from '@orvya/ui';
import { dateTime, relative } from '@/lib/format';
import { useListParams } from '../../kit';
import { StartReviewButton } from './reviewActions';
import { REVIEW_KIND_TEXT, REVIEW_KINDS, REVIEW_STATUS_LABEL, REVIEW_STATUS_TONE, TARGET_SITUATIONS, targetSituation, type ReviewCatalog, type ReviewTarget, type TargetSituation } from './reviewTypes';

const FILTERS = ['situation', 'kind', 'q'] as const;
/** Dentro de cada seção, o que pede ação primeiro: atenção, em andamento, sem revisão concluída e, por fim, íntegros. */
const ORDER: Record<TargetSituation, number> = { attention: 0, active: 1, pending: 2, healthy: 3 };

function LastReview({ target }: { target: ReviewTarget }) {
  const last = target.lastReview;
  if (!last) return <span className="inline-block min-w-44 text-muted-foreground">—</span>;
  const at = last.finishedAt ?? last.startedAt;
  const next = last.availableAt && new Date(last.availableAt) > new Date() ? last.availableAt : null;
  return (
    <span className="inline-block min-w-44 whitespace-nowrap">
      {at ? <span title={dateTime(at)}>{relative(at)}</span> : <span className="text-muted-foreground">aguardando o executor</span>}
      {next && <span className="block text-xs text-muted-foreground">nova a partir de {dateTime(next)}</span>}
    </span>
  );
}

/**
 * Alvos das revisões, divididos pela função (design system, módulos e integrações) e ordenados pela situação da última
 * revisão; filtros de situação e de tipo e a busca por nome ou escopo. Cada linha revisa o alvo ou abre o último relatório.
 */
export function TargetsTab({ catalog, loading, onOpen }: { catalog?: ReviewCatalog; loading: boolean; onOpen: (id: string) => void }) {
  const list = useListParams(FILTERS);
  const targets = catalog?.targets ?? [];
  const { situation, kind, q } = list.filters;
  const groups: FilterGroup[] = [
    { key: 'situation', title: 'Situação', allLabel: 'Todas as situações', options: TARGET_SITUATIONS.map((s) => ({ value: s.value, label: s.label, count: targets.filter((t) => targetSituation(t) === s.value).length })) },
    { key: 'kind', title: 'Tipo', allLabel: 'Todos os tipos', options: REVIEW_KINDS.map((k) => ({ value: k.kind, label: k.label, count: targets.filter((t) => t.kind === k.kind).length })) },
  ];
  const term = q.trim().toLocaleLowerCase('pt-BR');
  const visible = targets
    .filter((t) => (!situation || targetSituation(t) === situation) && (!kind || t.kind === kind) && (!term || `${t.name} ${t.scope}`.toLocaleLowerCase('pt-BR').includes(term)))
    .sort((a, b) => ORDER[targetSituation(a)] - ORDER[targetSituation(b)]);
  const columns: Column<ReviewTarget>[] = [
    {
      // O alvo ocupa o espaço livre; as demais colunas têm largura fixa e ficam alinhadas entre as seções.
      key: 'target', header: 'Alvo', width: '100%',
      render: (t) => (
        <div className="min-w-0 lg:min-w-64">
          <p className="m-0 font-semibold">{t.name}</p>
          <p className="m-0 max-w-xl text-xs text-muted-foreground">{t.scope}</p>
        </div>
      ),
    },
    {
      key: 'status', header: 'Situação', width: COLUMN_WIDTH.status,
      render: (t) => (
        <span className="inline-block min-w-32 whitespace-nowrap">
          {t.lastReview
            ? <Badge tone={REVIEW_STATUS_TONE[t.lastReview.status]}>{REVIEW_STATUS_LABEL[t.lastReview.status]}</Badge>
            : <span className="text-muted-foreground">Nunca {(REVIEW_KIND_TEXT[t.kind] ?? REVIEW_KIND_TEXT.module).reviewed}</span>}
        </span>
      ),
    },
    { key: 'last', header: 'Última revisão', width: 200, hideBelow: 'md', render: (t) => <LastReview target={t} /> },
  ];
  const actions = (t: ReviewTarget) => (
    <span className="flex min-w-44 flex-wrap items-center justify-end gap-2">
      {t.lastReview && <Button size="sm" variant="ghost" onClick={() => onOpen(t.lastReview!.id)}>Relatório</Button>}
      <StartReviewButton target={t} catalog={catalog} onStarted={onOpen} />
    </span>
  );
  return (
    <>
      <Toolbar>
        <FilterButton title="Filtros dos alvos" groups={groups} value={list.filters} onApply={(next) => list.setFilter({ situation: next.situation || null, kind: next.kind || null })} />
        <SearchBox autoComplete="off" inputLabel="Nome ou escopo" placeholder="Nome ou escopo" value={q} onCommit={(value) => list.setFilter({ q: value })} minLength={1} />
        {list.hasFilters && <Button variant="link" size="sm" onClick={list.clear}>Limpar filtros</Button>}
      </Toolbar>
      <FilterChips className="-mt-2 mb-4" groups={groups} value={list.filters} onRemove={(key) => list.setFilter({ [key]: null })} />
      {loading ? (
        <Table<ReviewTarget> caption="Alvos das revisões" columns={columns} rows={[]} rowKey={(t) => t.key} loading />
      ) : !visible.length ? (
        <EmptyState compact illustration="filter" title="Nenhum alvo encontrado" description="Verifique os filtros selecionados." action={list.hasFilters ? <Button variant="outline" onClick={list.clear}>Limpar filtros</Button> : undefined} />
      ) : REVIEW_KINDS.map(({ kind: section, label }) => {
        const rows = visible.filter((t) => t.kind === section);
        if (!rows.length) return null;
        return (
          <section key={section} className="mb-8 last:mb-0">
            <h2 className="mt-0 mb-3 font-heading text-base font-semibold">{label} <span className="font-normal text-muted-foreground">({rows.length})</span></h2>
            <Table<ReviewTarget> caption={label} columns={columns} rows={rows} rowKey={(t) => t.key} actions={actions} actionsVisibility="always" />
          </section>
        );
      })}
    </>
  );
}
