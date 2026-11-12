import { useQuery } from '@tanstack/react-query';
import { EmptyState, Table, type Column } from '@orvya/ui';
import { ADDON_LABEL, ADDON_TYPES } from '@orvya/shared';
import { api } from '@/lib/api';
import { money } from '@/lib/format';
import type { PlanAdmin } from '../../billing/shared';
import { ErrorCard } from '../../ui';
import { Footnote } from '../../kit';

/**
 * Adicionais de cada plano (usuário e armazenamento extras): quanto vem incluído, o máximo contratável e o preço
 * mensal por unidade. Os valores são do próprio plano e mudam na gaveta dele.
 */
export function AddonsTab({ onOpen }: { onOpen: (id: string) => void }) {
  const q = useQuery({ queryKey: ['sa', 'plans', 'list', {}], queryFn: ({ signal }) => api.get<PlanAdmin[]>('/superadmin/plans', {}, { signal }) });
  const columns: Column<PlanAdmin>[] = [
    { key: 'plan', header: 'Plano', render: (p) => <button type="button" className="text-left font-semibold hover:underline" onClick={() => onOpen(p.id)}>{p.name}<span className="block text-xs font-normal text-muted-foreground">{!p.isActive ? 'Arquivado' : p.isPublic ? 'Vendendo' : 'Interno'}</span></button> },
    ...ADDON_TYPES.map((type): Column<PlanAdmin> => ({
      key: type,
      header: ADDON_LABEL[type],
      render: (p) => {
        const addon = p.addons.find((a) => a.type === type);
        if (!addon) return <span className="text-muted-foreground">Não oferecido</span>;
        return (
          <span className="block">
            {money(addon.unitPrice)}/mês por unidade
            <span className="block text-xs text-muted-foreground">{addon.included} incluído(s) · até {addon.maxQuantity}</span>
          </span>
        );
      },
    })),
    { key: 'subscribers', header: 'Assinantes', align: 'right', render: (p) => p.subscribers },
  ];
  return (
    <>
      <Table
        caption="Adicionais por plano"
        columns={columns}
        rows={q.data ?? []}
        rowKey={(p) => p.id}
        loading={q.isLoading}
        error={q.isError && !q.data ? <ErrorCard error={q.error} onRetry={q.refetch} /> : undefined}
        empty={<EmptyState compact illustration="plans" title="Nenhum plano cadastrado" description="Os adicionais são definidos em cada plano." />}
      />
      <Footnote>Escritórios contratam adicionais dentro do limite do plano; alterar o preço vale para as próximas contratações, como nos planos.</Footnote>
    </>
  );
}
