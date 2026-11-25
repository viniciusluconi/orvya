import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Banner, Button, Card, DescriptionList, Field, IconButton, Icon, SearchBox, Skeleton, Switch, TextInput, useToast } from '@orvya/ui';
import { ApiError, api, errorMessage } from '@/lib/api';
import { dateTime, money } from '@/lib/format';
import { ErrorCard, useSaPerms } from '../../ui';
import type { AiAnalysisTask, AiCreditsAdminView, AiCreditsOfficeView } from './types';

const KEY = ['sa', 'integrations', 'ai-credits'] as const;

type Cost = { base: string; perStep: string; pageStep: string; includedPages: string };
type Pack = { id: string; credits: string; price: string; active: boolean };

const int = (v: string) => {
  const n = Number(v.trim());
  return v.trim() === '' || !Number.isFinite(n) ? null : Math.trunc(n);
};
/** Valor em reais com vírgula ("1.490,00") ou ponto ("59.90"). */
const dec = (v: string) => {
  const n = Number((v.includes(',') ? v.replace(/\./g, '').replace(',', '.') : v).trim());
  return v.trim() === '' || !Number.isFinite(n) ? null : n;
};
const brl = (v: string) => v.replace('.', ',');
function usd(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—';
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(value);
}

/**
 * Créditos da análise com IA (docs/modulos/creditos-ia.md): quanto cada tarefa usa, a franquia de cada plano, os
 * créditos da avaliação, os pacotes avulsos, a franquia negociada e a concessão para um escritório, e o custo real por
 * crédito para calibrar. A cobrança só vale para os escritórios com a funcionalidade `aiCredits`.
 */
