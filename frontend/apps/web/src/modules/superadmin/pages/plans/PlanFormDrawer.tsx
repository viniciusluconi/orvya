import { FormErrorSummary } from '@orvya/ui';
import { useSingleFlight } from '@/lib/useSingleFlight';
import { useDraftGuard, Modal, ModalActions } from '@orvya/ui';
import { useEffect, useId, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Controller, useFieldArray, useForm, type FieldPath } from 'react-hook-form';
import {
  Icon,
  AddLink,
  Button,
  Card,
  Disclosure,
  Field,
  IconButton,
  MoneyInput,
  Select,
  Skeleton,
  Textarea,
  CalendarInput,
  TextInput,
  useToast,
} from '@orvya/ui';
import { ADDON_LABEL, ADDON_TYPES, planInputSchema, effectivePlanPromo } from '@orvya/shared';
import { api, ApiError } from '@/lib/api';
import { money } from '@/lib/format';
import { applyApiErrors } from '@/lib/forms';
import { ME_KEY } from '@/lib/auth';
import { ErrorCard, useOperationToast, useSaPerms, type OperationTracking } from '../../ui';
import { annualInfo, type PlanAdmin } from '../../billing/shared';
import { officePath } from '../../paths';
import { PlanFunctionsField } from './PlanFunctions';

// Formulário de plano — doc 05 §4.5.

interface RepriceRun {
  status: string;
  total: number;
  processed: number;
  scheduled: number;
  skipped: number;
  failed: number;
  failures: { tenantId: string; error: string }[];
}
/** Situações em que o reajuste não avança sozinho: acompanhamento automático e aviso se encerram. */
const REPRICE_STOPPED = ['COMPLETED', 'INTERRUPTED', 'WAITING_QUEUE'];

interface FormValues {
  code: string;
  name: string;
  description: string;
  audience: string;
  isPublic: boolean;
  isActive: boolean;
  trialDays: string;
  maxUsers: string;
  monitoredLawsuits: string;
  publicationNames: string;
  features: Record<string, boolean>;
  monthly: string | null;
  monthlyPromo: string | null;
  monthlyPromoUntil: string;
  yearly: string | null;
  yearlyPromo: string | null;
  yearlyPromoUntil: string;
  addons: { type: string; included: string; maxQuantity: string; unitPrice: string | null }[];
}

const EMPTY: FormValues = {
  code: '',
  name: '',
  description: '',
  audience: '',
  isPublic: true,
  isActive: true,
  trialDays: '10',
  maxUsers: '1',
  monitoredLawsuits: '0',
  publicationNames: '0',
  features: {},
  monthly: null,
  monthlyPromo: null,
  yearly: null,
  yearlyPromo: null,
  monthlyPromoUntil: '',
  yearlyPromoUntil: '',
  addons: [],
};

// O campo representa o último dia da oferta no fuso de Brasília.
const promoDay = (end?: string | null) =>
  end ? new Date(Date.parse(end) - 3 * 3600000 - 1).toISOString().slice(0, 10) : '';
const promoEnd = (day: string) =>
  day ? new Date(Date.parse(`${day}T00:00:00-03:00`) + 86400000).toISOString() : null;

function fromPlan(p: PlanAdmin): FormValues {
  const m = p.prices.find((x) => x.cycle === 'MONTHLY');
  const y = p.prices.find((x) => x.cycle === 'YEARLY');
  return {
    code: p.code,
    name: p.name,
    description: p.description ?? '',
    audience: p.audience ?? '',
    isPublic: p.isPublic,
    isActive: p.isActive,
    trialDays: String(p.trialDays),
    maxUsers: String(p.maxUsers),
    monitoredLawsuits: String(p.monitoredLawsuits),
    publicationNames: String(p.publicationNames),
    features: { ...(p.features ?? {}) },
    monthly: m?.value ?? null,
    monthlyPromo: m?.promoValue ?? null,
    yearly: y?.value ?? null,
    yearlyPromo: y?.promoValue ?? null,
    monthlyPromoUntil: promoDay(m?.promoEndsAt),
    yearlyPromoUntil: promoDay(y?.promoEndsAt),
    addons: p.addons.map((a) => ({
      type: a.type,
      included: String(a.included),
      maxQuantity: String(a.maxQuantity),
      unitPrice: a.unitPrice,
    })),
  };
}

