import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, EmptyState, Skeleton, Switch, Table, useToast, type Column } from '@orvya/ui';
import { PLAN_FUNCTION_GROUPS, PLAN_FUNCTIONS, planIncludes, type PlanFunction } from '@orvya/shared';
import { api, errorMessage } from '@/lib/api';
import { ME_KEY } from '@/lib/auth';
import { ErrorCard, useSaPerms } from '../../ui';
import type { PlanAdmin } from '../../billing/shared';

function FunctionLabel({ fn }: { fn: PlanFunction }) {
  return (
    <span className="block min-w-0">
      <span className="flex flex-wrap items-center gap-2">
        {fn.label}
      </span>
      <span className="block text-xs text-muted-foreground">{fn.description}</span>
    </span>
  );
}

/**
 * Funções do plano na gaveta de edição: todas as funções vendáveis, em grupos, cada uma com o seu interruptor. Marcar
 * ou desmarcar grava a escolha explícita (`true`/`false`); chaves fora desta lista ficam como estão.
 */
export function PlanFunctionsField({ value, onChange, disabled }: { value: Record<string, boolean>; onChange: (next: Record<string, boolean>) => void; disabled?: boolean }) {
  const included = PLAN_FUNCTIONS.filter((fn) => planIncludes(value, fn)).length;
  const setAll = (on: boolean) => onChange({ ...value, ...Object.fromEntries(PLAN_FUNCTIONS.map((fn) => [fn.key, on])) });
  return (
    <Card
      title="Funções do plano"
      meta={`${included} de ${PLAN_FUNCTIONS.length} incluídas`}
      flush
      action={!disabled && (
        <>
          <Button variant="link" size="sm" onClick={() => setAll(true)}>Incluir todas</Button>
          <Button variant="link" size="sm" onClick={() => setAll(false)}>Tirar todas</Button>
        </>
      )}
    >
      <div className="divide-y divide-border">
        {PLAN_FUNCTION_GROUPS.map((group) => (
          <section key={group.key} aria-label={group.label} className="py-1">
            <h4 className="m-0 px-5 pt-3 pb-1 text-xs text-muted-foreground">{group.label}</h4>
            <ul className="m-0 list-none p-0">
              {group.functions.map((fn) => (
                <li key={fn.key} className="flex items-center justify-between gap-4 px-5 py-2.5">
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
          </section>
        ))}
      </div>
    </Card>
  );
}

/**
 * Funções por plano: uma tabela com as funções nas linhas e os planos (à venda e internos) nas colunas. Cada interruptor
 * inclui ou tira a função daquele plano na hora, sem abrir a gaveta.
 */
export function FunctionsTab() {
  const perms = useSaPerms();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['sa', 'plans', 'list', { active: 'true' }], queryFn: ({ signal }) => api.get<PlanAdmin[]>('/superadmin/plans', { active: 'true' }, { signal }) });
  const save = useMutation({
    mutationFn: ({ plan, key, on }: { plan: PlanAdmin; key: string; on: boolean }) => api.patch<PlanAdmin>(`/superadmin/plans/${plan.id}`, { features: { [key]: on } }),
    onMutate: ({ plan, key, on }) => {
      const fn = PLAN_FUNCTIONS.find((f) => f.key === key);
      return toast.loading(`${on ? 'Incluindo' : 'Tirando'} ${fn?.label ?? key} ${on ? 'no' : 'do'} plano ${plan.name}…`);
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
  if (!q.data) return <Skeleton count={6} height={28} />;
  const plans = [...q.data].sort((a, b) => Number(b.isPublic) - Number(a.isPublic) || a.sortOrder - b.sortOrder);
  if (!plans.length) return <EmptyState compact illustration="plans" title="Nenhum plano ativo" description="Crie um plano para escolher as funções dele." />;
  const columns: Column<PlanFunction>[] = [
    { key: 'function', header: 'Função', render: (fn) => <span className="block lg:min-w-64"><FunctionLabel fn={fn} /></span> },
    ...plans.map((plan): Column<PlanFunction> => ({
      key: plan.id,
      header: (
        <span className="block text-center">
          {plan.name}
          {/* Plano fora da venda: a mesma situação da lista de planos, sem repetir quando o nome já diz. */}
          {!plan.isPublic && plan.name.trim().toLowerCase() !== 'interno' && <span className="block text-xs font-normal text-muted-foreground">Interno</span>}
        </span>
      ),
      label: plan.name,
      width: 128,
      render: (fn) => {
        const on = planIncludes(plan.features, fn);
        return (
          <span className="flex justify-center">
            <Switch
              checked={on}
              disabled={!perms.canBilling || save.isPending || (fn.requires !== undefined && plan.features?.[fn.requires] === false)}
              label={<span className="sr-only">{fn.label} no plano {plan.name}</span>}
              onChange={(next) => save.mutate({ plan, key: fn.key, on: next })}
            />
          </span>
        );
      },
    })),
  ];
  return (
    <Card flush>
      <Table<PlanFunction> caption="Funções por plano" columns={columns} rows={PLAN_FUNCTIONS} rowKey={(fn) => fn.key} />
    </Card>
  );
}
