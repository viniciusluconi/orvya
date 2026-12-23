import { useQuery } from '@tanstack/react-query';
import { Badge, EmptyState, Icon, Skeleton } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { ADDON_LABEL, ADDON_TYPES } from '@orvya/shared';
import { api } from '@/lib/api';
import { money, plural } from '@/lib/format';
import type { PlanAdmin } from '../../billing/shared';
import { ErrorCard } from '../../ui';
import { EntityCard, ENTITY_CARD_GRID } from '../../kit';

/**
 * Adicionais de cada plano em cartões (usuários extras; o armazenamento é ilimitado em todos): o preço mensal por
 * unidade em destaque, quanto vem incluído e o máximo contratável. Os valores são do próprio plano: o cartão abre a
 * gaveta dele.
 */
export function AddonsTab({ onOpen }: { onOpen: (id: string) => void }) {
  const q = useQuery({
    queryKey: ['sa', 'plans', 'list', {}],
    queryFn: ({ signal }) => api.get<PlanAdmin[]>('/superadmin/plans', {}, { signal }),
  });
  if (q.isError && !q.data) return <ErrorCard error={q.error} onRetry={q.refetch} />;
  if (!q.data)
    return (
      <div className={ENTITY_CARD_GRID}>
        {Array.from({ length: 3 }, (_, i) => (
          <Skeleton key={i} height={190} />
        ))}
      </div>
    );
  if (!q.data.length)
    return (
      <EmptyState
        illustration="plans"
        title="Nenhum plano cadastrado"
        description="Os adicionais são definidos em cada plano."
      />
    );
  return (
    <ul aria-label="Adicionais por plano" className={cn(ENTITY_CARD_GRID, 'm-0 list-none p-0')}>
      {q.data.map((p) => {
        const offered = p.addons.filter((a) => ADDON_TYPES.includes(a.type as (typeof ADDON_TYPES)[number]));
        return (
          <li key={p.id} className="min-w-0">
            <EntityCard
              title={p.name}
              icon={<Icon name="user-plus" />}
              iconActive={offered.length > 0}
              onOpen={() => onOpen(p.id)}
              status={
                <>
                  <Badge tone={p.isActive ? 'success' : 'neutral'}>
                    {!p.isActive ? 'Arquivado' : p.isPublic ? 'Vendendo' : 'Interno'}
                  </Badge>
                  {!offered.length && <span className="text-xs text-muted-foreground">Sem adicionais</span>}
                </>
              }
              facts={[{ label: 'Assinantes', value: p.subscribers }]}
            >
              {offered.length > 0 && (
                <ul className="m-0 flex list-none flex-col gap-3 p-0">
                  {ADDON_TYPES.map((type) => {
                    const addon = p.addons.find((a) => a.type === type);
                    if (!addon) return null;
                    return (
                      <li key={type}>
                        <span className="block text-xs text-muted-foreground">{ADDON_LABEL[type]}</span>
                        <span className="block font-heading text-xl font-semibold tabular-nums">
                          {money(addon.unitPrice)}
                          <span className="ml-1 font-sans text-sm font-normal text-muted-foreground">
                            /mês por unidade
                          </span>
                        </span>
                        <span className="block text-sm text-muted-foreground">
                          {plural(addon.included, 'incluído', 'incluídos')} · até {addon.maxQuantity}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </EntityCard>
          </li>
        );
      })}
    </ul>
  );
}
