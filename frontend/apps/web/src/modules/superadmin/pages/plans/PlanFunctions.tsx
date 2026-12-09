import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, EmptyState, Icon, Skeleton, Switch, useToast } from '@orvya/ui';
import type { IconName } from '@orvya/ui/icons';
import { cn } from '@orvya/ui/lib/utils';
import { PLAN_FUNCTIONS, planIncludes, type PlanFunction } from '@orvya/shared';
import { api, errorMessage } from '@/lib/api';
import { ME_KEY } from '@/lib/auth';
import { ErrorCard, useSaPerms } from '../../ui';
import type { PlanAdmin } from '../../billing/shared';
import { EntityCard, ENTITY_CARD_GRID } from '../../kit';

function FunctionLabel({ fn }: { fn: PlanFunction }) {
  return (
    <span className="block min-w-0">
      <span className="flex flex-wrap items-center gap-2">{fn.label}</span>
      <span className="block text-xs text-muted-foreground">{fn.description}</span>
    </span>
  );
}

/**
 * Funções do plano na gaveta de edição: todas as funções vendáveis, em sequência, cada uma com o seu interruptor. Marcar
 * ou desmarcar grava a escolha explícita (`true`/`false`); chaves fora desta lista ficam como estão.
 */
export function PlanFunctionsField({
  value,
  onChange,
  disabled,
}: {
  value: Record<string, boolean>;
  onChange: (next: Record<string, boolean>) => void;
  disabled?: boolean;
}) {
  const included = PLAN_FUNCTIONS.filter((fn) => planIncludes(value, fn)).length;
  const setAll = (on: boolean) =>
    onChange({ ...value, ...Object.fromEntries(PLAN_FUNCTIONS.map((fn) => [fn.key, on])) });
  return (
    <Card
      title="Funções do plano"
      meta={`${included} de ${PLAN_FUNCTIONS.length} incluídas`}
      flush
      action={
        !disabled && (
          <>
            <Button variant="link" size="sm" onClick={() => setAll(true)}>
              Incluir todas
            </Button>
            <Button variant="link" size="sm" onClick={() => setAll(false)}>
              Tirar todas
            </Button>
          </>
        )
      }
    >
      {/* Funções em sequência, sem títulos de grupo. */}
      <ul className="m-0 list-none divide-y divide-border p-0">
        {PLAN_FUNCTIONS.map((fn) => (
          <li key={fn.key} className="flex items-center justify-between gap-4 px-5 py-3">
            <FunctionLabel fn={fn} />
            <Switch
              checked={planIncludes(value, fn)}
              disabled={disabled || (fn.requires !== undefined && value[fn.requires] === false)}
              label={<span className="sr-only">{fn.label} no plano</span>}
              onChange={(on) => onChange({ ...value, [fn.key]: on })}
            />
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** Ícone de cada função nos cartões (nome do catálogo de ícones). */
const FUNCTION_ICON: Record<string, IconName> = {
  lawsuitSearch: 'search',
  publications: 'newspaper',
  customerPortal: 'users',
  reports: 'chart-column',
  workflows: 'sitemap',
  calculations: 'calculator',
  rgpsCalculations: 'landmark',
  documents: 'file-alt',
  billing: 'receipt',
  financial: 'wallet',
  odsign: 'file-signature',
};

/**
 * Funções por plano em cartões, em sequência e sem títulos de grupo: cada cartão é uma função, com os planos (à venda e
 * internos) e um interruptor por plano, que inclui ou tira a função na hora, sem abrir a gaveta.
 */
export function FunctionsTab() {
  const perms = useSaPerms();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['sa', 'plans', 'list', { active: 'true' }],
    queryFn: ({ signal }) => api.get<PlanAdmin[]>('/superadmin/plans', { active: 'true' }, { signal }),
  });
  const save = useMutation({
    mutationFn: ({ plan, key, on }: { plan: PlanAdmin; key: string; on: boolean }) =>
      api.patch<PlanAdmin>(`/superadmin/plans/${plan.id}`, { features: { [key]: on } }),
    onMutate: ({ plan, key, on }) => {
      const fn = PLAN_FUNCTIONS.find((f) => f.key === key);
      return toast.loading(
        `${on ? 'Incluindo' : 'Tirando'} ${fn?.label ?? key} ${on ? 'no' : 'do'} plano ${plan.name}…`,
      );
    },
    onSuccess: (_r, { plan, key, on }, id) => {
      const fn = PLAN_FUNCTIONS.find((f) => f.key === key);
      toast.success(`${fn?.label ?? key} ${on ? 'incluída no' : 'tirada do'} plano ${plan.name}.`, { id });
      void qc.invalidateQueries({ queryKey: ME_KEY });
      return qc.invalidateQueries({ queryKey: ['sa', 'plans'] });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  if (q.isError) return <ErrorCard error={q.error} onRetry={q.refetch} />;
  if (!q.data)
    return (
      <div className={ENTITY_CARD_GRID}>
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} height={220} />
        ))}
      </div>
    );
  const plans = [...q.data].sort(
    (a, b) => Number(b.isPublic) - Number(a.isPublic) || a.sortOrder - b.sortOrder,
  );
  if (!plans.length)
    return (
      <EmptyState
        compact
        illustration="plans"
        title="Nenhum plano ativo"
        description="Crie um plano para escolher as funções dele."
      />
    );
  return (
    <ul aria-label="Funções por plano" className={cn(ENTITY_CARD_GRID, 'm-0 list-none p-0')}>
      {PLAN_FUNCTIONS.map((fn) => {
        const count = plans.filter((plan) => planIncludes(plan.features, fn)).length;
        return (
          <li key={fn.key} className="min-w-0">
            <EntityCard
              title={fn.label}
              icon={<Icon name={FUNCTION_ICON[fn.key] ?? 'layer-group'} />}
              iconActive={count > 0}
              description={fn.description}
              status={
                <span className="text-xs text-muted-foreground">
                  Em {count} de {plans.length} {plans.length === 1 ? 'plano' : 'planos'}
                </span>
              }
            >
              <ul className="m-0 list-none divide-y divide-border rounded-md border border-border p-0">
                {plans.map((plan) => (
                  <li key={plan.id} className="flex items-center justify-between gap-3 px-3 py-2">
                    <span className="min-w-0 truncate text-sm">
                      {plan.name}
                      {!plan.isPublic && plan.name.trim().toLowerCase() !== 'interno' && (
                        <span className="ml-1 text-xs text-muted-foreground">· Interno</span>
                      )}
                    </span>
                    <Switch
                      checked={planIncludes(plan.features, fn)}
                      disabled={
                        !perms.canBilling ||
                        save.isPending ||
                        (fn.requires !== undefined && plan.features?.[fn.requires] === false)
                      }
                      label={
                        <span className="sr-only">
                          {fn.label} no plano {plan.name}
                        </span>
                      }
                      onChange={(next) => save.mutate({ plan, key: fn.key, on: next })}
                    />
                  </li>
                ))}
              </ul>
            </EntityCard>
          </li>
        );
      })}
    </ul>
  );
}
