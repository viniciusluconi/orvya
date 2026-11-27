import { usePagedQuery } from '@/lib/usePagedQuery';
import { useSearchParams } from 'react-router-dom';
import { Card, EmptyState, Icon, IconButton, Pagination, Segmented, Table, COLUMN_WIDTH } from '@orvya/ui';
import {
  formatBRL,
  HONORARY_STATUS_LABEL,
  EXPENSE_STATUS_LABEL,
} from '@orvya/shared';
import { useQuickAdd, type QuickAddKind } from '@/app/quickAdd';
import { ErrorCard } from '@/components/ErrorCard';
import { api } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import type { Overview } from './types';
import { SectionAction } from '@/components/SectionAction';
import { MatterField, type EditMatterGroup } from './MatterDataCard';
import { fieldGrid, flatCard } from './styles';
import MatterValuesPage from './MatterValuesPage';

const kinds = {
  honoraries: { label: 'Honorários', add: 'HONORARY', statuses: HONORARY_STATUS_LABEL },
  expenses: { label: 'Despesas', add: 'EXPENSE', statuses: EXPENSE_STATUS_LABEL },
} as const;
type Kind = keyof typeof kinds;
interface Row {
  id: string;
  description: string;
  value?: string | null;
  amount?: string;
  status: string;
  kind?: string;
  billId?: string | null;
}
function FinancialRecords({
  matterId,
  onAdd,
  canAdd,
}: {
  matterId: string;
  onAdd: (kind: QuickAddKind) => void;
  canAdd: boolean;
}) {
  const [params, setParams] = useSearchParams();
  const quickAdd = useQuickAdd();
  const raw = params.get('financialKind');
  const kind: Kind = raw && raw in kinds ? (raw as Kind) : 'honoraries';
  const config = kinds[kind];
  const { query, pagination } = usePagedQuery({
    queryKey: ['billing', 'matter', matterId, kind],
    queryFn: (page, signal) =>
      api.get<{ items: Row[]; total: number; nextCursor: string | null }>(
        `/${kind}`,
        { matterId, ...page },
        { signal },
      ),
  });
  const rows = query.data?.items ?? [];
  return (
    <Card
      className={flatCard}
      title="Lançamentos do escritório"
      action={
        canAdd && (
          <SectionAction icon="plus" label={kind === 'honoraries' ? 'Adicionar honorário' : 'Adicionar despesa'} onClick={() => onAdd(config.add)} />
        )
      }
    >
      <div className="mb-4">
        <Segmented
          ariaLabel="Tipo de lançamento financeiro"
          value={kind}
          onChange={(value) =>
            setParams(
              (previous) => {
                const next = new URLSearchParams(previous);
                next.set('financialKind', value);
                return next;
              },
              { replace: true },
            )
          }
          options={Object.entries(kinds).map(([value, v]) => ({ value: value as Kind, label: v.label }))}
        />
      </div>
      <Table
        caption={config.label}
        rows={rows}
        rowKey={(r) => r.id}
        loading={query.isLoading}
        error={
          query.isError && !query.data ? (
            <ErrorCard error={query.error} onRetry={() => query.refetch()} />
          ) : undefined
        }
        columns={[
          { key: 'description', header: 'Descrição', render: (r) => <span className="font-semibold">{r.description}</span> },
          {
            key: 'status',
            header: 'Situação', width: COLUMN_WIDTH.status,
            render: (r) => (config.statuses as Record<string, string>)[r.status] ?? r.status,
          },
          {
            key: 'value',
            header: 'Valor', width: COLUMN_WIDTH.money,
            align: 'right',
            render: (r) => ((r.value ?? r.amount) == null ? '—' : formatBRL(r.value ?? r.amount)),
          },
        ]}
        actions={
          canAdd
            ? (r) =>
                ['TO_BILL', 'PENDING_SUCCESS', 'TO_REIMBURSE', 'ADVANCED'].includes(r.status) && !r.billId ? (
                  // Ícone de edição, como nas linhas de Valores do processo.
                  <IconButton
                    label="Editar lançamento"
                    variant="ghost"
                    size="icon-sm"
                    onClick={() =>
                      quickAdd(r.kind === 'SUCCESS_PERCENTAGE' ? 'HONORARY_SUCCESS' : config.add, {
                        editId: r.id,
                        matterId,
                      })
                    }
                  >
                    <Icon name="pen-to-square" />
                  </IconButton>
                ) : null
            : undefined
        }
        empty={<EmptyState compact illustration="money" title="Nenhum lançamento encontrado" />}
      />
      <Pagination {...pagination} />
    </Card>
  );
}
export function MatterFinancialTab({
  data,
  onEdit,
  onAdd,
}: {
  data: Overview;
  onEdit: EditMatterGroup;
  onAdd: (kind: QuickAddKind) => void;
}) {
  const perms = usePerms();
  const m = data.matter;
  const canEdit = m.permissions.canEdit && !perms.readOnly;
  return (
    <div className="space-y-5">
      {m.type === 'LAWSUIT' && (
        <Card
          title="Valores cadastrais"
          action={canEdit && <SectionAction label="Editar valores cadastrais" onClick={() => onEdit('values')} />}
        >
          <dl className={fieldGrid}>
            <MatterField label="Valor da causa">
              {m.claimValue === null ? 'Não informado' : formatBRL(m.claimValue)}
            </MatterField>
            <MatterField label="Valor da condenação">
              {m.convictionValue === null ? 'Não informado' : formatBRL(m.convictionValue)}
            </MatterField>
          </dl>
        </Card>
      )}
      <MatterValuesPage embedded canEdit={canEdit} />
      {perms.can('honoraries.access') && (
        <>
          <FinancialRecords matterId={m.id} onAdd={onAdd} canAdd={!perms.readOnly} />
        </>
      )}
    </div>
  );
}