export function AiCreditsPanel() {
  const perms = useSaPerms();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: KEY, queryFn: ({ signal }) => api.get<AiCreditsAdminView>('/superadmin/ai-credits', undefined, { signal }) });
  const v = q.data;
  const [costs, setCosts] = useState<Record<string, Cost>>({});
  const [plans, setPlans] = useState<Record<string, string>>({});
  const [packs, setPacks] = useState<Pack[]>([]);
  const [trial, setTrial] = useState('');
  const [validity, setValidity] = useState('');
  const [dueDays, setDueDays] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!v) return;
    setCosts(Object.fromEntries(Object.entries(v.settings.costs).map(([k, c]) => [k, { base: String(c.base), perStep: String(c.perStep), pageStep: String(c.pageStep), includedPages: String(c.includedPages) }])));
    setPlans(Object.fromEntries(v.plans.map((p) => [p.code, String(p.monthly)])));
    setPacks(v.settings.packs.map((p) => ({ id: p.id, credits: String(p.credits), price: brl(p.price), active: p.active })));
    setTrial(String(v.settings.trialCredits));
    setValidity(String(v.settings.packValidityMonths));
    setDueDays(String(v.settings.packDueDays));
    setErrors({});
  }, [v]);
  const save = useMutation({
    mutationFn: () =>
      api.put<AiCreditsAdminView>('/superadmin/ai-credits', {
        costs: Object.fromEntries(
          Object.entries(costs).map(([k, c]) => [k, v?.pageKinds.includes(k as AiAnalysisTask) ? { base: int(c.base), perStep: int(c.perStep), pageStep: int(c.pageStep), includedPages: int(c.includedPages) } : { base: int(c.base) }]),
        ),
        plans: Object.fromEntries(Object.entries(plans).map(([k, n]) => [k, int(n) ?? 0])),
        trialCredits: int(trial),
        packValidityMonths: int(validity),
        packDueDays: int(dueDays),
        packs: packs.map((p) => ({ id: p.id.trim(), credits: int(p.credits), price: dec(p.price), active: p.active })),
      }),
    onMutate: () => toast.loading('Salvando os créditos de IA…'),
    onSuccess: (data, _v, id) => {
      qc.setQueryData(KEY, data);
      toast.success('Créditos de IA salvos.', { id });
    },
    onError: (e, _v, id) => {
      if (e instanceof ApiError) setErrors(e.fieldErrors);
      toast.error(errorMessage(e), { id });
    },
  });
  if (q.isError) return <ErrorCard error={q.error} onRetry={q.refetch} />;
  if (!v) return <Skeleton count={6} height={22} />;
  const ro = !perms.canWrite;
  const setCost = (kind: string, patch: Partial<Cost>) => setCosts((c) => ({ ...c, [kind]: { ...c[kind], ...patch } }));
  const setPack = (i: number, patch: Partial<Pack>) => setPacks((list) => list.map((p, j) => (j === i ? { ...p, ...patch } : p)));

  return (
    <div className="space-y-6">
      <Banner tone={v.featureGlobal ? 'info' : 'warning'} title={v.featureGlobal ? 'Cobrança por créditos ligada para todos' : 'Cobrança por créditos desligada'}>
        A chave fica em Funcionalidades › Créditos da análise com IA, global ou por escritório. Sem ela, a análise segue só com os tetos diários. Preços, franquias e pacotes são decisão comercial: revise antes de ligar.
      </Banner>

      <Card title="Créditos por tarefa">
        <div className="stack">
          {v.costs.map((t) => {
            const c = costs[t.kind];
            if (!c) return null;
            const paged = v.pageKinds.includes(t.kind);
            return (
              <div key={t.kind} className="grid gap-3 border-b border-border pb-4 last:border-b-0 last:pb-0 md:grid-cols-[minmax(0,1fr)_repeat(4,minmax(0,8rem))]">
                <div className="text-sm font-normal md:pt-7">{t.label}</div>
                <Field label="Créditos" htmlFor={`aic-base-${t.kind}`} error={errors[`costs.${t.kind}.base`]}>
                  <TextInput id={`aic-base-${t.kind}`} inputMode="numeric" disabled={ro} value={c.base} onChange={(e) => setCost(t.kind, { base: e.target.value })} />
                </Field>
                {paged && (
                  <>
                    <Field label="Páginas incluídas" htmlFor={`aic-inc-${t.kind}`} error={errors[`costs.${t.kind}.includedPages`]}>
                      <TextInput id={`aic-inc-${t.kind}`} inputMode="numeric" disabled={ro} value={c.includedPages} onChange={(e) => setCost(t.kind, { includedPages: e.target.value })} />
                    </Field>
                    <Field label="+ créditos" htmlFor={`aic-step-${t.kind}`} error={errors[`costs.${t.kind}.perStep`]}>
                      <TextInput id={`aic-step-${t.kind}`} inputMode="numeric" disabled={ro} value={c.perStep} onChange={(e) => setCost(t.kind, { perStep: e.target.value })} />
                    </Field>
                    <Field label="a cada (páginas)" htmlFor={`aic-pages-${t.kind}`} error={errors[`costs.${t.kind}.pageStep`]}>
                      <TextInput id={`aic-pages-${t.kind}`} inputMode="numeric" disabled={ro} value={c.pageStep} onChange={(e) => setCost(t.kind, { pageStep: e.target.value })} />
                    </Field>
                  </>
                )}
              </div>
            );
          })}
          <p className="m-0 text-xs text-muted-foreground">
            Para não ter prejuízo: créditos da tarefa ≥ custo p90 da tarefa ÷ custo desejado por crédito. O uso dos últimos 30 dias, abaixo, mostra o custo real por crédito.
          </p>
        </div>
      </Card>

      <Card title="Franquia mensal e avaliação">
        <div className="grid gap-4 md:grid-cols-3">
          {v.plans.map((p) => (
            <Field key={p.code} label={`${p.name}${p.isPublic ? '' : ' (fora do catálogo)'}`} htmlFor={`aic-plan-${p.code}`} error={errors[`plans.${p.code}`]} hint="Créditos por mês, do dia 1º ao fim do mês.">
              <TextInput id={`aic-plan-${p.code}`} inputMode="numeric" disabled={ro} value={plans[p.code] ?? '0'} onChange={(e) => setPlans((x) => ({ ...x, [p.code]: e.target.value }))} />
            </Field>
          ))}
          <Field label="Avaliação grátis" htmlFor="aic-trial" error={errors.trialCredits} hint="Uma vez por escritório, até o fim da avaliação.">
            <TextInput id="aic-trial" inputMode="numeric" disabled={ro} value={trial} onChange={(e) => setTrial(e.target.value)} />
          </Field>
        </div>
      </Card>

      <Card title="Pacotes avulsos">
        <div className="stack">
          {packs.map((p, i) => (
            <div key={i} className="grid items-end gap-3 md:grid-cols-[minmax(0,10rem)_minmax(0,9rem)_minmax(0,9rem)_auto_auto]">
              <Field label="Código" htmlFor={`aic-pack-id-${i}`} error={errors[`packs.${i}.id`]}>
                <TextInput id={`aic-pack-id-${i}`} disabled={ro} value={p.id} onChange={(e) => setPack(i, { id: e.target.value })} />
              </Field>
              <Field label="Créditos" htmlFor={`aic-pack-credits-${i}`} error={errors[`packs.${i}.credits`]}>
                <TextInput id={`aic-pack-credits-${i}`} inputMode="numeric" disabled={ro} value={p.credits} onChange={(e) => setPack(i, { credits: e.target.value })} />
              </Field>
              <Field label="Preço (R$)" htmlFor={`aic-pack-price-${i}`} error={errors[`packs.${i}.price`]}>
                <TextInput id={`aic-pack-price-${i}`} inputMode="decimal" disabled={ro} value={p.price} onChange={(e) => setPack(i, { price: e.target.value })} />
              </Field>
              <div className="pb-2">
                <Switch checked={p.active} disabled={ro} onChange={(active) => setPack(i, { active })} label="À venda" />
              </div>
              {!ro && (
                <IconButton label="Remover o pacote" variant="ghost" onClick={() => setPacks((list) => list.filter((_, j) => j !== i))}>
                  <Icon name="trash-alt" />
                </IconButton>
              )}
            </div>
          ))}
          {!ro && packs.length < 6 && (
            <div>
              <Button variant="outline" size="sm" onClick={() => setPacks((list) => [...list, { id: `P${list.length + 1}`, credits: '100', price: '59,00', active: false }])}>Adicionar pacote</Button>
            </div>
          )}
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Validade dos créditos comprados (meses)" htmlFor="aic-validity" error={errors.packValidityMonths}>
              <TextInput id="aic-validity" inputMode="numeric" disabled={ro} value={validity} onChange={(e) => setValidity(e.target.value)} />
            </Field>
            <Field label="Prazo para pagar o pedido (dias)" htmlFor="aic-due" error={errors.packDueDays} hint="Sem pagamento até o vencimento, o pedido é cancelado.">
              <TextInput id="aic-due" inputMode="numeric" disabled={ro} value={dueDays} onChange={(e) => setDueDays(e.target.value)} />
            </Field>
          </div>
        </div>
        {!ro && (
          <div className="mt-4">
            <Button loading={save.isPending} onClick={() => save.mutate()}>Salvar créditos</Button>
          </div>
        )}
      </Card>

      <OfficeCredits ro={ro} overrides={v.offices} />

      <Card title={`Uso nos últimos ${v.stats.days} dias`}>
        <div className="stack">
          <DescriptionList
            inline
            divided
            items={[
              ['Créditos usados', v.stats.debited.toLocaleString('pt-BR')],
              ['Devolvidos', v.stats.refunded.toLocaleString('pt-BR')],
              ['Pacotes vendidos', `${v.stats.packsSold.toLocaleString('pt-BR')} (${money(v.stats.packsRevenue ?? '0')})`],
            ]}
          />
          <ul className="m-0 list-none space-y-1 p-0 text-sm">
            {v.stats.tasks.filter((t) => t.count > 0).map((t) => (
              <li key={t.kind}>
                <span className="font-normal">{t.label}</span>: {t.count.toLocaleString('pt-BR')} análise(s), {t.credits.toLocaleString('pt-BR')} crédito(s), {usd(t.costPerCredit)} por crédito, custo p90 {usd(t.p90Cost)} e máximo {usd(t.maxCost)}
              </li>
            ))}
          </ul>
          {v.stats.tasks.every((t) => t.count === 0) && <p className="m-0 text-sm text-muted-foreground">Nenhuma análise cobrada em créditos ainda.</p>}
        </div>
      </Card>
    </div>
  );
}