function toPayload(v: FormValues) {
  const prices = [
    v.monthly !== null && v.monthly !== ''
      ? {
          cycle: 'MONTHLY',
          value: v.monthly,
          promoValue: v.monthlyPromo || null,
          ...(v.monthlyPromoUntil
            ? { promoEndsAt: v.monthlyPromo ? promoEnd(v.monthlyPromoUntil) : null }
            : {}),
        }
      : null,
    v.yearly !== null && v.yearly !== ''
      ? {
          cycle: 'YEARLY',
          value: v.yearly,
          promoValue: v.yearlyPromo || null,
          ...(v.yearlyPromoUntil ? { promoEndsAt: v.yearlyPromo ? promoEnd(v.yearlyPromoUntil) : null } : {}),
        }
      : null,
  ].filter((price) => price !== null);
  return {
    code: v.code.trim().toUpperCase() || undefined,
    name: v.name,
    description: v.description || null,
    audience: v.audience || null,
    isPublic: v.isPublic,
    isActive: v.isActive,
    trialDays: v.trialDays,
    maxUsers: v.maxUsers,
    monitoredLawsuits: v.monitoredLawsuits,
    publicationNames: v.publicationNames,
    features: v.features,
    prices,
    addons: v.addons.map((a) => ({ ...a, unitPrice: a.unitPrice ?? '' })),
  };
}

/**
 * Criação e edição de plano numa gaveta larga: preços e promoções, limites jurídicos, adicionais e recursos
 * incluídos. O reajuste das assinaturas existentes continua opcional e acompanhado aqui.
 */
