import { usePlanPriceVersion } from './usePlanPriceVersion';
import { clearPlanIntent } from '@/lib/planIntent';
import { useEffect, useId, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import {
  Banner,
  Button,
  Card,
  DescriptionList,
  Field,
  FormErrorSummary,
  FormRow,
  Icon,
  MaskedInput,
  PageHeader,
  Segmented,
  Skeleton,
  TextInput,
  useToast,
} from '@orvya/ui';
import { checkoutSchema, couponCode, formatBRL, onlyDigits, planBillingType, type BillingType, type CheckoutPreview } from '@orvya/shared';
import { ErrorCard } from '@/components/ErrorCard';
import { StatusBadge } from '@/components/StatusBadge';
import { api, ApiError, errorMessage } from '@/lib/api';
import { usePerms, useRefreshMe } from '@/lib/auth';
import { date, money } from '@/lib/format';
import { applyApiErrors, onInvalid } from '@/lib/forms';
import { useEditorGuard } from '@/lib/useEditorGuard';
import { useSingleFlight } from '@/lib/useSingleFlight';
import { limitLines, priceView, type Cycle, type PlanCardData } from './PlanCards';
import { usePlans, useSubscription, type PlanInvoice, type SubscriptionView } from './shared';
import { PaymentMethods } from './components/PaymentMethods';
import { InvoicePaymentPanel } from './components/InvoicePayment';
import { AbandonCheckoutModal } from './components/AbandonCheckout';
import { CheckoutCoupon } from './components/CheckoutCoupon';

type CheckoutForm = z.input<typeof checkoutSchema>;
interface CheckoutResult {
  subscription: NonNullable<SubscriptionView['subscription']>;
  invoice: Pick<PlanInvoice, 'id' | 'invoiceUrl' | 'bankSlipUrl' | 'dueDate' | 'value'> | null;
  simulated: boolean;
}

const STEPS = ['Plano', 'Dados e pagamento', 'Confirmação'];

/** Mensagem da recusa do cupom; outras falhas seguem o tratamento geral da contratação. */
const couponFailure = (error: unknown) => (error instanceof ApiError ? error.fieldErrors.couponCode ?? null : null);

/** Indicador de etapas do checkout (plano escolhido → dados → pagamento/ativação). */
function Steps({ current }: { current: number }) {
  return (
    <ol aria-label="Etapas da contratação" className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
      {STEPS.map((step, i) => (
        <li
          key={step}
          aria-current={i === current ? 'step' : undefined}
          className={`flex items-center gap-2 ${i === current ? 'font-semibold text-foreground' : 'text-muted-foreground'}`}
        >
          <span
            className={`flex size-6 items-center justify-center rounded-full text-xs ${i < current ? 'bg-primary/15 text-primary-text' : i === current ? 'bg-primary-action text-primary-foreground' : 'bg-muted'}`}
          >
            {i < current ? <Icon name="check" size={14} /> : i + 1}
          </span>
          {step}
          {i < STEPS.length - 1 && <span aria-hidden className="mx-1 h-px w-6 bg-border" />}
        </li>
      ))}
    </ol>
  );
}

export default function CheckoutPage() {
  const [params] = useSearchParams();
  const canManage = usePerms().can('plan.manage');
  const plans = usePlans();
  const sub = useSubscription(canManage);
  const cycle: Cycle = params.get('cycle') === 'YEARLY' ? 'YEARLY' : 'MONTHLY';
  const plan = plans.data?.find((p) => p.code === params.get('plan'));
  useEffect(() => { if (plan) clearPlanIntent(); }, [plan]);
  return (
    <div className="mx-auto w-full max-w-6xl space-y-6">
      <PageHeader
        title="Finalize sua contratação"
        subtitle="Revise o pedido, informe os dados de cobrança e pague sem sair do Orvya."
      />
      {!canManage ? (
        <Banner tone="gray">Somente administradores podem contratar um plano para o escritório.</Banner>
      ) : sub.isError || plans.isError ? (
        <ErrorCard
          error={sub.error ?? plans.error}
          onRetry={() => {
            void sub.refetch();
            void plans.refetch();
          }}
        />
      ) : !sub.data || plans.isLoading ? (
        <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
          <Skeleton height={480} />
          <Skeleton height={380} />
        </div>
      ) : sub.data.subscription?.status === 'PENDING_PAYMENT' && !plan ? (
        <CheckoutOutcome view={sub.data} result={null} />
      ) : !plan || (!priceView(plan, cycle).available && !priceView(plan, cycle === 'YEARLY' ? 'MONTHLY' : 'YEARLY').available) ? (
        <Banner
          tone="warning"
          title="Plano indisponível"
          action={
            <Button asChild>
              <Link to="/app/plan">Escolher outro plano</Link>
            </Button>
          }
        >
          Consulte as opções disponíveis para o seu escritório.
        </Banner>
      ) : (
        <Checkout
          key={plan.code}
          plan={plan}
          initialCycle={priceView(plan, cycle).available ? cycle : cycle === 'YEARLY' ? 'MONTHLY' : 'YEARLY'}
          view={sub.data}
        />
      )}
    </div>
  );
}

function Checkout({ plan, initialCycle, view }: { plan: PlanCardData; initialCycle: Cycle; view: SubscriptionView }) {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const qc = useQueryClient();
  const toast = useToast();
  const refreshMe = useRefreshMe();
  const singleFlight = useSingleFlight();
  const formId = useId();
  const bc = view.subscription?.billingCustomer ?? {};
  const [cycle, setCycle] = useState<Cycle>(initialCycle);
  const [result, setResult] = useState<CheckoutResult | null>(null);
  const [priceChanged, setPriceChanged] = useState(false);
  const [addressOpen, setAddressOpen] = useState(false);
  const [cepState, setCepState] = useState('');
  const cepRequest = useRef<AbortController | null>(null);
  useEffect(() => () => cepRequest.current?.abort(), []);
  const pending = view.subscription?.status === 'PENDING_PAYMENT';
  const existing =
    !!view.subscription &&
    ['ACTIVE', 'PAST_DUE', 'SUSPENDED'].includes(view.subscription.status) &&
    (view.subscription.isComplimentary || !!view.subscription.asaasSubscriptionId);
  const [coupon, setCoupon] = useState<string | null>(() => couponCode.safeParse(params.get('cupom')).data ?? null);
  const [couponError, setCouponError] = useState<string | null>(null);
  // Último cupom pedido pelo usuário: recusado em um ciclo, volta a ser cotado ao trocar de ciclo.
  const requestedCoupon = useRef(coupon);
  const priceVersion = usePlanPriceVersion([plan]);
  const quote = useQuery({
    queryKey: ['subscription', 'checkout-preview', plan.code, cycle, coupon, priceVersion],
    queryFn: () =>
      api.post<CheckoutPreview>('/subscription/checkout/preview', { planCode: plan.code, cycle, couponCode: coupon }),
    enabled: !pending && !existing && !result,
    retry: false,
    staleTime: 0,
  });
  // Cupom recusado volta ao preço sem desconto: o restante da contratação continua disponível.
  const refusedCoupon = coupon && quote.isError ? couponFailure(quote.error) : null;
  useEffect(() => {
    if (!refusedCoupon) return;
    setCoupon(null);
    setCouponError(refusedCoupon);
  }, [refusedCoupon]);
  const applyCoupon = (code: string | null) => {
    requestedCoupon.current = code;
    setCouponError(null);
    setPriceChanged(false);
    setCoupon(code);
  };
  // Uma cotação nova no mesmo ciclo e cupom indica mudança de condições; trocar o ciclo ou o cupom não conta.
  const lastQuote = useRef<Record<string, string>>({});
  useEffect(() => {
    if (!quote.data) return;
    const key = `${quote.data.cycle}:${quote.data.coupon?.code ?? ''}`;
    const previous = lastQuote.current[key];
    if (previous && previous !== quote.data.quoteToken) setPriceChanged(true);
    lastQuote.current[key] = quote.data.quoteToken;
  }, [quote.data]);
  const { register, control, handleSubmit, setError, setValue, getValues, watch, formState } =
    useForm<CheckoutForm>({
      resolver: zodResolver(checkoutSchema),
      defaultValues: {
        planCode: plan.code,
        cycle: initialCycle,
        billingType: 'PIX',
        customer: {
          name: bc.name ?? view.tenant.name,
          cpfCnpj: bc.cpfCnpj ?? view.tenant.document ?? '',
          email: bc.email ?? view.tenant.email ?? '',
          phone: bc.phone ?? '',
          postalCode: bc.postalCode ?? '',
          address: bc.address ?? '',
          addressNumber: bc.addressNumber ?? '',
          complement: bc.complement ?? '',
          province: bc.province ?? '',
          city: bc.city ?? '',
          state: bc.state ?? '',
        },
      },
    });
  const errs = formState.errors.customer;
  const submit = useMutation({
    mutationFn: (body: CheckoutForm) => api.post<CheckoutResult>('/subscription/checkout', body),
    onMutate: () => toast.loading('Registrando contratação…'),
    onSuccess: (r, _v, id) => {
      editor.commit();
      setResult(r);
      // Sem a confirmação do provedor, a contratação fica registrada, mas o plano ainda não está ativo.
      if (r.subscription.status === 'ACTIVE') toast.success('Plano ativado.', { id });
      else toast.info('Contratação registrada. Conclua o pagamento para ativar o plano.', { id });
      void qc.invalidateQueries({ queryKey: ['subscription'], exact: true });
      void qc.invalidateQueries({ queryKey: ['subscription', 'invoices'] });
      void refreshMe();
    },
    onError: (error, _v, id) => {
      if (error instanceof ApiError && error.code === 'PREVIEW_CHANGED') {
        setPriceChanged(true);
        void quote.refetch();
      }
      const refused = couponFailure(error);
      if (refused) {
        setCoupon(null);
        setCouponError(refused);
        toast.error(refused, { id });
        return;
      }
      applyApiErrors(error, setError, toast, id);
    },
  });
  const editor = useEditorGuard(watch(), submit.isPending, !result && !pending && !existing);
  const changeCycle = (next: Cycle) => {
    if (next === cycle) return;
    setCycle(next);
    setPriceChanged(false);
    if (requestedCoupon.current && requestedCoupon.current !== coupon) {
      setCouponError(null);
      setCoupon(requestedCoupon.current);
    }
    setValue('cycle', next);
    setParams(
      (prev) => {
        prev.set('cycle', next);
        return prev;
      },
      { replace: true },
    );
  };
  const lookupCep = async (value: string) => {
    cepRequest.current?.abort();
    const cep = onlyDigits(value);
    setCepState('');
    if (cep.length !== 8) return;
    const controller = new AbortController();
    cepRequest.current = controller;
    setCepState('Buscando endereço…');
    try {
      const response = await fetch(`https://viacep.com.br/ws/${cep}/json/`, { signal: controller.signal });
      if (!response.ok) throw new Error('CEP');
      const data = await response.json();
      if (controller.signal.aborted || onlyDigits(getValues('customer.postalCode') ?? '') !== cep) return;
      if (data.erro) {
        setCepState('CEP não encontrado. Preencha o endereço manualmente.');
        return;
      }
      for (const [field, key] of [
        ['address', 'logradouro'],
        ['province', 'bairro'],
        ['city', 'localidade'],
        ['state', 'uf'],
      ] as const) {
        if (data[key]) setValue(`customer.${field}`, data[key], { shouldDirty: true, shouldValidate: true });
      }
      setCepState('Endereço preenchido. Confira os dados e informe o número.');
    } catch {
      if (!controller.signal.aborted)
        setCepState('Não foi possível consultar o CEP. Preencha o endereço manualmente.');
    }
  };

  if (result || pending)
    return <CheckoutOutcome view={view} result={result} preferred={result ? getValues('billingType') : undefined} />;
  if (existing)
    return (
      <Card title="Você já tem uma assinatura">
        <p className="mb-4 text-muted-foreground">
          Consulte sua assinatura para mudar de plano e revisar o impacto financeiro.
        </p>
        <Button asChild>
          <Link to="/app/plan">Gerenciar assinatura</Link>
        </Button>
      </Card>
    );
  const billingType = watch('billingType') as BillingType;
  const free = quote.data?.value === '0.00';
  const planDiscount = Math.max(0, Number(quote.data?.discount ?? 0) - Number(quote.data?.coupon?.discount ?? 0));
  const pv = priceView(plan, cycle);
  const monthly = priceView(plan, 'MONTHLY');
  const yearly = priceView(plan, 'YEARLY');
  const yearlyOff = yearly.percent;
  // Sair de um plano gratuito ativo deixa o escritório em modo somente leitura até a confirmação do pagamento.
  const leavingActivePlan = view.subscription?.status === 'ACTIVE' && view.tenant.status === 'ACTIVE' && !free;
  const unit = cycle === 'YEARLY' ? 'ano' : 'mês';
  return (
    <>
      <Steps current={1} />
      <form
        id={formId}
        noValidate
        onSubmit={(event) => {
          // Bloqueia também o submit nativo de cliques repetidos antes de adquirir a trava.
          event.preventDefault();
          void singleFlight(async () => {
            await handleSubmit(
              async (body) => {
                if (!quote.data || quote.isFetching || quote.isError || submit.isPending) return;
                cepRequest.current?.abort();
                await submit
                  .mutateAsync({ ...body, cycle, couponCode: coupon, quoteToken: quote.data.quoteToken })
                  .catch(() => undefined);
              },
              (errors) => {
                if (
                  errors.customer &&
                  ['postalCode', 'address', 'addressNumber', 'complement', 'province', 'city', 'state'].some(
                    (key) => key in errors.customer!,
                  )
                )
                  setAddressOpen(true);
                onInvalid(toast)();
              },
            )(event);
          });
        }}
      >
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
          <div className="min-w-0 space-y-5">
            <FormErrorSummary errors={formState.errors} />
            {leavingActivePlan && (
              <Banner tone="warning" title="Ativação após a confirmação do pagamento">
                Até o pagamento ser confirmado, o escritório fica em modo somente leitura. Com PIX a confirmação
                costuma levar poucos segundos. Se desistir, você volta ao plano atual sem perder dados.
              </Banner>
            )}
            <fieldset disabled={submit.isPending} className="min-w-0 space-y-5">
              <legend className="sr-only">Dados de cobrança</legend>
              <Card
                title="Dados de cobrança"
                meta="Usados na nota e para enviar as faturas ao responsável financeiro."
              >
                <div className="space-y-4">
                  <Field label="Nome/Razão social" required htmlFor="co-name" error={errs?.name?.message}>
                    <TextInput
                      id="co-name"
                      autoComplete="organization"
                      maxLength={120}
                      {...register('customer.name')}
                      invalid={!!errs?.name}
                    />
                  </Field>
                  <FormRow>
                    <Field label="CPF/CNPJ" required htmlFor="co-doc" error={errs?.cpfCnpj?.message}>
                      <Controller
                        control={control}
                        name="customer.cpfCnpj"
                        render={({ field }) => (
                          <MaskedInput
                            id="co-doc"
                            mask="cpfCnpj"
                            inputMode="numeric"
                            value={field.value ?? ''}
                            onChange={field.onChange}
                            invalid={!!errs?.cpfCnpj}
                          />
                        )}
                      />
                    </Field>
                    <Field label="Celular" htmlFor="co-phone" error={errs?.phone?.message}>
                      <Controller
                        control={control}
                        name="customer.phone"
                        render={({ field }) => (
                          <MaskedInput
                            id="co-phone"
                            mask="phone"
                            autoComplete="tel-national"
                            value={field.value ?? ''}
                            onChange={field.onChange}
                            invalid={!!errs?.phone}
                          />
                        )}
                      />
                    </Field>
                  </FormRow>
                  <Field label="E-mail de cobrança" required htmlFor="co-email" error={errs?.email?.message}>
                    <TextInput
                      id="co-email"
                      type="email"
                      autoComplete="email"
                      {...register('customer.email')}
                      invalid={!!errs?.email}
                    />
                  </Field>
                  <details
                    open={addressOpen}
                    onToggle={(e) => setAddressOpen(e.currentTarget.open)}
                    className="border-t pt-4"
                  >
                    <summary className="cursor-pointer rounded-sm text-sm font-semibold focus-visible:outline-2 focus-visible:outline-ring">
                      Endereço de faturamento{' '}
                      <span className="font-normal text-muted-foreground">(opcional)</span>
                    </summary>
                    <div className="mt-4 space-y-4">
                      <FormRow>
                        <Field
                          label="CEP"
                          htmlFor="co-cep"
                          hint={cepState || 'Preencha para buscar o endereço.'}
                          error={errs?.postalCode?.message}
                        >
                          <Controller
                            control={control}
                            name="customer.postalCode"
                            render={({ field }) => (
                              <MaskedInput
                                id="co-cep"
                                mask="cep"
                                autoComplete="postal-code"
                                value={field.value ?? ''}
                                invalid={!!errs?.postalCode}
                                onChange={(v) => {
                                  field.onChange(v);
                                  void lookupCep(v);
                                }}
                              />
                            )}
                          />
                        </Field>
                        <Field label="Número" htmlFor="co-num" error={errs?.addressNumber?.message}>
                          <TextInput
                            id="co-num"
                            maxLength={20}
                            {...register('customer.addressNumber')}
                            invalid={!!errs?.addressNumber}
                          />
                        </Field>
                      </FormRow>
                      <Field label="Endereço" htmlFor="co-addr" error={errs?.address?.message}>
                        <TextInput
                          id="co-addr"
                          autoComplete="address-line1"
                          maxLength={200}
                          {...register('customer.address')}
                          invalid={!!errs?.address}
                        />
                      </Field>
                      <FormRow>
                        <Field label="Bairro" htmlFor="co-prov" error={errs?.province?.message}>
                          <TextInput
                            id="co-prov"
                            maxLength={100}
                            {...register('customer.province')}
                            invalid={!!errs?.province}
                          />
                        </Field>
                        <Field label="Complemento" htmlFor="co-comp" error={errs?.complement?.message}>
                          <TextInput
                            id="co-comp"
                            autoComplete="address-line2"
                            maxLength={100}
                            {...register('customer.complement')}
                            invalid={!!errs?.complement}
                          />
                        </Field>
                      </FormRow>
                      <FormRow>
                        <Field label="Cidade" htmlFor="co-city" error={errs?.city?.message}>
                          <TextInput
                            id="co-city"
                            autoComplete="address-level2"
                            maxLength={100}
                            {...register('customer.city')}
                            invalid={!!errs?.city}
                          />
                        </Field>
                        <Field label="UF" htmlFor="co-state" error={errs?.state?.message}>
                          <TextInput
                            id="co-state"
                            autoComplete="address-level1"
                            maxLength={2}
                            {...register('customer.state', { setValueAs: (v: string) => v.toUpperCase() })}
                            invalid={!!errs?.state}
                          />
                        </Field>
                      </FormRow>
                    </div>
                  </details>
                </div>
              </Card>
              {!free && (
                <Card
                  title="Como você prefere pagar?"
                  meta="Depois de confirmar, você paga a primeira fatura nesta mesma tela."
                >
                  <Controller
                    control={control}
                    name="billingType"
                    render={({ field }) => (
                      <PaymentMethods
                        value={field.value ?? 'PIX'}
                        onChange={field.onChange}
                        disabled={submit.isPending}
                      />
                    )}
                  />
                  <p className="mt-4 flex items-start gap-2 text-xs leading-5 text-muted-foreground">
                    <Icon name="lock" size={16} className="mt-0.5" />
                    {billingType === 'CREDIT_CARD'
                      ? 'Você informará os dados do cartão diretamente no ambiente seguro do Asaas.'
                      : 'O código para pagamento aparece aqui logo após a confirmação.'}
                  </p>
                </Card>
              )}
            </fieldset>
          </div>
          <aside
            aria-label="Resumo do pedido"
            className="min-w-0 space-y-4 lg:sticky lg:top-[calc(var(--size-header-h)+var(--space-6))]"
          >
            <Card title="Resumo do pedido" icon={<Icon name="receipt_long" size={20} />}>
              <div className="space-y-5">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-lg font-semibold">{plan.name}</p>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {cycle === 'YEARLY' ? 'Assinatura anual' : 'Assinatura mensal'}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={submit.isPending}
                    onClick={() => editor.close(() => navigate(`/app/plan?cycle=${cycle}`))}
                  >
                    Trocar plano
                  </Button>
                </div>
                {monthly.available && yearly.available && (
                  <Segmented<Cycle>
                    ariaLabel="Período de cobrança"
                    value={cycle}
                    onChange={changeCycle}
                    options={[
                      { value: 'MONTHLY', label: 'Mensal', disabled: submit.isPending },
                      {
                        value: 'YEARLY',
                        label: yearlyOff > 0 ? `Anual · ${yearlyOff.toLocaleString('pt-BR')}% off` : 'Anual',
                        disabled: submit.isPending,
                      },
                    ]}
                  />
                )}
                <details className="rounded-lg border px-4 py-3 text-sm">
                  <summary className="cursor-pointer font-semibold">O que está incluído</summary>
                  <ul className="mt-3 space-y-2">
                    {limitLines(plan).map((line) => (
                      <li key={line} className="flex items-start gap-2">
                        <Icon name="check" size={16} className="mt-0.5 text-primary-text" />
                        {line}
                      </li>
                    ))}
                  </ul>
                </details>
                {(!free || coupon) && (
                  <CheckoutCoupon
                    applied={quote.data?.coupon?.code ?? null}
                    checking={!!coupon && quote.isFetching}
                    initial={params.get('cupom')?.toUpperCase() ?? ''}
                    error={couponError}
                    disabled={submit.isPending}
                    onApply={applyCoupon}
                    onInvalid={setCouponError}
                  />
                )}
                {refusedCoupon ? (
                  <Skeleton count={4} />
                ) : quote.isError ? (
                  <ErrorCard
                    error={quote.error}
                    onRetry={quote.refetch}
                    title="Não foi possível confirmar os valores."
                  />
                ) : !quote.data || quote.data.cycle !== cycle ? (
                  <Skeleton count={4} />
                ) : (
                  <>
                    {priceChanged && (
                      <Banner tone="warning" title="Condições atualizadas">
                        Confira o resumo antes de confirmar novamente.
                      </Banner>
                    )}
                    {quote.data.mode !== 'PRODUCTION' && (
                      <Banner
                        tone="info"
                        title={
                          quote.data.mode === 'SIMULATED' ? 'Ambiente de demonstração' : 'Ambiente sandbox'
                        }
                      >
                        Esta contratação não realiza cobranças reais.
                      </Banner>
                    )}
                    <DescriptionList
                      items={[
                        ['Escritório', view.tenant.name],
                        ['Subtotal', money(quote.data.subtotal)],
                        ...(planDiscount > 0
                          ? [['Desconto do plano', `− ${money(planDiscount.toFixed(2))}`] as [string, string]]
                          : []),
                        ...(quote.data.coupon
                          ? [[`Cupom ${quote.data.coupon.code}`, `− ${money(quote.data.coupon.discount)}`] as [string, string]]
                          : []),
                        ['Vencimento da 1ª fatura', quote.data.dueDate ? date(quote.data.dueDate) : 'Sem cobrança'],
                      ]}
                    />
                    <div className="border-t pt-4">
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="text-sm font-semibold">Total por {unit}</span>
                        <strong className="text-2xl tabular-nums">
                          {money(quote.data.value)}
                        </strong>
                      </div>
                      {cycle === 'YEARLY' && !free && (
                        <p className="mt-1 text-right text-xs text-muted-foreground">
                          Equivalente a {formatBRL(Number(quote.data.value) / 12)}/mês
                        </p>
                      )}
                      {pv.savings > 0 && Number(quote.data.value) === pv.total && (
                        <p className="mt-2 text-xs font-normal text-primary-text">
                          Desconto de {formatBRL(pv.savings)} sobre o preço original deste ciclo.
                        </p>
                      )}
                    </div>
                    <p className="text-xs leading-5 text-muted-foreground">
                      {free
                        ? 'O plano será ativado sem cobrança.'
                        : `Renovação automática: ${money(quote.data.value)} a cada ${unit}. O plano é ativado assim que o pagamento for confirmado. Você pode cancelar a renovação a qualquer momento na sua assinatura.`}
                    </p>
                  </>
                )}
              </div>
              <Button
                className="mt-5"
                block
                type="submit"
                form={formId}
                icon={<Icon name="lock" size={16} />}
                loading={submit.isPending}
                disabled={!quote.data || quote.isFetching || quote.isError || quote.data.cycle !== cycle}
              >
                {free ? 'Ativar plano gratuito' : 'Confirmar contratação'}
              </Button>
              <Button
                block
                variant="ghost"
                className="mt-2"
                disabled={submit.isPending}
                onClick={() => editor.close(() => navigate(`/app/plan?cycle=${cycle}`))}
              >
                Voltar aos planos
              </Button>
            </Card>
            <ul className="space-y-2 px-2 text-xs leading-5 text-muted-foreground">
              <li className="flex items-start gap-2">
                <Icon name="verified_user" size={16} className="mt-0.5 shrink-0" />
                Pagamentos processados pelo Asaas, instituição autorizada pelo Banco Central.
              </li>
              <li className="flex items-start gap-2">
                <Icon name="lock" size={16} className="mt-0.5 shrink-0" />
                O Orvya não recebe nem armazena dados de cartão.
              </li>
              <li className="flex items-start gap-2">
                <Icon name="repeat" size={16} className="mt-0.5 shrink-0" />
                Cancele a renovação quando quiser; o acesso segue até o fim do período pago.
              </li>
            </ul>
          </aside>
        </div>
      </form>
    </>
  );
}

function CheckoutOutcome({
  view,
  result,
  preferred,
}: {
  view: SubscriptionView;
  result: CheckoutResult | null;
  preferred?: string | null;
}) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const refreshMe = useRefreshMe();
  const singleFlight = useSingleFlight();
  const refreshed = useRef(false);
  const [abandon, setAbandon] = useState<'abandon' | 'switch' | null>(null);
  const subscription =
    result && view.subscription?.asaasSubscriptionId !== result.subscription.asaasSubscriptionId
      ? result.subscription
      : (view.subscription ?? result?.subscription);
  const active = subscription?.status === 'ACTIVE';
  const pending = subscription?.status === 'PENDING_PAYMENT';
  const invoices = useQuery({
    queryKey: ['subscription', 'invoices'],
    queryFn: ({ signal }) => api.get<PlanInvoice[]>('/subscription/invoices', undefined, { signal }),
    enabled: !active,
    refetchInterval: !active ? 10_000 : false,
  });
  useEffect(() => {
    if (active && !refreshed.current) {
      refreshed.current = true;
      void refreshMe();
      void qc.invalidateQueries({ queryKey: ['subscription', 'invoices'] });
    }
  }, [active, qc, refreshMe]);
  // Contratação pendente sem recorrência no provedor (falha na criação): reenvia com os dados já gravados.
  const retry = useMutation({
    mutationFn: () =>
      api.post<CheckoutResult>('/subscription/checkout', {
        planCode: subscription!.plan.code,
        cycle: subscription!.cycle,
        billingType: planBillingType(subscription!.billingType),
        customer: subscription!.billingCustomer ?? {},
      }),
    onMutate: () => toast.loading('Gerando a fatura…'),
    onSuccess: (_r, _v, id) => {
      toast.success('Fatura gerada.', { id });
      void qc.invalidateQueries({ queryKey: ['subscription'] });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const invoice = result?.invoice
    ? (invoices.data?.find((item) => item.id === result.invoice!.id) ?? {
        ...result.invoice,
        status: 'PENDING',
        billingType: result.subscription.billingType,
        kind: 'SUBSCRIPTION',
        description: null,
        paidAt: null,
      })
    : (invoices.data?.find(
        (item) =>
          item.kind === 'SUBSCRIPTION' && ['PENDING', 'OVERDUE', 'AWAITING_RISK_ANALYSIS'].includes(item.status),
      ) ?? view.openInvoice);
  // Logo após o envio a fatura pode ainda estar sendo listada; "travada" só vale ao reabrir uma contratação pendente.
  const stuck = !result && pending && !invoice && !subscription?.asaasSubscriptionId && !invoices.isLoading;
  return (
    <div className="space-y-6">
      <Steps current={active ? 3 : 2} />
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <Card>
          <div role="status" aria-live="polite" className="mb-6 flex flex-col items-center gap-3 text-center">
            <span className="flex size-14 items-center justify-center rounded-full bg-primary/10 text-primary-text">
              <Icon name={active ? 'check_circle' : 'schedule'} size={28} />
            </span>
            <h2 className="text-2xl font-semibold">
              {active ? 'Seu plano está ativo' : 'Contratação registrada'}
            </h2>
            <p className="max-w-md text-sm leading-6 text-muted-foreground">
              {active
                ? Number(subscription?.value) === 0
                  ? 'Seu plano gratuito foi ativado. Os recursos já estão disponíveis para o escritório.'
                  : 'Pagamento confirmado. Os recursos do seu plano já estão disponíveis para o escritório.'
                : invoice?.status === 'AWAITING_RISK_ANALYSIS'
                  ? 'Seu pagamento está em análise. Aguarde a confirmação do provedor antes de tentar novamente.'
                  : invoice
                    ? 'Falta só o pagamento. Pague a primeira fatura abaixo; o plano é ativado assim que o provedor confirmar.'
                    : stuck
                      ? 'Não foi possível gerar a primeira fatura. Gere novamente para concluir o pagamento.'
                      : 'A primeira fatura está sendo preparada. Acompanhe sua assinatura; o plano será ativado após a confirmação do pagamento.'}
            </p>
            {subscription && (
              <StatusBadge kind="subscription" status={active ? 'ACTIVE' : subscription.status} />
            )}
          </div>
          {view.mode !== 'PRODUCTION' && !active && (
            <div className="mb-5">
              <Banner tone="info">
                {view.mode === 'SIMULATED'
                  ? 'Ambiente de demonstração: esta cobrança é simulada. O pagamento pode ser simulado pelo Super Admin em Cobranças.'
                  : 'Ambiente sandbox: nenhum pagamento real é realizado.'}
              </Banner>
            </div>
          )}
          {!active && invoice && (
            <div className="mx-auto max-w-md">
              <InvoicePaymentPanel invoice={invoice} preferred={preferred ?? subscription?.billingType} />
            </div>
          )}
          {stuck && (
            <div className="flex justify-center">
              <Button
                icon={<Icon name="refresh" size={16} />}
                loading={retry.isPending}
                onClick={() => {
                  void singleFlight(() => retry.mutateAsync().catch(() => undefined));
                }}
              >
                Gerar fatura novamente
              </Button>
            </div>
          )}
          {active && (
            <div className="flex justify-center">
              <Button asChild>
                <Link to="/app/workspace">Ir para o escritório</Link>
              </Button>
            </div>
          )}
          {!active && (
            <p className="mt-5 text-center text-xs text-muted-foreground">
              O status é consultado automaticamente. Você pode sair e acompanhar pela página de planos.
            </p>
          )}
        </Card>
        <aside aria-label="Resumo da contratação" className="min-w-0 space-y-4">
          <Card title="Resumo" icon={<Icon name="receipt_long" size={20} />}>
            <DescriptionList
              items={[
                ['Plano', subscription?.plan.name ?? '—'],
                ['Período', subscription?.cycle === 'YEARLY' ? 'Anual' : 'Mensal'],
                ['Valor', money(invoice?.value ?? subscription?.value)],
                ...(!active && invoice ? [['Vencimento', date(invoice.dueDate)] as [string, string]] : []),
              ]}
            />
            <div className="mt-5 space-y-2 border-t pt-4">
              <Button block variant="outline" asChild>
                <Link to="/app/plan">Gerenciar assinatura</Link>
              </Button>
              {pending && (
                <>
                  <Button block variant="ghost" onClick={() => setAbandon('switch')}>
                    Trocar plano ou período
                  </Button>
                  <Button block variant="ghost" onClick={() => setAbandon('abandon')}>
                    Desistir da contratação
                  </Button>
                </>
              )}
            </div>
          </Card>
        </aside>
      </div>
      {abandon && subscription && (
        <AbandonCheckoutModal
          planName={subscription.plan.name}
          switching={abandon === 'switch'}
          onClose={() => setAbandon(null)}
          onDone={() => {
            setAbandon(null);
            navigate(`/app/plan?cycle=${subscription.cycle}`);
          }}
        />
      )}
    </div>
  );
}
