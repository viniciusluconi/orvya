import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, EmptyState, Skeleton, Switch, Table, useToast, type Column } from '@orvya/ui';
import { PLAN_FUNCTION_GROUPS, PLAN_FUNCTIONS, planIncludes, type PlanFunction } from '@orvya/shared';
import { api, errorMessage } from '@/lib/api';
import { ErrorCard, useSaPerms } from '../../ui';
import { featuresPath } from '../../paths';
import type { PlanAdmin } from '../../billing/shared';

/** Chaves globais (Funcionalidades): um módulo desligado para todos não aparece em nenhum plano. */
function useGlobalFlags() {
  return useQuery({
    queryKey: ['sa', 'options', 'flags'],
    queryFn: ({ signal }) => api.get<{ key: string; description: string | null; enabledGlobal?: boolean }[]>('/superadmin/options/feature-flags', undefined, { signal }),
    staleTime: 60_000,
  });
}

/** Módulos desligados para todos na chave global (o plano não os liga). */
function useGloballyOff(): Set<string> {
  const flags = useGlobalFlags();
  return new Set((flags.data ?? []).filter((f) => f.enabledGlobal === false).map((f) => f.key));
}

function FunctionLabel({ fn, off }: { fn: PlanFunction; off: boolean }) {
  return (
    <span className="block min-w-0">
      <span className="flex flex-wrap items-center gap-2 font-semibold">
        {fn.label}
        {off && <Badge tone="warning">Desligada para todos</Badge>}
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
  const off = useGloballyOff();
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
            <h4 className="m-0 px-5 pt-3 pb-1 text-xs font-semibold text-muted-foreground">{group.label}</h4>
            <ul className="m-0 list-none p-0">
              {group.functions.map((fn) => (
                <li key={fn.key} className="flex items-center justify-between gap-4 px-5 py-2.5">
                  <FunctionLabel fn={fn} off={off.has(fn.key)} />
                  <Switch
                    checked={planIncludes(value, fn)}
                    disabled={disabled}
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

type Row = { group: string; fn: PlanFunction };

/**
 * Funções por plano: uma tabela com as funções nas linhas e os planos (à venda e internos) nas colunas. Cada interruptor
 * inclui ou tira a função daquele plano na hora, sem abrir a gaveta.
 */
export function FunctionsTab() {
  const perms = useSaPerms();
  const toast = useToast();
  const qc = useQueryClient();
  const off = useGloballyOff();
  const q = useQuery({ queryKey: ['sa', 'plans', 'list', { active: 'true' }], queryFn: ({ signal }) => api.get<PlanAdmin[]>('/superadmin/plans', { active: 'true' }, { signal }) });
  const save = useMutation({
    mutationFn: ({ plan, key, on }: { plan: PlanAdmin; key: string; on: boolean }) => api.patch<PlanAdmin>(`/superadmin/plans/${plan.id}`, { features: { ...(plan.features ?? {}), [key]: on } }),
    onMutate: ({ plan, key, on }) => {
      const fn = PLAN_FUNCTIONS.find((f) => f.key === key);
      return toast.loading(`${on ? 'Incluindo' : 'Tirando'} ${fn?.label ?? key} ${on ? 'no' : 'do'} plano ${plan.name}…`);
    },
    onSuccess: (_r, { plan, key, on }, id) => {
      const fn = PLAN_FUNCTIONS.find((f) => f.key === key);
      toast.success(`${fn?.label ?? key} ${on ? 'incluída no' : 'tirada do'} plano ${plan.name}.`, { id });
      void qc.invalidateQueries({ queryKey: ['sa', 'plans'] });
      void qc.invalidateQueries({ queryKey: ['sa', 'features'] });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  if (q.isError) return <ErrorCard error={q.error} onRetry={q.refetch} />;
  if (!q.data) return <Skeleton count={6} height={28} />;
  const plans = [...q.data].sort((a, b) => Number(b.isPublic) - Number(a.isPublic) || a.sortOrder - b.sortOrder);
  if (!plans.length) return <EmptyState compact illustration="plans" title="Nenhum plano ativo" description="Crie um plano para escolher as funções dele." />;
  const columns: Column<Row>[] = [
    { key: 'function', header: 'Função', render: ({ fn }) => <span className="block lg:min-w-64"><FunctionLabel fn={fn} off={off.has(fn.key)} /></span> },
    ...plans.map((plan): Column<Row> => ({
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
      render: ({ fn }) => {
        const on = planIncludes(plan.features, fn);
        return (
          <span className="flex justify-center">
            <Switch
              checked={on}
              disabled={!perms.canBilling || save.isPending}
              label={<span className="sr-only">{fn.label} no plano {plan.name}</span>}
              onChange={(next) => save.mutate({ plan, key: fn.key, on: next })}
            />
          </span>
        );
      },
    })),
  ];
  return (
    <div className="stack">
      {PLAN_FUNCTION_GROUPS.map((group) => (
        <Card key={group.key} title={group.label} flush>
          <Table<Row> caption={`Funções por plano: ${group.label}`} columns={columns} rows={group.functions.map((fn) => ({ group: group.key, fn }))} rowKey={(r) => r.fn.key} />
        </Card>
      ))}
      {off.size > 0 && (
        <p className="m-0 text-sm text-muted-foreground">
          Funções desligadas para todos não chegam a nenhum plano: ligue-as em{' '}
          <Link to={featuresPath()} className="font-semibold text-foreground underline underline-offset-2">Funcionalidades</Link>.
        </p>
      )}
    </div>
  );
}
