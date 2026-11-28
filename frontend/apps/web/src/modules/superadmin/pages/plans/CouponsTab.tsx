import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Banner, Button, Checkbox, COLUMN_WIDTH, DescriptionList, EmptyState, Field, FormModal, FormRow, Modal, MoneyInput, Pagination, SearchBox, Select, Skeleton, Switch, Table, CalendarInput, isLocalDateTime, TextInput, Toolbar, useConfirm, useToast, type BadgeTone } from '@orvya/ui';
import { AddButton } from '@/components/AddButton';
import { COUPON_DISCOUNT_TYPE_LABEL, COUPON_DISCOUNT_TYPES, COUPON_MAX_PERCENT, couponCreateSchema, couponUpdateSchema, type CouponDiscountType } from '@orvya/shared';
import { api, errorMessage } from '@/lib/api';
import { dateTime, money } from '@/lib/format';
import { useFormErrors } from '@/lib/forms';
import { ErrorCard, TenantLink, useSaPerms, type AdminPage } from '../../ui';
import { useListParams } from '../../kit';
import { cycleLabel, localDateTime } from '../../format';

const QUERY_KEY = ['sa', 'coupons'];
const PATH = '/superadmin/coupons';
const CYCLES = [{ value: 'MONTHLY', label: 'Mensal' }, { value: 'YEARLY', label: 'Anual' }] as const;
type Cycle = (typeof CYCLES)[number]['value'];

interface Coupon {
  id: string;
  code: string;
  description: string | null;
  discountType: CouponDiscountType;
  discountValue: string;
  validFrom: string | null;
  validUntil: string | null;
  maxRedemptions: number | null;
  redeemedCount: number;
  planCodes: string[];
  cycles: Cycle[];
  isActive: boolean;
  available: boolean;
}
interface CouponDetail extends Coupon {
  redemptions: { id: string; tenant: { id: string; name: string }; planCode: string; cycle: string; createdAt: string; releasedAt: string | null; originalValue: string; discountValue: string; finalValue: string }[];
}

const discountLabel = (c: Pick<Coupon, 'discountType' | 'discountValue'>) => (c.discountType === 'PERCENT' ? `${Number(c.discountValue).toLocaleString('pt-BR')}%` : money(c.discountValue));
const usageLabel = (c: Pick<Coupon, 'redeemedCount' | 'maxRedemptions'>) => (c.maxRedemptions === null ? `${c.redeemedCount} ${c.redeemedCount === 1 ? 'uso' : 'usos'}` : `${c.redeemedCount} de ${c.maxRedemptions}`);

/** Situação do cupom com o tom do Badge (as mesmas cores de antes, sem passar por códigos de status de outra entidade). */
function couponState(c: Coupon): { tone: BadgeTone; label: string } {
  const now = Date.now();
  if (!c.isActive) return { tone: 'danger', label: 'Desativado' };
  if (c.validFrom && Date.parse(c.validFrom) > now) return { tone: 'info', label: 'Agendado' };
  if (c.validUntil && Date.parse(c.validUntil) <= now) return { tone: 'neutral', label: 'Expirado' };
  if (c.maxRedemptions !== null && c.redeemedCount >= c.maxRedemptions) return { tone: 'neutral', label: 'Esgotado' };
  return { tone: 'success', label: 'Disponível' };
}

const toIso = (value: string) => (value ? new Date(value).toISOString() : null);

/** A rota de edição repõe padrões nos campos ausentes: toda alteração leva o cadastro completo. */
const updatePayload = (c: Coupon) => ({
  description: c.description, validFrom: c.validFrom, validUntil: c.validUntil, maxRedemptions: c.maxRedemptions, planCodes: c.planCodes, cycles: c.cycles,
  isActive: c.isActive,
});