export function PlanFormDrawer({
  planId,
  onClose,
  onCreated,
}: {
  planId: string;
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const id = planId === 'new' ? undefined : planId;
  const isNew = !id;
  const formId = useId();
  const [searchParams, setSearchParams] = useSearchParams();
  const perms = useSaPerms();
  const toast = useToast();
  const [priceReview, setPriceReview] = useState<FormValues | null>(null);
  const qc = useQueryClient();
  const plan = useQuery({
    queryKey: ['sa', 'plans', 'one', id],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<PlanAdmin>(`/superadmin/plans/${id}`, undefined, { signal }),
    enabled: !isNew,
  });
  const pricePreview = useQuery({
    queryKey: ['sa', 'plans', id, 'reprice-preview', priceReview],
    queryFn: () =>
      api.post<{ total: number; eligible: number; exceptions: number }>(
        `/superadmin/plans/${id}/reprice-preview`,
        { prices: toPayload(priceReview!).prices },
      ),
    enabled: !!id && !!priceReview,
    retry: false,
  });
  const urlRun = searchParams.get('reprice');
  const runId = urlRun ?? plan.data?.latestRepriceId;
  const reprice = useQuery({
    queryKey: ['sa', 'plans', id, 'reprice', runId],
    queryFn: () => api.get<RepriceRun>(`/superadmin/plans/${id}/reprices/${runId}`),
    enabled: !!id && !!runId,
    refetchInterval: (q) => (REPRICE_STOPPED.includes(q.state.data?.status ?? '') ? false : 2000),
  });
  // Reajustes já concluídos só aparecem para quem acabou de iniciá-los; o aviso acompanha apenas o reajuste desta visita.
  const showReprice = !!runId && (!!urlRun || (!!reprice.data && reprice.data.status !== 'COMPLETED'));
  const [repriceTracking, setRepriceTracking] = useState<OperationTracking | null>(null);
  useOperationToast(repriceTracking, reprice.data, {
    describe: (r) => {
      if (r.status === 'COMPLETED')
        return {
          tone: r.failed ? 'warning' : 'success',
          message: `Reajuste: ${r.scheduled} agendadas, ${r.skipped} exceções preservadas, ${r.failed} falhas.`,
        };
      if (REPRICE_STOPPED.includes(r.status))
        return {
          tone: 'warning',
          message: 'O reajuste parou antes do fim. Use Retomar processamento nesta página.',
        };
      return { running: 'Aplicando reajuste nas próximas renovações…' };
    },
    whenLeaving: 'Reajuste em processamento. Abra este plano para acompanhar o resultado.',
    onSettled: () => setRepriceTracking(null),
  });
  const resumeReprice = useMutation({
    mutationFn: () => api.post(`/superadmin/plans/${id}/reprices/${runId}/resume`),
    onMutate: () => toast.loading('Retomando o reajuste…'),
    onSuccess: (_r, _v, toastId) => {
      setRepriceTracking({ key: String(runId), toastId });
      void reprice.refetch();
    },
    onError: (e, _v, toastId) => applyApiErrors(e, null, toast, toastId),
  });
  const form = useForm<FormValues>({ defaultValues: EMPTY });
  const { register, control, handleSubmit, reset, setError, clearErrors, formState, watch } = form;
  const addons = useFieldArray({ control, name: 'addons' });
  useEffect(() => {
    if (plan.data && !formState.isDirty) reset(fromPlan(plan.data));
  }, [plan.data, reset]);
  const ro = !perms.canBilling;
  const codeLocked = !!plan.data?.everSubscribed;
  const e = formState.errors as Record<string, any>;
  const err = (k: string) => e[k]?.message as string | undefined;

  const save = useMutation({
    mutationFn: async ({ v, applyPriceToExisting }: { v: FormValues; applyPriceToExisting: boolean }) => {
      const payload = toPayload(v);
      const parsed = planInputSchema.safeParse(payload);
      if (!parsed.success) {
        const fe = parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
        throw new ApiError(422, 'VALIDATION_ERROR', 'Revise os campos indicados', { fieldErrors: fe });
      }
      const types = v.addons.map((a) => a.type);
      if (new Set(types).size !== types.length)
        throw new ApiError(422, 'VALIDATION_ERROR', 'Cada tipo de add-on só pode aparecer uma vez.', {
          fieldErrors: [{ path: 'addons', message: 'Tipo de add-on duplicado.' }],
        });
      if (isNew) return api.post<PlanAdmin>('/superadmin/plans', payload);
      const body: Record<string, unknown> = { ...payload, applyPriceToExisting };
      const original = form.formState.defaultValues?.features ?? {};
      body.features = Object.fromEntries(
        Object.entries(v.features).filter(([key, value]) => value !== original[key]),
      );
      if (codeLocked) delete body.code;
      return api.patch<PlanAdmin>(`/superadmin/plans/${id}`, body);
    },
    onMutate: () => toast.loading(isNew ? 'Criando plano…' : 'Salvando plano…'),
    onSuccess: (p, _v, id) => {
      draft.commit();
      reset(fromPlan(p));
      toast.success(isNew ? 'Plano criado.' : 'Plano salvo.', { id });
      void qc.invalidateQueries({ queryKey: ME_KEY });
      qc.invalidateQueries({ queryKey: ['sa', 'plans'] });
      if (p.reprice) {
        setSearchParams(
          (previous) => {
            const next = new URLSearchParams(previous);
            next.set('reprice', p.reprice!.id);
            return next;
          },
          { replace: true },
        );
        if (p.reprice.state === 'not_queued')
          toast.warning(
            'Plano salvo. O reajuste está preservado; use Retomar processamento para colocá-lo na fila.',
          );
        else
          setRepriceTracking({
            key: p.reprice.id,
            toastId: toast.loading('Aplicando reajuste nas próximas renovações…'),
          });
      }
      if (isNew) onCreated(p.id);
    },
    onError: (er, { v }, id) => {
      if (er instanceof ApiError && er.code === 'VALIDATION_ERROR') {
        const prices = toPayload(v).prices;
        for (const [path, message] of Object.entries(er.fieldErrors)) {
          const priceError = /^prices\.(\d+)\.(value|promoValue)$/.exec(path);
          const cycle = priceError && prices[Number(priceError[1])]?.cycle;
          const field =
            priceError && cycle
              ? `${cycle === 'MONTHLY' ? 'monthly' : 'yearly'}${priceError[2] === 'promoValue' ? 'Promo' : ''}`
              : path;
          setError(field as FieldPath<FormValues>, { message });
        }
        toast.error(er.message, { id });
        return;
      }
      if (er instanceof ApiError && (er.code === 'PLAN_CODE_TAKEN' || er.code === 'PLAN_CODE_IMMUTABLE'))
        setError('code', { message: er.message });
      applyApiErrors(er, null, toast, id);
    },
  });

  const [promoManual, setPromoManual] = useState<boolean | null>(null);
  const run = useSingleFlight();
  const draft = useDraftGuard(formState.isDirty, save.isPending);
  const priceKey = (
    prices: { cycle: string; value: string; promoValue?: string | null; promoEndsAt?: string | null }[],
  ) =>
    JSON.stringify(
      [...prices]
        .sort((a, b) => a.cycle.localeCompare(b.cycle))
        .map((p) => [p.cycle, Number(p.value), Number(p.promoValue ?? 0), p.promoEndsAt ?? null]),
    );
  const submit = (v: FormValues) => {
    if (save.isPending || priceReview) return;
    if (
      plan.data &&
      plan.data.subscribers > 0 &&
      priceKey(plan.data.prices) !== priceKey(toPayload(v).prices as any)
    )
      setPriceReview(structuredClone(v));
    else void run(() => save.mutateAsync({ v, applyPriceToExisting: false }).catch(() => undefined));
  };

  const close = () => {
    if (!save.isPending) void draft.close(onClose);
  };
  const shell = (body: React.ReactNode, footer?: React.ReactNode) => (
    <Modal
      open
      onClose={close}
      size="wide"
      title={isNew ? 'Novo plano' : plan.data ? `Editar plano · ${plan.data.name}` : 'Plano'}
      description={!isNew && plan.data ? `${plan.data.subscribers} assinante(s) ativo(s)` : undefined}
      footer={footer}
    >
      {body}
    </Modal>
  );
  if (!isNew && plan.isError) return shell(<ErrorCard error={plan.error} onRetry={plan.refetch} />);
  if (!isNew && !plan.data) return shell(<Skeleton count={8} />);

  const m = watch('monthly');
  const y = watch('yearly');
  const promoOpen = promoManual ?? (!!watch('monthlyPromoUntil') || !!watch('yearlyPromoUntil'));
  const ai = annualInfo(
    effectivePlanPromo({
      promoValue: watch('monthlyPromo'),
      promoEndsAt: promoEnd(watch('monthlyPromoUntil')),
    }) ?? m,
    effectivePlanPromo({
      promoValue: watch('yearlyPromo'),
      promoEndsAt: promoEnd(watch('yearlyPromoUntil')),
    }) ?? y,
  );
  const num = (
    name: keyof FormValues,
    label: string,
    opts: { min?: number; step?: string; required?: boolean } = {},
  ) => (
    <Field
      label={label}
      required={opts.required ?? true}
      hint={name === 'monitoredLawsuits' ? 'Zero desabilita; pesquisas não consomem vagas.' : undefined}
      error={err(name)}
      htmlFor={`pl-${name}`}
    >
      <TextInput
        id={`pl-${name}`}
        type="number"
        min={opts.min ?? 0}
        step={opts.step ?? '1'}
        disabled={ro}
        invalid={!!err(name)}
        {...register(name)}
      />
    </Field>
  );

  const actions = ro ? (
    <Button variant="outline" onClick={close}>
      Fechar
    </Button>
  ) : (
    <ModalActions
      onCancel={close}
      cancelDisabled={save.isPending}
      form={formId}
      loading={save.isPending}
      confirmLabel={isNew ? 'Criar plano' : 'Salvar'}
    />
  );

  return shell(
    <form
      id={formId}
      className="stack"
      onSubmit={(event) => {
        // Erros de paths do payload (ex.: prices) não têm controle registrado no RHF.
        // A mutation revalida todos os dados; erros antigos não podem bloquear a nova tentativa.
        clearErrors();
        void handleSubmit(submit)(event);
      }}
    >
      <FormErrorSummary errors={formState.errors} />
      {showReprice && (
        <Card
          title={
            reprice.data?.status === 'COMPLETED'
              ? 'Resultado do reajuste'
              : reprice.data?.status === 'WAITING_QUEUE'
                ? 'Reajuste aguardando a fila — retome o processamento'
                : reprice.data?.status === 'INTERRUPTED'
                  ? 'Reajuste interrompido — retome o processamento'
                  : 'Aplicando nas próximas renovações'
          }
        >
          {reprice.isError ? (
            <ErrorCard error={reprice.error} onRetry={reprice.refetch} />
          ) : (
            reprice.data && (
              <>
                <p>
                  {reprice.data.processed} de {reprice.data.total} assinaturas verificadas.{' '}
                  {reprice.data.scheduled} agendadas; {reprice.data.skipped} exceções preservadas;{' '}
                  {reprice.data.failed} falhas.
                </p>
                {reprice.data.failures.map((f) => (
                  <p key={f.tenantId}>
                    {perms.canClients ? (
                      <Link to={officePath(f.tenantId, 'billing')}>Abrir escritório</Link>
                    ) : (
                      'Assinatura com pendência'
                    )}
                    : {f.error}
                  </p>
                ))}
              </>
            )
          )}
          {perms.canBilling && reprice.data?.status !== 'COMPLETED' && (
            <Button
              type="button"
              variant="outline"
              loading={resumeReprice.isPending}
              onClick={() => resumeReprice.mutate()}
            >
              Retomar processamento
            </Button>
          )}
        </Card>
      )}
      <Card title="Identificação">
        <div className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,12rem)]">
            <Field label="Nome" required error={err('name')} htmlFor="pl-name">
              <TextInput
                id="pl-name"
                maxLength={60}
                disabled={ro}
                invalid={!!err('name')}
                {...register('name')}
              />
            </Field>
            <Field label="Situação">
              <Select
                aria-label="Situação do plano"
                disabled={ro}
                value={!watch('isActive') ? 'ARCHIVED' : watch('isPublic') ? 'SELLING' : 'INTERNAL'}
                onChange={(e) => {
                  form.setValue('isActive', e.target.value !== 'ARCHIVED', { shouldDirty: true });
                  form.setValue('isPublic', e.target.value === 'SELLING', { shouldDirty: true });
                }}
                options={[
                  { value: 'SELLING', label: 'Vendendo' },
                  { value: 'INTERNAL', label: 'Interno' },
                  { value: 'ARCHIVED', label: 'Arquivado' },
                ]}
              />
            </Field>
          </div>
          <p className="-mt-2 mb-0 text-xs text-muted-foreground">
            Vendendo: aparece no site, no cadastro e na troca de plano.
          </p>
          <Field
            label="Descrição (um destaque por linha)"
            counter={{ value: (watch('description') ?? '').length, max: 500 }}
            htmlFor="pl-desc"
            error={err('description')}
          >
            <Textarea id="pl-desc" maxLength={500} rows={4} disabled={ro} {...register('description')} />
          </Field>
          <Disclosure keepMounted title="Detalhes comerciais e identificador">
            <div className="grid gap-4 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]">
              <Field
                label="Identificador interno"
                error={err('code')}
                hint={codeLocked ? 'Imutável: o plano já teve assinantes.' : 'A–Z, 0–9 e _ (2 a 32).'}
                htmlFor="pl-code"
              >
                <TextInput
                  id="pl-code"
                  disabled={ro || codeLocked}
                  invalid={!!err('code')}
                  {...register('code', { setValueAs: (v: string) => String(v ?? '').toUpperCase() })}
                />
              </Field>
              <Field label="Público-alvo" htmlFor="pl-aud">
                <TextInput
                  id="pl-aud"
                  maxLength={120}
                  disabled={ro}
                  {...register('audience')}
                  placeholder="Ex.: Para escritórios em crescimento"
                />
              </Field>
            </div>
          </Disclosure>
        </div>
      </Card>
      <Card title="Limites">
        <div className="grid gap-4 sm:grid-cols-[repeat(3,minmax(0,11rem))]">
          {num('maxUsers', 'Usuários', { min: 1 })}
          {num('monitoredLawsuits', 'Processos monitorados')}
          {num('publicationNames', 'Nomes de publicação')}
        </div>
      </Card>
      <Card title="Preços">
        <div className="flex flex-col gap-4">
          {err('prices') && <span className="text-sm text-destructive">{err('prices')}</span>}
          <div className="grid gap-4 sm:grid-cols-[repeat(2,minmax(0,16rem))]">
            <Field label="Preço mensal" error={err('monthly')} hint="Vazio: ciclo não oferecido.">
              <Controller
                control={control}
                name="monthly"
                render={({ field }) => (
                  <MoneyInput
                    aria-label="Preço mensal"
                    invalid={!!err('monthly')}
                    disabled={ro}
                    value={field.value}
                    onChange={field.onChange}
                  />
                )}
              />
            </Field>
            <Field
              label="Preço anual"
              error={err('yearly')}
              hint={
                y && Number(y) > 0
                  ? `Equivale a ${money(ai.perMonth)}/mês${ai.savings > 0 ? ` · economia de ${money(ai.savings)}` : ''}`
                  : 'Vazio: ciclo não oferecido.'
              }
            >
              <Controller
                control={control}
                name="yearly"
                render={({ field }) => (
                  <MoneyInput
                    aria-label="Preço anual"
                    invalid={!!err('yearly')}
                    disabled={ro}
                    value={field.value}
                    onChange={field.onChange}
                  />
                )}
              />
            </Field>
          </div>
          <Disclosure
            keepMounted
            open={promoOpen}
            onOpenChange={setPromoManual}
            title="Habilitar ou editar promoção"
          >
            <div className="flex flex-col gap-4">
              <div className="grid gap-4 sm:grid-cols-[repeat(2,minmax(0,16rem))]">
                <Field
                  label="Preço promocional mensal"
                  error={
                    err('monthlyPromo') ||
                    (m && watch('monthlyPromo') && Number(watch('monthlyPromo')) >= Number(m)
                      ? 'Deve ser menor que o preço.'
                      : undefined)
                  }
                >
                  <Controller
                    control={control}
                    name="monthlyPromo"
                    render={({ field }) => (
                      <MoneyInput
                        aria-label="Preço promocional mensal"
                        invalid={!!err('monthlyPromo')}
                        disabled={ro}
                        value={field.value}
                        onChange={field.onChange}
                      />
                    )}
                  />
                </Field>
                <Field
                  label="Preço promocional anual"
                  error={
                    err('yearlyPromo') ||
                    (y && watch('yearlyPromo') && Number(watch('yearlyPromo')) >= Number(y)
                      ? 'Deve ser menor que o preço.'
                      : undefined)
                  }
                >
                  <Controller
                    control={control}
                    name="yearlyPromo"
                    render={({ field }) => (
                      <MoneyInput
                        aria-label="Preço promocional anual"
                        invalid={!!err('yearlyPromo')}
                        disabled={ro}
                        value={field.value}
                        onChange={field.onChange}
                      />
                    )}
                  />
                </Field>
              </div>
              <div className="grid gap-4 sm:grid-cols-[repeat(2,minmax(0,16rem))]">
                <Field label="Promoção mensal válida até" htmlFor="pl-monthly-until">
                  <Controller
                    control={control}
                    name="monthlyPromoUntil"
                    render={({ field }) => (
                      <CalendarInput
                        id="pl-monthly-until"
                        type="date"
                        {...field}
                        disabled={ro || field.disabled}
                      />
                    )}
                  />
                </Field>
                <Field label="Promoção anual válida até" htmlFor="pl-yearly-until">
                  <Controller
                    control={control}
                    name="yearlyPromoUntil"
                    render={({ field }) => (
                      <CalendarInput
                        id="pl-yearly-until"
                        type="date"
                        {...field}
                        disabled={ro || field.disabled}
                      />
                    )}
                  />
                </Field>
              </div>
              <p className="m-0 text-xs text-muted-foreground">
                Último dia, no horário de Brasília. Sem data: promoção contínua.
              </p>
            </div>
          </Disclosure>
          {!isNew && (plan.data?.subscribers ?? 0) > 0 && (
            <p className="m-0 text-sm text-muted-foreground">
              Alterar o preço não altera as assinaturas existentes automaticamente — você poderá escolher ao
              salvar.
            </p>
          )}
        </div>
      </Card>
      <Card title="Adicionais" meta="Opcional. Usuários extras contratados à parte.">
        <div className="flex flex-col gap-4">
          {err('addons') && <span className="text-sm text-destructive">{err('addons')}</span>}
          {addons.fields.length === 0 && (
            <p className="muted m-0">Nenhum adicional configurado para este plano.</p>
          )}
          {addons.fields.map((fld, i) => (
            <div
              key={fld.id}
              className="grid items-end gap-3 sm:grid-cols-[minmax(0,12rem)_minmax(0,7rem)_minmax(0,7rem)_minmax(0,11rem)_auto] max-sm:grid-cols-2"
            >
              <Field label="Tipo" required>
                <Select
                  aria-label="Tipo"
                  disabled={ro}
                  options={ADDON_TYPES.map((t) => ({ value: t, label: ADDON_LABEL[t] }))}
                  {...register(`addons.${i}.type` as const)}
                />
              </Field>
              <Field label="Incluído" required error={(e.addons as any)?.[i]?.included?.message}>
                <TextInput
                  aria-label="Incluído"
                  type="number"
                  min={0}
                  disabled={ro}
                  {...register(`addons.${i}.included` as const)}
                />
              </Field>
              <Field label="Máximo" required error={(e.addons as any)?.[i]?.maxQuantity?.message}>
                <TextInput
                  aria-label="Máximo"
                  type="number"
                  min={0}
                  disabled={ro}
                  {...register(`addons.${i}.maxQuantity` as const)}
                />
              </Field>
              <Field label="Preço unitário/mês" required error={(e.addons as any)?.[i]?.unitPrice?.message}>
                <Controller
                  control={control}
                  name={`addons.${i}.unitPrice` as const}
                  render={({ field }) => (
                    <MoneyInput
                      aria-label="Preço unitário"
                      disabled={ro}
                      value={field.value}
                      onChange={field.onChange}
                    />
                  )}
                />
              </Field>
              {!ro && (
                <IconButton label="Remover adicional" onClick={() => addons.remove(i)}>
                  <Icon name="trash-alt" />
                </IconButton>
              )}
            </div>
          ))}
          {!ro && addons.fields.length < ADDON_TYPES.length && (
            // Wrapper mantém o link alinhado à esquerda na coluna flexível; o AddLink já desenha o ícone de adição.
            <div>
              <AddLink
                onClick={() => {
                  const used = new Set(watch('addons').map((a) => a.type));
                  const next = ADDON_TYPES.find((t) => !used.has(t)) ?? ADDON_TYPES[0];
                  addons.append({ type: next, included: '0', maxQuantity: '1', unitPrice: null });
                }}
              >
                Adicionar adicional
              </AddLink>
            </div>
          )}
        </div>
      </Card>
      <Controller
        control={control}
        name="features"
        render={({ field }) => (
          <PlanFunctionsField value={field.value ?? {}} onChange={field.onChange} disabled={ro} />
        )}
      />

      <Modal
        open={!!priceReview}
        title="Revisar alteração de preço"
        onClose={() => setPriceReview(null)}
        footer={
          <>
            <Button variant="cancel" onClick={() => setPriceReview(null)}>
              Cancelar
            </Button>
            <Button
              variant="outline"
              disabled={save.isPending}
              onClick={() => {
                const v = priceReview;
                setPriceReview(null);
                if (v)
                  void run(() => save.mutateAsync({ v, applyPriceToExisting: false }).catch(() => undefined));
              }}
            >
              Somente novas contratações
            </Button>
            <Button
              disabled={save.isPending || !pricePreview.data || pricePreview.isFetching}
              onClick={() => {
                const v = priceReview;
                setPriceReview(null);
                if (v)
                  void run(() => save.mutateAsync({ v, applyPriceToExisting: true }).catch(() => undefined));
              }}
            >
              Aplicar na renovação
            </Button>
          </>
        }
      >
        <p>
          Plano {plan.data?.name}: revise os valores antes de salvar. A aplicação na renovação segue a
          elegibilidade de cada assinatura; {plan.data?.subscribers ?? 0} assinaturas atuais serão avaliadas
          pelo servidor.
        </p>
        {pricePreview.isError && <ErrorCard error={pricePreview.error} onRetry={pricePreview.refetch} />}
        {pricePreview.data && (
          <p>
            {pricePreview.data.eligible} assinaturas elegíveis na próxima renovação;{' '}
            {pricePreview.data.exceptions} exceções preservadas (cortesias, acordos, mudanças ou cancelamentos
            já agendados).
          </p>
        )}
        {priceReview && (
          <p>
            Mensal: {money(priceReview.monthly ?? '0')} · Anual: {money(priceReview.yearly ?? '0')}
          </p>
        )}
      </Modal>
    </form>,
    actions,
  );
}