interface OfficeHit {
  id: string;
  name: string;
  slug: string;
}

/** Franquia negociada e concessão de créditos para um escritório, com o saldo e o extrato recente. */
function OfficeCredits({ ro, overrides }: { ro: boolean; overrides: AiCreditsAdminView['offices'] }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [term, setTerm] = useState('');
  const [tenantId, setTenantId] = useState<string | null>(null);
  const [monthly, setMonthly] = useState('');
  const [grant, setGrant] = useState({ credits: '', months: '3', note: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const search = useQuery({
    queryKey: ['sa', 'tenants', 'ai-credits-search', term],
    queryFn: ({ signal }) => api.get<{ data: OfficeHit[] }>('/superadmin/tenants', { q: term, pageSize: 20 }, { signal }),
    enabled: term.trim().length >= 2,
  });
  const office = useQuery({
    queryKey: ['sa', 'ai-credits', 'office', tenantId],
    queryFn: ({ signal }) => api.get<AiCreditsOfficeView>(`/superadmin/ai-credits/offices/${tenantId}`, undefined, { signal }),
    enabled: !!tenantId,
  });
  const o = office.data;
  useEffect(() => setMonthly(o?.monthlyOverride !== null && o?.monthlyOverride !== undefined ? String(o.monthlyOverride) : ''), [o]);
  const saveMonthly = useMutation({
    mutationFn: (value: number | null) => api.put<AiCreditsAdminView>('/superadmin/ai-credits', { offices: { [tenantId!]: value } }),
    onSuccess: (data) => {
      qc.setQueryData(KEY, data);
      void office.refetch();
      toast.success('Franquia do escritório salva.');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const give = useMutation({
    mutationFn: () => api.post<AiCreditsOfficeView>(`/superadmin/ai-credits/offices/${tenantId}/grant`, { credits: int(grant.credits), months: int(grant.months), note: grant.note }),
    onSuccess: (data) => {
      qc.setQueryData(['sa', 'ai-credits', 'office', tenantId], data);
      setGrant({ credits: '', months: '3', note: '' });
      setErrors({});
      toast.success('Créditos concedidos.');
    },
    onError: (e) => {
      if (e instanceof ApiError) setErrors(e.fieldErrors);
      toast.error(errorMessage(e));
    },
  });

  return (
    <Card title="Escritório">
      <div className="stack">
        {overrides.length > 0 && (
          <div className="stack-sm">
            <strong className="text-sm">Franquias negociadas</strong>
            <ul className="m-0 list-none space-y-1 p-0 text-sm">
              {overrides.map((x) => (
                <li key={x.tenantId}>
                  <button type="button" className="text-primary-text hover:underline" onClick={() => setTenantId(x.tenantId)}>{x.name}</button>: {x.monthly.toLocaleString('pt-BR')} crédito(s) por mês
                </li>
              ))}
            </ul>
          </div>
        )}
        <SearchBox autoComplete="off" inputLabel="Buscar escritório" placeholder="Nome, CPF/CNPJ ou identificador" value={term} minLength={2} onCommit={setTerm} />
        {search.data && search.data.data.length > 0 && !tenantId && (
          <ul className="m-0 list-none space-y-1 p-0 text-sm">
            {search.data.data.slice(0, 8).map((t) => (
              <li key={t.id}>
                <button type="button" className="text-primary-text hover:underline" onClick={() => setTenantId(t.id)}>{t.name}</button>
                <span className="text-xs text-muted-foreground"> · {t.slug}</span>
              </li>
            ))}
          </ul>
        )}
        {tenantId && office.isError && <ErrorCard error={office.error} onRetry={office.refetch} />}
        {tenantId && !o && !office.isError && <Skeleton count={3} />}
        {o && (
          <div className="stack">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong className="text-sm">{o.tenant.name}</strong>
              <Button size="sm" variant="ghost" onClick={() => setTenantId(null)}>Escolher outro</Button>
            </div>
            {!o.active && <Banner tone="info" title="Cobrança por créditos desligada para este escritório">A franquia e os créditos ficam guardados e valem quando a chave for ligada.</Banner>}
            <DescriptionList
              inline
              divided
              items={[
                ['Plano', o.tenant.planName ?? '—'],
                ['Saldo', `${o.balance.toLocaleString('pt-BR')} crédito(s)`],
                ['Franquia mensal', `${o.monthly.toLocaleString('pt-BR')} crédito(s)${o.monthlyOverride !== null ? ' (negociada)' : ' (do plano)'}`],
              ]}
            />
            {!ro && (
              <div className="grid items-end gap-3 md:grid-cols-[minmax(0,14rem)_auto_auto]">
                <Field label="Franquia negociada (créditos por mês)" htmlFor="aic-office-monthly" hint="Vazio: a do plano.">
                  <TextInput id="aic-office-monthly" inputMode="numeric" value={monthly} onChange={(e) => setMonthly(e.target.value)} />
                </Field>
                <Button variant="outline" loading={saveMonthly.isPending} onClick={() => saveMonthly.mutate(int(monthly))}>Salvar franquia</Button>
                {o.monthlyOverride !== null && <Button variant="ghost" disabled={saveMonthly.isPending} onClick={() => saveMonthly.mutate(null)}>Voltar à do plano</Button>}
              </div>
            )}
            {!ro && (
              <div className="grid items-end gap-3 md:grid-cols-[minmax(0,8rem)_minmax(0,8rem)_minmax(0,1fr)_auto]">
                <Field label="Conceder créditos" htmlFor="aic-grant-credits" error={errors.credits}>
                  <TextInput id="aic-grant-credits" inputMode="numeric" value={grant.credits} onChange={(e) => setGrant((g) => ({ ...g, credits: e.target.value }))} />
                </Field>
                <Field label="Validade (meses)" htmlFor="aic-grant-months" error={errors.months}>
                  <TextInput id="aic-grant-months" inputMode="numeric" value={grant.months} onChange={(e) => setGrant((g) => ({ ...g, months: e.target.value }))} />
                </Field>
                <Field label="Motivo" htmlFor="aic-grant-note" error={errors.note}>
                  <TextInput id="aic-grant-note" value={grant.note} onChange={(e) => setGrant((g) => ({ ...g, note: e.target.value }))} placeholder="Cortesia do beta, negociação, correção…" />
                </Field>
                <Button loading={give.isPending} onClick={() => give.mutate()}>Conceder</Button>
              </div>
            )}
            {o.movements.length > 0 && (
              <ul className="m-0 list-none space-y-1 p-0 text-sm">
                {o.movements.map((m) => (
                  <li key={m.id} className="flex flex-wrap justify-between gap-x-3">
                    <span>{dateTime(m.createdAt)} · {m.note ?? m.kind}{m.userName ? ` · ${m.userName}` : ''}</span>
                    <span className="text-muted-foreground">{m.amount > 0 ? `+${m.amount}` : m.amount} · saldo {m.balanceAfter}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </Card>
  );
}