function CouponForm({ coupon, onClose }: { coupon?: Coupon; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const { errors, setErrors, validate, apiError, clear } = useFormErrors();
  const editing = !!coupon;
  const [code, setCode] = useState(coupon?.code ?? '');
  const [discountType, setDiscountType] = useState<CouponDiscountType>(coupon?.discountType ?? 'PERCENT');
  const [discountValue, setDiscountValue] = useState(coupon?.discountValue ?? '');
  const [description, setDescription] = useState(coupon?.description ?? '');
  const [validFrom, setValidFrom] = useState(localDateTime(coupon?.validFrom ?? null));
  const [validUntil, setValidUntil] = useState(localDateTime(coupon?.validUntil ?? null));
  const [maxRedemptions, setMaxRedemptions] = useState(coupon?.maxRedemptions ? String(coupon.maxRedemptions) : '');
  const [planCodes, setPlanCodes] = useState<string[]>(coupon?.planCodes ?? []);
  const [cycles, setCycles] = useState<Cycle[]>(coupon?.cycles ?? []);
  const [isActive, setIsActive] = useState(coupon?.isActive ?? true);
  const plans = useQuery({ queryKey: ['sa', 'options', 'plans'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<{ code: string; name: string; isActive: boolean }[]>('/superadmin/options/plans', undefined, { signal }) });
  const save = useMutation({
    mutationFn: (body: unknown) => (coupon ? api.patch(`${PATH}/${coupon.id}`, body) : api.post(PATH, body)),
    onMutate: () => toast.loading('Salvando o cupom…'),
    onSuccess: (_r, _v, id) => {
      toast.success(editing ? 'Cupom salvo.' : 'Cupom criado.', { id });
      void qc.invalidateQueries({ queryKey: QUERY_KEY });
      onClose();
    },
    onError: (e, _v, id) => apiError(e, id),
  });
  const submit = () => {
    if (validFrom && !isLocalDateTime(validFrom)) return setErrors({ validFrom: 'Informe a data e a hora de início.' });
    if (validUntil && !isLocalDateTime(validUntil)) return setErrors({ validUntil: 'Informe a data e a hora de término.' });
    if (validFrom && validUntil && validUntil <= validFrom) return setErrors({ validUntil: 'O fim da validade deve ser posterior ao início.' });
    const shared = {
      description, validFrom: toIso(validFrom), validUntil: toIso(validUntil), maxRedemptions: maxRedemptions.trim() ? maxRedemptions : null, planCodes, cycles,
      isActive,
    };
    const body = editing ? validate(couponUpdateSchema, shared) : validate(couponCreateSchema, { ...shared, code, discountType, discountValue: discountValue.replace(',', '.') });
    if (body) save.mutate(body);
  };
  const toggle = <T extends string>(list: T[], value: T, on: boolean) => (on ? [...list, value] : list.filter((item) => item !== value));
  const planOptions = (plans.data ?? []).filter((plan) => plan.isActive || planCodes.includes(plan.code));
  return (
    <FormModal open onClose={onClose} title={editing ? `Editar cupom ${coupon.code}` : 'Novo cupom'} confirmLabel={editing ? 'Salvar cupom' : 'Criar cupom'} loading={save.isPending} onConfirm={submit}>
      <Banner tone="info">O desconto vale para todas as renovações enquanto o plano e o ciclo forem mantidos.</Banner>
      {editing ? (
        <DescriptionList items={[['Código', coupon.code], ['Desconto', discountLabel(coupon)]]} />
      ) : (
        <>
          <Field label="Código" required htmlFor="coupon-code" error={errors.code} hint="De 3 a 30 letras, números, hífen ou sublinhado. Não muda depois de criar.">
            <TextInput id="coupon-code" value={code} maxLength={30} autoComplete="off" invalid={!!errors.code} onChange={(event) => { clear('code'); setCode(event.target.value.toUpperCase()); }} />
          </Field>
          <FormRow>
            <Field label="Tipo de desconto" required>
              <Select aria-label="Tipo de desconto" value={discountType} options={COUPON_DISCOUNT_TYPES.map((value) => ({ value, label: COUPON_DISCOUNT_TYPE_LABEL[value] }))} onChange={(event) => { clear('discountValue'); setDiscountValue(''); setDiscountType(event.target.value as CouponDiscountType); }} />
            </Field>
            <Field label={discountType === 'PERCENT' ? 'Desconto (%)' : 'Desconto (R$)'} required htmlFor="coupon-value" error={errors.discountValue} hint={discountType === 'PERCENT' ? `Até ${COUPON_MAX_PERCENT}%. Não muda depois de criar.` : 'Não muda depois de criar.'}>
              {discountType === 'PERCENT'
                ? <TextInput id="coupon-value" inputMode="decimal" value={discountValue} invalid={!!errors.discountValue} onChange={(event) => { clear('discountValue'); setDiscountValue(event.target.value); }} />
                : <MoneyInput id="coupon-value" value={discountValue} invalid={!!errors.discountValue} onChange={(value) => { clear('discountValue'); setDiscountValue(value ?? ''); }} />}
            </Field>
          </FormRow>
        </>
      )}
      <Field label="Descrição" htmlFor="coupon-description" error={errors.description} hint="Uso interno; também orienta o assistente.">
        <TextInput id="coupon-description" maxLength={200} value={description} onChange={(event) => setDescription(event.target.value)} />
      </Field>
      <FormRow>
        <Field label="Válido a partir de" htmlFor="coupon-from" error={errors.validFrom}>
          <CalendarInput id="coupon-from" type="datetime-local" value={validFrom} invalid={!!errors.validFrom} onChange={next => { clear('validFrom'); setValidFrom(next); }} />
        </Field>
        <Field label="Válido até" htmlFor="coupon-until" error={errors.validUntil}>
          <CalendarInput id="coupon-until" type="datetime-local" value={validUntil} invalid={!!errors.validUntil} onChange={next => { clear('validUntil'); setValidUntil(next); }} />
        </Field>
      </FormRow>
      <Field label="Limite de usos" htmlFor="coupon-max" error={errors.maxRedemptions} hint="Em branco, sem limite. Cada escritório usa o cupom uma vez.">
        <TextInput id="coupon-max" type="number" min={1} value={maxRedemptions} invalid={!!errors.maxRedemptions} onChange={(event) => { clear('maxRedemptions'); setMaxRedemptions(event.target.value); }} />
      </Field>
      <Field label="Planos" hint="Sem nenhum marcado, vale para todos.">
        {plans.isError ? <ErrorCard error={plans.error} onRetry={plans.refetch} /> : !plans.data ? <Skeleton count={2} /> : (
          <div className="grid gap-2 sm:grid-cols-2">
            {planOptions.map((plan) => <Checkbox key={plan.code} checked={planCodes.includes(plan.code)} label={plan.name} onCheckedChange={(checked) => setPlanCodes(toggle(planCodes, plan.code, checked === true))} />)}
          </div>
        )}
      </Field>
      <Field label="Ciclos" hint="Sem nenhum marcado, vale para os dois.">
        <div className="flex flex-wrap gap-4">
          {CYCLES.map(({ value, label }) => <Checkbox key={value} checked={cycles.includes(value)} label={label} onCheckedChange={(checked) => setCycles(toggle(cycles, value, checked === true))} />)}
        </div>
      </Field>
      <Switch checked={isActive} onChange={setIsActive} label="Cupom ativo" />
    </FormModal>
  );
}

function CouponUsage({ id, onClose }: { id: string; onClose: () => void }) {
  const q = useQuery({ queryKey: [...QUERY_KEY, id], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<CouponDetail>(`${PATH}/${id}`, undefined, { signal }) });
  const d = q.data;
  return (
    <Modal open onClose={onClose} size="xwide" title={d ? `Cupom ${d.code}` : 'Cupom'}>
      {q.isError ? <ErrorCard error={q.error} onRetry={q.refetch} /> : !d ? <Skeleton count={5} /> : (
        <div className="stack-sm">
          <DescriptionList
            items={[
              ['Desconto', discountLabel(d)],
              ['Usos', usageLabel(d)],
              ['Validade', d.validFrom || d.validUntil ? `${d.validFrom ? dateTime(d.validFrom) : 'Desde o cadastro'} até ${d.validUntil ? dateTime(d.validUntil) : 'sem fim'}` : 'Sem prazo'],
              ['Planos', d.planCodes.join(', ') || 'Todos'],
              ['Ciclos', d.cycles.map(cycleLabel).join(', ') || 'Todos'],
            ]}
          />
          {d.redemptions.length ? (
            <Table
              caption="Usos do cupom"
              rowKey={(row) => row.id}
              rows={d.redemptions}
              columns={[
                { key: 'tenant', header: 'Escritório', render: (row) => <TenantLink tenant={row.tenant} /> },
                { key: 'plan', header: 'Plano', render: (row) => `${row.planCode} · ${cycleLabel(row.cycle)}` },
                { key: 'original', header: 'Valor original', width: COLUMN_WIDTH.money, align: 'right', render: (row) => money(row.originalValue) },
                { key: 'final', header: 'Valor final', width: COLUMN_WIDTH.money, align: 'right', render: (row) => money(row.finalValue) },
                { key: 'at', header: 'Data', width: COLUMN_WIDTH.dateTime, render: (row) => dateTime(row.createdAt) },
                { key: 'state', header: 'Situação', width: COLUMN_WIDTH.status, render: (row) => <Badge tone={row.releasedAt ? 'neutral' : 'success'}>{row.releasedAt ? 'Devolvido' : 'Usado'}</Badge> },
              ]}
            />
          ) : <EmptyState compact illustration="coupon" title="Este cupom ainda não foi usado" />}
        </div>
      )}
    </Modal>
  );
}

/** Cupons de desconto da contratação, no contexto de Planos. `?new=coupon` abre a gaveta de criação. */
export function CouponsTab() {
  const perms = useSaPerms();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const list = useListParams(['q'] as const);
  const [params, setParams] = useSearchParams();
  const [editing, setEditingState] = useState<Coupon | null>(null);
  const creating = params.get('new') === 'coupon';
  const setEditing = (value: Coupon | 'new' | null) => {
    if (value === 'new' || (value === null && creating)) setParams((previous) => { const next = new URLSearchParams(previous); if (value === 'new') next.set('new', 'coupon'); else next.delete('new'); return next; }, { replace: true });
    setEditingState(value === 'new' ? null : value);
  };
  const [usage, setUsage] = useState<string | null>(null);
  const query = list.apiQuery;
  const q = useQuery({ queryKey: [...QUERY_KEY, 'list', query], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<AdminPage<Coupon>>(PATH, query, { signal }), placeholderData: keepPreviousData });
  const toggle = useMutation({
    mutationFn: (row: Coupon) => api.patch(`${PATH}/${row.id}`, { ...updatePayload(row), isActive: !row.isActive }),
    onSuccess: (_r, row) => { toast.success(row.isActive ? 'Cupom desativado.' : 'Cupom ativado.'); void qc.invalidateQueries({ queryKey: QUERY_KEY }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: (row: Coupon) => api.del(`${PATH}/${row.id}`),
    onMutate: () => toast.loading('Excluindo o cupom…'),
    onSuccess: (_r, _v, id) => { toast.success('Cupom excluído.', { id }); void qc.invalidateQueries({ queryKey: QUERY_KEY }); },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  return (
    <>
      <Toolbar>
        <SearchBox autoComplete="off" inputLabel="Código ou descrição" placeholder="Código ou descrição" value={list.filters.q} minLength={2} onCommit={(value) => list.setFilter({ q: value })} />
        {list.hasFilters && <Button variant="link" size="sm" onClick={list.clear}>Limpar filtros</Button>}
      </Toolbar>
      <Table<Coupon>
        caption="Cupons"
        rows={q.data?.data ?? []}
        rowKey={(row) => row.id}
        loading={!q.data && !q.isError}
        refreshing={q.isPlaceholderData}
        error={q.isError && !q.data ? <ErrorCard error={q.error} onRetry={q.refetch} /> : undefined}
        empty={list.hasFilters
          ? <EmptyState compact filtered title="Nenhum cupom encontrado" />
          : <EmptyState compact illustration="coupon" title="Nenhum cupom cadastrado" action={perms.canBilling ? <AddButton label="Adicionar cupom" onClick={() => setEditing('new')} /> : undefined} />}
        columns={[
          { key: 'code', header: 'Cupom', render: (row) => <span className="block min-w-0"><span className="font-semibold">{row.code}</span>{row.description && <span className="block break-words text-xs text-muted-foreground">{row.description}</span>}</span> },
          { key: 'discount', header: 'Desconto', render: discountLabel },
          { key: 'plans', header: 'Planos', hideBelow: 'lg', render: (row) => row.planCodes.length ? row.planCodes.join(', ') : 'Todos' },
          { key: 'validity', header: 'Válido até', render: (row) => <span className="whitespace-nowrap">{row.validUntil ? dateTime(row.validUntil) : 'Sem prazo'}</span> },
          { key: 'usage', header: 'Usos', align: 'right', render: usageLabel },
          { key: 'state', header: 'Situação', render: (row) => { const state = couponState(row); return <Badge tone={state.tone}>{state.label}</Badge>; } },
        ]}
        // A linha inteira abre os usos do cupom, como nas demais listagens do painel.
        onRowClick={(row) => setUsage(row.id)}
        rowLabel={(row) => `Ver usos do cupom ${row.code}`}
        rowMenuLabel={(row) => `Ações para ${row.code}`}
        rowMenu={(row) => [
          { label: 'Ver usos', onClick: () => setUsage(row.id) },
          { label: 'Editar', onClick: () => setEditing(row), hidden: !perms.canBilling },
          { label: row.isActive ? 'Desativar' : 'Ativar', onClick: () => toggle.mutate(row), hidden: !perms.canBilling, disabled: toggle.isPending },
          { separator: true },
          {
            label: 'Excluir', danger: true, hidden: !perms.canBilling || row.redeemedCount > 0,
            onClick: async () => { if (await confirm({ title: 'Excluir este cupom?', message: `O código ${row.code} deixará de existir. Quem o recebeu não conseguirá usá-lo.`, confirmLabel: 'Excluir cupom', danger: true })) remove.mutate(row); },
          },
        ]}
      />
      {q.data && <Pagination page={q.data.page} pageSize={q.data.pageSize} total={q.data.total} onPage={list.setPage} onPageSize={list.setPageSize} />}
      {(editing || creating) && <CouponForm coupon={editing ?? undefined} onClose={() => setEditing(null)} />}
      {usage && <CouponUsage id={usage} onClose={() => setUsage(null)} />}
    </>
  );
}
