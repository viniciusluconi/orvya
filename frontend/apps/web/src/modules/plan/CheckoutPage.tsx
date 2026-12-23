import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Controller, useForm, type UseFormReturn } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import {
  BackLink,
  Banner,
  Button,
  Card,
  Field,
  FormErrorSummary,
  FormRow,
  FormSection,
  Icon,
  MaskedInput,
  PageHeader,
  Segmented,
  Skeleton,
  TextInput,
  useToast,
} from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import {
  checkoutSchema,
  couponCode,
  formatBRL,
  formatCpfCnpj,
  hasOrigin,
  INVOICE_OPEN,
  onlyDigits,
  planBillingType,
  VALIDATION_MESSAGE,
  type BillingType,
  type CheckoutPreview,
} from '@orvya/shared';
import { ErrorCard } from '@/components/ErrorCard';
import { api, ApiError, errorMessage } from '@/lib/api';
import { useMe, usePerms, useRefreshMe } from '@/lib/auth';
import { date, money } from '@/lib/format';
import { applyApiErrors } from '@/lib/forms';
import { useEditorGuard } from '@/lib/useEditorGuard';
import { useSingleFlight } from '@/lib/useSingleFlight';
import {
  discountView,
  IncludedFunctions,
  planSummaryLines,
  priceView,
  type Cycle,
  type PlanCardData,
} from './PlanCards';
import { usePlans, useSubscription, type PlanInvoice, type SubscriptionView } from './shared';
import { usePlanPriceVersion } from './usePlanPriceVersion';
import { AbandonCheckoutModal } from './components/AbandonCheckout';
import {
  CardNoticeBanner,
  CardPaymentFields,
  FailureBanner,
  useCardForm,
  useCardPayment,
  useReviewRefused,
} from './components/CardPayment';
import { CheckoutCoupon } from './components/CheckoutCoupon';
import { BoletoPanel, InvoicePaymentPanel, PixPanel } from './components/InvoicePayment';
import { BoletoGlyph, PixLogo } from './components/PaymentBrands';
import { PaymentMethods } from './components/PaymentMethods';
import { captureOrigin, currentOrigin } from '@/lib/origin';

/*
 * Checkout do plano numa página só: dados de cobrança, forma de pagamento e resumo do pedido. Cartão, Pix e boleto são
 * pagos aqui mesmo. O cartão segue direto para o Asaas (sem tokenização e sem ser guardado pelo Orvya); a assinatura
 * é criada como antes e a primeira fatura é paga em seguida, na forma escolhida.
 */

type BillingForm = z.input<typeof checkoutSchema>;
type Subscription = NonNullable<SubscriptionView['subscription']>;
interface CheckoutResult {
  subscription: Subscription;
  invoice: Pick<PlanInvoice, 'id' | 'invoiceUrl' | 'bankSlipUrl' | 'dueDate' | 'value'> | null;
  simulated: boolean;
}

const ADDRESS_KEYS = [
  'postalCode',
  'address',
  'addressNumber',
  'complement',
  'province',
  'city',
  'state',
] as const;

/** Mensagem da recusa do cupom; outras falhas seguem o tratamento geral da contratação. */
const couponFailure = (error: unknown) =>
  error instanceof ApiError ? (error.fieldErrors.couponCode ?? null) : null;

/** Forma já gravada (contratação retomada) ou, sem ela, o cartão quando a API o aceita aqui; senão PIX. */
const defaultMethod = (saved: string | null | undefined, cardInApp: boolean): BillingType =>
  saved ? planBillingType(saved) : cardInApp ? 'CREDIT_CARD' : 'PIX';

/** Data civil mais um ciclo, com o dia limitado ao fim do mês (31/01 → 28/02), como a renovação. */
function addCycleIso(iso: string, cycle: Cycle) {
  const [year, month, day] = iso.slice(0, 10).split('-').map(Number);
  const index = month - 1 + (cycle === 'YEARLY' ? 12 : 1);
  const nextYear = year + Math.floor(index / 12);
  const nextMonth = index % 12;
  const last = new Date(Date.UTC(nextYear, nextMonth + 1, 0)).getUTCDate();
  return `${nextYear}-${String(nextMonth + 1).padStart(2, '0')}-${String(Math.min(day, last)).padStart(2, '0')}`;
}

/** Fatura recém-criada pela contratação, antes de aparecer na listagem. */
const fromCheckout = (invoice: NonNullable<CheckoutResult['invoice']>): PlanInvoice => ({
  ...invoice,
  status: 'PENDING',
  billingType: null,
  kind: 'SUBSCRIPTION',
  description: null,
  paidAt: null,
});

/** A volta aos planos é o `BackLink` acima do título, como nas demais páginas que saem de uma listagem ou área. */
function CheckoutHeader({ cycle }: { cycle: Cycle }) {
  return (
    <PageHeader title="Contratar plano" back={<BackLink to={`/app/plan?cycle=${cycle}`} label="Planos" />} />
  );
}

export default function CheckoutPage() {
  captureOrigin();
  const [params] = useSearchParams();
  const canManage = usePerms().can('plan.manage');
  const plans = usePlans();
  const sub = useSubscription(canManage);
  const requested: Cycle = params.get('cycle') === 'YEARLY' ? 'YEARLY' : 'MONTHLY';
  const other: Cycle = requested === 'YEARLY' ? 'MONTHLY' : 'YEARLY';
  const pendingSub = sub.data?.subscription?.status === 'PENDING_PAYMENT' ? sub.data.subscription : null;
  // Com uma contratação aguardando pagamento, a página é dela; o plano fica fixo até o fim, mesmo depois de pago.
  const lockedCode = useRef<string | null>(null);
  if (pendingSub) lockedCode.current = pendingSub.plan.code;
  const code = pendingSub?.plan.code ?? lockedCode.current ?? params.get('plan');
  const plan = plans.data?.find((p) => p.code === code);
  const unavailable = !plan || (!priceView(plan, requested).available && !priceView(plan, other).available);
  let body: ReactNode;
  if (!canManage)
    body = <Banner tone="gray">Somente administradores podem contratar um plano para o escritório.</Banner>;
  // Só sem nada carregado: uma releitura que falha não tira da tela o QR Code nem os dados já digitados.
  else if ((sub.isError && !sub.data) || (plans.isError && !plans.data))
    body = (
      <ErrorCard
        error={sub.error ?? plans.error}
        onRetry={() => {
          void sub.refetch();
          void plans.refetch();
        }}
      />
    );
  else if (!sub.data || plans.isLoading)
    body = (
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <Skeleton height={520} />
        <Skeleton height={420} />
      </div>
    );
  else if (!code || (unavailable && !lockedCode.current))
    body = (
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
    );
  else
    return (
      <div className="mx-auto w-full max-w-6xl">
        <Checkout
          key={code}
          plan={plan}
          planCode={code}
          planName={plan?.name ?? pendingSub?.plan.name ?? code}
          initialCycle={
            pendingSub?.cycle ?? (plan && !priceView(plan, requested).available ? other : requested)
          }
          view={sub.data}
        />
      </div>
    );
  return (
    <div className="mx-auto w-full max-w-6xl">
      <CheckoutHeader cycle={requested} />
      {body}
    </div>
  );
}

function Checkout({
  plan,
  planCode,
  planName,
  initialCycle,
  view,
}: {
  /** Ausente quando a contratação em aberto é de um plano que saiu da vitrine. */
  plan?: PlanCardData;
  planCode: string;
  planName: string;
  initialCycle: Cycle;
  view: SubscriptionView;
}) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const qc = useQueryClient();
  const toast = useToast();
  const refreshMe = useRefreshMe();
  const singleFlight = useSingleFlight();
  const formId = useId();
  const subscription = view.subscription;
  const cardInApp = !!view.cardInApp;
  const bc = subscription?.billingCustomer ?? {};
  // Celular opcional no cadastro (12/2026): quem informou o dele não digita de novo aqui.
  const signupPhone = useMe().user.phone ?? '';
  const [created, setCreated] = useState<CheckoutResult | null>(null);
  // A assinatura já apareceu aguardando pagamento: a partir daí ela (e não a resposta da contratação) diz o estado.
  const sawPending = useRef(false);
  if (subscription?.status === 'PENDING_PAYMENT') sawPending.current = true;
  // Contratação registrada (agora ou antes): a partir dela, plano, ciclo e dados de cobrança ficam fixos.
  const registeredSub =
    subscription?.status === 'PENDING_PAYMENT'
      ? subscription
      : created?.subscription.status === 'PENDING_PAYMENT' && !sawPending.current
        ? created.subscription
        : null;
  const registered = !!registeredSub;
  // Ativa e com recorrência no provedor: foi paga. A desistência (daqui, de outra aba ou de outro administrador) devolve o
  // plano anterior sem recorrência, e isso não é pagamento.
  const confirmed = subscription?.status === 'ACTIVE' && !!subscription.asaasSubscriptionId;
  const existing =
    !!subscription &&
    ['ACTIVE', 'PAST_DUE', 'SUSPENDED'].includes(subscription.status) &&
    (subscription.isComplimentary || !!subscription.asaasSubscriptionId);
  const [cycle, setCycle] = useState<Cycle>(registeredSub?.cycle ?? initialCycle);
  // A contratação pode ter sido registrada por outra pessoa ou em outra aba, com outro período: vale o dela.
  if (registeredSub && registeredSub.cycle !== cycle) setCycle(registeredSub.cycle);
  const [method, setMethod] = useState<BillingType>(() =>
    defaultMethod(subscription?.billingType, cardInApp),
  );
  const [shown, setShown] = useState<BillingType | null>(null);
  const [paid, setPaid] = useState<'CARD' | 'FREE' | 'OTHER' | null>(null);
  const [analysis, setAnalysis] = useState(false);
  const [busy, setBusy] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [stepError, setStepError] = useState<string | null>(null);
  const [abandon, setAbandon] = useState<'abandon' | 'switch' | null>(null);
  const [priceChanged, setPriceChanged] = useState(false);
  const [coupon, setCoupon] = useState<string | null>(
    () => couponCode.safeParse(params.get('cupom')).data ?? null,
  );
  const [couponError, setCouponError] = useState<string | null>(null);
  const [couponOpen, setCouponOpen] = useState(() => !!params.get('cupom'));
  // Último cupom pedido pelo usuário: recusado em um ciclo, volta a ser cotado ao trocar de ciclo.
  const requestedCoupon = useRef(coupon);
  // Cupom aplicado por sugestão, sem a pessoa digitar.
  const suggestedCoupon = useRef<string | null>(null);
  // Sem cupom no link: o do cadastro (`cupom` no link de chegada) ou o do convênio pelo qual o escritório chegou.
  const suggested = useQuery({
    queryKey: ['subscription', 'suggested-coupon'],
    queryFn: ({ signal }) =>
      api.get<{ couponCode: string | null }>('/subscription/suggested-coupon', undefined, { signal }),
    enabled: !params.get('cupom') && !registered,
    staleTime: Infinity,
    retry: false,
  });
  useEffect(() => {
    const parsed = couponCode.safeParse(suggested.data?.couponCode ?? '');
    if (!parsed.success || requestedCoupon.current !== null) return;
    requestedCoupon.current = parsed.data;
    suggestedCoupon.current = parsed.data;
    setCoupon(parsed.data);
  }, [suggested.data?.couponCode]);
  const snapshot = useRef<{ lines: [string, string, 'success'?][]; total: string | null } | null>(null);
  const priceVersion = usePlanPriceVersion(plan ? [plan] : []);
  const quote = useQuery({
    queryKey: ['subscription', 'checkout-preview', planCode, cycle, coupon, priceVersion],
    queryFn: () =>
      api.post<CheckoutPreview>('/subscription/checkout/preview', { planCode, cycle, couponCode: coupon }),
    enabled: !registered && !existing && !paid,
    retry: false,
    staleTime: 0,
  });
  // Cupom recusado volta ao preço sem desconto: o restante da contratação continua disponível.
  const refusedCoupon = coupon && quote.isError ? couponFailure(quote.error) : null;
  useEffect(() => {
    if (!refusedCoupon) return;
    setCoupon(null);
    // Ninguém digitou este cupom: sem ele, o preço volta ao normal e não há erro a mostrar.
    if (coupon === suggestedCoupon.current) return;
    setCouponError(refusedCoupon);
    setCouponOpen(true);
  }, [refusedCoupon]);
  const applyCoupon = (code: string | null) => {
    requestedCoupon.current = code;
    suggestedCoupon.current = null;
    setCouponError(null);
    setPriceChanged(false);
    setCoupon(code);
  };
  // Uma cotação nova no mesmo ciclo e cupom indica mudança de condições; trocar o ciclo ou o cupom não conta.
  const lastQuote = useRef<Record<string, string>>({});
  useEffect(() => {
    if (!quote.data) return;
    // Sugestão aceita: o desconto está no resumo, e uma recusa daqui em diante precisa dizer o motivo.
    if (quote.data.coupon) suggestedCoupon.current = null;
    const key = `${quote.data.cycle}:${quote.data.coupon?.code ?? ''}`;
    const previous = lastQuote.current[key];
    if (previous && previous !== quote.data.quoteToken) setPriceChanged(true);
    lastQuote.current[key] = quote.data.quoteToken;
  }, [quote.data]);

  const billing = useForm<BillingForm>({
    resolver: zodResolver(checkoutSchema),
    defaultValues: {
      planCode,
      cycle: initialCycle,
      billingType: method,
      customer: {
        name: bc.name ?? view.tenant.name,
        cpfCnpj: bc.cpfCnpj ?? view.tenant.document ?? '',
        email: bc.email ?? view.tenant.email ?? '',
        phone: bc.phone ?? signupPhone,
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
  // Dados completos aparecem resumidos, com "Alterar"; faltando algum, o formulário já vem aberto.
  const [editingBilling, setEditingBilling] = useState(
    () => !checkoutSchema.safeParse(billing.getValues()).success,
  );
  const customer = billing.watch('customer');

  const card = useCardForm({
    document: bc.cpfCnpj ?? view.tenant.document ?? '',
    phone: bc.phone ?? signupPhone,
    postalCode: bc.postalCode ?? '',
    addressNumber: bc.addressNumber ?? '',
  });
  const { pay, paying, notice, setNotice } = useCardPayment(card);
  // O titular começa igual ao responsável pela cobrança, até alguém alterar o campo do titular.
  useEffect(() => {
    const pairs = [
      ['cpfCnpj', 'document'],
      ['phone', 'phone'],
      ['postalCode', 'postalCode'],
      ['addressNumber', 'addressNumber'],
    ] as const;
    for (const [from, to] of pairs)
      if (!card.getFieldState(to).isDirty) card.setValue(to, customer?.[from] ?? '');
  }, [customer?.cpfCnpj, customer?.phone, customer?.postalCode, customer?.addressNumber, card]);

  const invoices = useQuery({
    queryKey: ['subscription', 'invoices'],
    queryFn: ({ signal }) => api.get<PlanInvoice[]>('/subscription/invoices', undefined, { signal }),
    enabled: registered && !paid,
    refetchInterval: registered && !paid ? 10_000 : false,
  });
  // Sem contratação registrada, uma fatura em aberto na memória é de outra, já encerrada.
  const openInvoice = useMemo<PlanInvoice | null>(() => {
    if (!registered) return null;
    if (created?.invoice)
      return invoices.data?.find((i) => i.id === created.invoice!.id) ?? fromCheckout(created.invoice);
    const isOpen = (i: PlanInvoice) =>
      i.kind === 'SUBSCRIPTION' && (INVOICE_OPEN as readonly string[]).includes(i.status);
    return (
      invoices.data?.find(isOpen) ?? (view.openInvoice && isOpen(view.openInvoice) ? view.openInvoice : null)
    );
  }, [registered, created, invoices.data, view.openInvoice]);

  // Pagamento confirmado com a página aberta (PIX, boleto ou cartão em análise): o polling da assinatura avisa.
  useEffect(() => {
    if (sawPending.current && confirmed && !paid) setPaid('OTHER');
  }, [confirmed, paid]);
  const refused = useReviewRefused(openInvoice?.status);
  const inAnalysis = !paid && ((analysis && !refused) || openInvoice?.status === 'AWAITING_RISK_ANALYSIS');
  const sawInvoice = useRef(false);
  if (openInvoice) sawInvoice.current = true;
  const stuck = registered && !openInvoice && !sawInvoice.current && !!invoices.data;
  // Recorrência criada, mas o provedor ainda não listou a cobrança: verificar de novo traz a fatura.
  const preparing = stuck && !!registeredSub?.asaasSubscriptionId;

  const free = !registered && quote.data?.value === '0.00';
  const payByCard = method === 'CREDIT_CARD' && cardInApp && !free;
  const total = registered
    ? (openInvoice?.value ?? registeredSub?.value ?? null)
    : (quote.data?.value ?? null);
  const quoteReady = !!quote.data && !quote.isFetching && !quote.isError && quote.data.cycle === cycle;
  const editor = useEditorGuard(
    { customer, card: card.formState.isDirty },
    busy || paying,
    !paid && !existing && !inAnalysis,
  );

  const changeCycle = (next: Cycle) => {
    if (next === cycle || registered) return;
    setCycle(next);
    setPriceChanged(false);
    if (requestedCoupon.current && requestedCoupon.current !== coupon) {
      setCouponError(null);
      setCoupon(requestedCoupon.current);
    }
  };
  const changeMethod = (next: BillingType) => {
    setMethod(next);
    setNotice(null);
    setStepError(null);
    if (shown !== next) setShown(null);
  };
  const leave = (to: string) => editor.close(() => navigate(to));

  /** Depois de contratar, com ou sem resposta: a lista de faturas lida antes não conhece esta contratação. */
  const reloadContract = () => {
    void qc.invalidateQueries({ queryKey: ['subscription'], exact: true });
    void qc.resetQueries({ queryKey: ['subscription', 'invoices'] });
    void refreshMe();
  };

  /** POST /subscription/checkout com os dados de cobrança; erros voltam para os campos, o cupom ou o resumo. */
  const createCheckout = async (): Promise<CheckoutResult | null> => {
    const parsed = checkoutSchema.safeParse({
      ...billing.getValues(),
      planCode,
      cycle,
      billingType: method,
      couponCode: coupon,
      quoteToken: quote.data?.quoteToken,
    });
    if (!parsed.success) return null;
    try {
      // Origem do link que trouxe ao checkout (e-mail, WhatsApp, anúncio): atribui a compra à campanha.
      const origin = currentOrigin();
      const result = await api.post<CheckoutResult>('/subscription/checkout', {
        ...parsed.data,
        ...(hasOrigin(origin) ? { origin } : {}),
      });
      setCreated(result);
      reloadContract();
      return result;
    } catch (error) {
      // A contratação é gravada antes da emissão no provedor: ela pode existir mesmo com a resposta de erro.
      reloadContract();
      if (error instanceof ApiError && error.code === 'PREVIEW_CHANGED') {
        setPriceChanged(true);
        void quote.refetch();
      }
      const refused = couponFailure(error);
      if (refused) {
        setCoupon(null);
        setCouponError(refused);
        setCouponOpen(true);
        toast.error(refused);
        return null;
      }
      if (error instanceof ApiError && error.code === 'VALIDATION_ERROR') setEditingBilling(true);
      applyApiErrors(error, billing.setError, toast);
      return null;
    }
  };

  const submit = () =>
    singleFlight(async () => {
      if (busy || paying || (!registered && !quoteReady)) return;
      setStepError(null);
      setNotice(null);
      // Tudo validado de uma vez, antes de registrar a contratação: cobrança e, no cartão, os dados dele.
      const billingOk = registered ? true : await billing.trigger(undefined, { shouldFocus: true });
      const cardOk = payByCard ? await card.trigger(undefined, { shouldFocus: billingOk }) : true;
      if (!billingOk || !cardOk) {
        if (!billingOk) setEditingBilling(true);
        toast.error(VALIDATION_MESSAGE);
        return;
      }
      setBusy(true);
      try {
        let invoice = openInvoice;
        if (!registered) {
          const result = await createCheckout();
          if (!result) return;
          if (result.subscription.status === 'ACTIVE') {
            setPaid('FREE');
            return;
          }
          invoice = result.invoice ? fromCheckout(result.invoice) : null;
        } else if (planBillingType(registeredSub?.billingType) !== method) {
          // Outra forma para a contratação em aberto: a fatura passa a aceitá-la antes do pagamento.
          await api.post('/subscription/billing-type', { billingType: method });
          const list = await qc.fetchQuery({
            queryKey: ['subscription', 'invoices'],
            queryFn: () => api.get<PlanInvoice[]>('/subscription/invoices'),
            staleTime: 0,
          });
          invoice = list.find((i) => i.id === invoice?.id) ?? invoice;
          void qc.invalidateQueries({ queryKey: ['subscription'], exact: true });
        }
        if (!invoice) {
          setStepError(
            'A primeira fatura ainda está sendo preparada. Aguarde alguns segundos e tente novamente.',
          );
          void qc.invalidateQueries({ queryKey: ['subscription', 'invoices'] });
          return;
        }
        if (payByCard) {
          const result = await pay(invoice.id, customer?.email);
          if (result?.outcome === 'PAID') setPaid('CARD');
          else if (result?.outcome === 'ANALYSIS') setAnalysis(true);
        } else {
          setShown(method);
        }
      } catch (error) {
        setStepError(errorMessage(error));
      } finally {
        setBusy(false);
      }
    });

  // Contratação pendente sem fatura: reenvia com os dados já gravados, o que emite a recorrência ou só busca a cobrança.
  const retry = () =>
    singleFlight(async () => {
      if (!registeredSub) return;
      setRetrying(true);
      setStepError(null);
      try {
        const result = await api.post<CheckoutResult>('/subscription/checkout', {
          planCode: registeredSub.plan.code,
          cycle: registeredSub.cycle,
          billingType: planBillingType(registeredSub.billingType),
          customer: registeredSub.billingCustomer ?? {},
        });
        setCreated(result);
        if (result.invoice) toast.success('Fatura gerada.');
        else toast.info('A fatura ainda está sendo preparada. Aguarde alguns segundos e verifique de novo.');
        void qc.invalidateQueries({ queryKey: ['subscription'] });
      } catch (error) {
        toast.error(errorMessage(error));
      } finally {
        setRetrying(false);
      }
    });

  if (existing && !paid)
    return (
      <>
        <CheckoutHeader cycle={cycle} />
        <Card title="Você já tem uma assinatura">
          <p className="mb-4 text-muted-foreground">
            Consulte sua assinatura para mudar de plano e revisar o impacto financeiro.
          </p>
          <Button asChild>
            <Link to="/app/plan">Gerenciar assinatura</Link>
          </Button>
        </Card>
      </>
    );

  if (sawPending.current && subscription?.status !== 'PENDING_PAYMENT' && !confirmed && !paid)
    return (
      <>
        <CheckoutHeader cycle={cycle} />
        <Card title="Contratação encerrada">
          <p className="mb-4 text-muted-foreground">
            Esta contratação não está mais aguardando pagamento. Confira o plano atual do escritório antes de
            contratar de novo.
          </p>
          <Button asChild>
            <Link to="/app/plan">Ver plano atual</Link>
          </Button>
        </Card>
      </>
    );

  // ---------------- Resumo do pedido ----------------
  const monthly = plan ? priceView(plan, 'MONTHLY') : null;
  const yearly = plan ? priceView(plan, 'YEARLY') : null;
  const bothCycles = !!monthly?.available && !!yearly?.available;
  // Selos dos ciclos sobre o mensal normal, como no website: contra o mensal promocional, o anual da Black November
  // (R$ 714,00 contra 12 × R$ 95,20) aparecia com 37% em vez de 50%.
  const yearlyPercent = plan && bothCycles ? discountView(plan, 'YEARLY').percent : 0;
  const monthlyPercent = plan && bothCycles ? discountView(plan, 'MONTHLY').percent : 0;
  const unit = cycle === 'YEARLY' ? 'ano' : 'mês';
  const totalNumber = total !== null ? Number(total) : null;
  const vsMonthly =
    cycle === 'YEARLY' && monthly?.available && totalNumber !== null
      ? Math.round((monthly.total * 12 - totalNumber) * 100) / 100
      : 0;
  const dueDate = registered ? (openInvoice?.dueDate ?? null) : (quote.data?.dueDate ?? null);
  const renewalAt = dueDate ? addCycleIso(dueDate, cycle) : null;
  const planDiscount = Math.max(
    0,
    Number(quote.data?.discount ?? 0) - Number(quote.data?.coupon?.discount ?? 0),
  );
  const mode = quote.data?.mode ?? view.mode;
  const lines: [string, string, 'success'?][] = [];
  if (registered || quote.data) {
    lines.push([
      `Plano ${planName} ${cycle === 'YEARLY' ? 'anual' : 'mensal'}`,
      money(registered ? total : quote.data!.subtotal),
    ]);
    if (!registered && planDiscount > 0)
      lines.push(['Desconto promocional', `− ${money(planDiscount.toFixed(2))}`]);
    if (!registered && quote.data?.coupon)
      lines.push([`Cupom ${quote.data.coupon.code}`, `− ${money(quote.data.coupon.discount)}`]);
    if (cycle === 'YEARLY' && totalNumber) lines.push(['Equivale a', `${formatBRL(totalNumber / 12)}/mês`]);
    if (vsMonthly > 0) lines.push(['Economia em relação ao mensal', `− ${formatBRL(vsMonthly)}`, 'success']);
  }
  const featureLines = plan ? planSummaryLines(plan) : [];
  // Depois do pagamento o resumo vira comprovante: fica com os valores da contratação, sem nova cotação.
  const quoted =
    registered || (!!quote.data && quote.data.cycle === cycle && !quote.isError && !refusedCoupon);
  if (quoted && !paid) snapshot.current = { lines, total };
  const receipt = paid ? snapshot.current : null;
  const summaryBody = receipt ? (
    <>
      <dl className="m-0 space-y-2.5 text-sm">
        {receipt.lines.map(([label, value, tone]) => (
          <div key={label} className="flex items-baseline justify-between gap-3">
            <dt className={cn('min-w-0', tone ? 'text-success' : 'text-muted-foreground')}>{label}</dt>
            <dd className={cn('m-0 shrink-0 tabular-nums', tone ? 'text-success' : 'text-foreground')}>
              {value}
            </dd>
          </div>
        ))}
      </dl>
      <div className="mt-4 flex items-baseline justify-between gap-3 border-t pt-4">
        <span className="text-base font-semibold">Total pago</span>
        <strong className="shrink-0 text-2xl font-semibold whitespace-nowrap tabular-nums">
          {money(receipt.total)}
        </strong>
      </div>
    </>
  ) : paid ? null : !registered && refusedCoupon ? (
    <Skeleton count={4} />
  ) : !registered && quote.isError ? (
    <ErrorCard error={quote.error} onRetry={quote.refetch} title="Não foi possível confirmar os valores." />
  ) : !registered && (!quote.data || quote.data.cycle !== cycle) ? (
    <Skeleton count={4} />
  ) : (
    <>
      <dl className="m-0 space-y-2.5 text-sm">
        {lines.map(([label, value, tone]) => (
          <div key={label} className="flex items-baseline justify-between gap-3">
            <dt className={cn('min-w-0', tone ? 'text-success' : 'text-muted-foreground')}>{label}</dt>
            <dd className={cn('m-0 shrink-0 tabular-nums', tone ? 'text-success' : 'text-foreground')}>
              {value}
            </dd>
          </div>
        ))}
      </dl>
      <div className="mt-4 flex items-baseline justify-between gap-3 border-t pt-4">
        <span className="text-base font-semibold">Total hoje</span>
        <strong className="shrink-0 text-2xl font-semibold whitespace-nowrap tabular-nums">
          {money(total)}
        </strong>
      </div>
      <p className="m-0 mt-2 text-xs leading-5 text-muted-foreground">
        {free
          ? 'O plano é ativado na hora, sem cobrança.'
          : renewalAt
            ? `Depois, ${money(total)} por ${unit} a partir de ${date(renewalAt)}. A fatura da renovação fica disponível aqui no Orvya para pagamento. Cancele quando quiser.`
            : `Renovação a cada ${unit}. Cancele quando quiser.`}
      </p>
    </>
  );
  const summary = (
    <aside
      aria-label="Resumo do pedido"
      className="min-w-0 lg:sticky lg:top-[calc(var(--size-header-h)+var(--space-6))] lg:col-start-2 lg:row-span-2 lg:row-start-1"
    >
      <Card>
        <div className="space-y-5">
          <div>
            <p className="m-0 text-xs font-normal text-muted-foreground">Resumo do pedido</p>
            <div className="mt-3 flex items-start justify-between gap-3">
              <h2 className="m-0 text-lg leading-6">Plano {planName}</h2>
            </div>
            {plan?.audience && (
              <p className="m-0 mt-1 text-sm leading-5 text-muted-foreground">{plan.audience}</p>
            )}
          </div>
          {bothCycles && !registered && !paid && (
            <Segmented<Cycle>
              ariaLabel="Período de cobrança"
              value={cycle}
              onChange={changeCycle}
              options={[
                {
                  value: 'YEARLY',
                  label: yearlyPercent > 0 ? `Anual −${yearlyPercent}%` : 'Anual',
                  disabled: busy,
                },
                {
                  value: 'MONTHLY',
                  label: monthlyPercent > 0 ? `Mensal −${monthlyPercent}%` : 'Mensal',
                  disabled: busy,
                },
              ]}
            />
          )}
          {mode !== 'PRODUCTION' && !paid && (
            <Banner
              tone="info"
              title={mode === 'SIMULATED' ? 'Ambiente de demonstração' : 'Ambiente sandbox'}
            >
              Esta contratação não realiza cobranças reais.
            </Banner>
          )}
          {priceChanged && !registered && (
            <Banner tone="warning" title="Condições atualizadas">
              Confira o resumo antes de confirmar novamente.
            </Banner>
          )}
          {summaryBody && <div className="border-t pt-5">{summaryBody}</div>}
          {!registered && !paid && (!free || coupon) && (
            <div className="border-t pt-4">
              {couponOpen || coupon || couponError ? (
                <CheckoutCoupon
                  applied={quote.data?.coupon?.code ?? null}
                  checking={!!coupon && quote.isFetching}
                  initial={params.get('cupom')?.toUpperCase() ?? ''}
                  error={couponError}
                  disabled={busy}
                  onApply={applyCoupon}
                  onInvalid={setCouponError}
                />
              ) : (
                <Button variant="link" className="h-auto px-0" onClick={() => setCouponOpen(true)}>
                  Tem um cupom de desconto?
                </Button>
              )}
            </div>
          )}
          {featureLines.length > 0 && (
            <ul className="m-0 list-none space-y-2.5 border-t p-0 pt-5 text-sm">
              {featureLines.map((line, index) => (
                <li key={`${index}-${line}`} className="flex items-start gap-2.5 leading-5">
                  <Icon name="check" size="sm" className="mt-0.5 shrink-0 text-primary-text" />
                  <span>{line}</span>
                </li>
              ))}
            </ul>
          )}
          {plan && <IncludedFunctions plan={plan} />}
          <p className="m-0 flex items-start gap-2 border-t pt-5 text-xs leading-5 text-muted-foreground">
            <Icon name="shield-check" size="xs" className="mt-0.5 shrink-0" />
            {view.tenant.status === 'TRIAL' && view.tenant.trialEndsAt && !view.tenant.readOnly && !paid
              ? `Pagamento processado pelo Asaas. Seu período de teste vale até ${date(view.tenant.trialEndsAt)}, mesmo com a contratação em aberto. Se o pagamento for confirmado depois, o acesso completo volta na confirmação.`
              : 'Pagamento processado pelo Asaas, instituição de pagamento autorizada pelo Banco Central.'}
          </p>
          {registered && !paid && (
            <div className="flex flex-col items-stretch gap-1 border-t pt-4">
              <Button variant="ghost" disabled={busy} onClick={() => setAbandon('switch')}>
                Trocar plano ou período
              </Button>
              <Button variant="ghost" disabled={busy} onClick={() => setAbandon('abandon')}>
                Desistir da contratação
              </Button>
            </div>
          )}
        </div>
      </Card>
    </aside>
  );

  // ---------------- Forma de pagamento ----------------
  const methodInfo = (icon: ReactNode, text: ReactNode) => (
    <div className="flex items-start gap-3 rounded-lg bg-muted/50 p-4 text-sm leading-6">
      <span className="mt-0.5 shrink-0">{icon}</span>
      <p className="m-0">{text}</p>
    </div>
  );
  const waiting = (
    <Banner tone="progress" title="Aguardando o pagamento">
      O plano é ativado automaticamente assim que o Asaas confirmar. Você pode sair desta página: o status
      também aparece em Plano.
    </Banner>
  );
  const paymentBody = inAnalysis ? (
    <Banner tone="info" title="Pagamento em análise">
      O Asaas está analisando o pagamento. Assim que for aprovado, o plano é ativado automaticamente; você
      pode sair desta página.
    </Banner>
  ) : method === 'CREDIT_CARD' ? (
    cardInApp ? (
      <div className="space-y-4">
        <CardNoticeBanner notice={notice} />
        <CardPaymentFields form={card} disabled={busy} />
      </div>
    ) : shown === 'CREDIT_CARD' && openInvoice ? (
      <InvoicePaymentPanel invoice={openInvoice} preferred="CREDIT_CARD" />
    ) : (
      methodInfo(
        <Icon name="credit-card" size="md" />,
        'Você informa os dados do cartão no ambiente seguro do Asaas, que abre numa nova aba. O plano é ativado assim que o pagamento for aprovado.',
      )
    )
  ) : shown === method && openInvoice ? (
    <div className="space-y-5">
      {method === 'PIX' ? (
        <PixPanel invoiceId={openInvoice.id} />
      ) : (
        <BoletoPanel invoice={openInvoice} activates />
      )}
      {waiting}
    </div>
  ) : method === 'PIX' ? (
    methodInfo(
      <PixLogo className="size-6" />,
      'Ao continuar, o QR Code e o código Pix copia e cola aparecem aqui mesmo. A confirmação leva poucos segundos e o plano é ativado em seguida.',
    )
  ) : (
    methodInfo(
      <BoletoGlyph className="size-6" />,
      <>
        {dueDate ? <>O boleto vence em {date(dueDate)}. </> : null}A linha digitável e o PDF aparecem aqui
        mesmo. Depois do pagamento, a compensação leva até 3 dias úteis e o plano é ativado em seguida.
      </>,
    )
  );

  // Sem cotação ainda (carregando ou com falha), o botão não mostra valor.
  const amount = total !== null ? ` ${money(total)}` : '';
  const ctaLabel = free
    ? 'Ativar plano gratuito'
    : method === 'CREDIT_CARD'
      ? cardInApp
        ? `Pagar${amount}`
        : 'Continuar para o pagamento'
      : method === 'PIX'
        ? `Pagar${amount} com Pix`
        : `Gerar boleto${amount ? ` de${amount}` : ''}`;
  const consent = free
    ? 'O plano gratuito é ativado na hora.'
    : payByCard
      ? `Ao continuar, você contrata o plano ${planName} com renovação ${cycle === 'YEARLY' ? 'anual' : 'mensal'} e autoriza a cobrança${amount ? ` de${amount}` : ''} no cartão agora. O plano é ativado assim que o pagamento for aprovado.`
      : 'O plano é ativado assim que o pagamento for confirmado. Você pode trocar a forma de pagamento antes de pagar.';
  const leavingActivePlan =
    !registered && subscription?.status === 'ACTIVE' && view.tenant.status === 'ACTIVE' && !free;
  const showCta =
    !paid &&
    !inAnalysis &&
    !(shown && shown === method && openInvoice) &&
    !(method === 'CREDIT_CARD' && !cardInApp && shown === 'CREDIT_CARD');

  return (
    <>
      <CheckoutHeader cycle={cycle} />
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        {paid ? (
          <div className="min-w-0 lg:col-start-1 lg:row-start-1">
            <PaymentSuccess planName={planName} kind={paid} />
          </div>
        ) : (
          <form
            id={formId}
            noValidate
            className="min-w-0 space-y-5 lg:col-start-1 lg:row-start-1 [&>div:empty]:hidden"
            onSubmit={(event) => {
              // Bloqueia também o submit nativo de cliques repetidos antes de adquirir a trava.
              event.preventDefault();
              void submit();
            }}
          >
            <FormErrorSummary errors={{ ...billing.formState.errors, ...card.formState.errors }} />
            {leavingActivePlan && (
              <Banner tone="warning" title="Ativação após a confirmação do pagamento">
                Até o pagamento ser confirmado, os administradores ficam em modo somente leitura, e a equipe e
                os clientes do portal ficam sem acesso. Com cartão ou Pix, a confirmação costuma levar poucos
                segundos. Se desistir, você volta ao plano atual sem perder dados.
              </Banner>
            )}
            {stuck && (
              <Banner
                tone="warning"
                title={preparing ? 'Fatura em preparação' : 'Fatura não gerada'}
                action={
                  <Button
                    size="sm"
                    icon={<Icon name="sync-alt" />}
                    loading={retrying}
                    onClick={() => void retry()}
                  >
                    {preparing ? 'Verificar fatura' : 'Gerar fatura novamente'}
                  </Button>
                }
              >
                {preparing
                  ? 'A fatura desta contratação ainda não ficou pronta. Aguarde alguns segundos e verifique de novo para concluir o pagamento.'
                  : 'Não foi possível gerar a primeira fatura desta contratação. Gere novamente para concluir o pagamento.'}
              </Banner>
            )}
            <BillingDetails
              form={billing}
              editing={editingBilling && !registered}
              locked={registered || busy}
              saved={registeredSub?.billingCustomer}
              onEdit={() => setEditingBilling(true)}
            />
            {!free && (
              <Card title="Forma de pagamento">
                <div className="space-y-5">
                  <PaymentMethods value={method} onChange={changeMethod} disabled={busy} />
                  {!busy && !notice && !shown && !inAnalysis && <FailureBanner invoice={openInvoice} />}
                  {paymentBody}
                </div>
              </Card>
            )}
          </form>
        )}
        {summary}
        {showCta && (
          <div className="min-w-0 space-y-3 lg:col-start-1 lg:row-start-2">
            {stepError && (
              <Banner tone="danger" title="Não foi possível continuar">
                {stepError}
              </Banner>
            )}
            <Button
              type="submit"
              form={formId}
              block
              size="lg"
              icon={<Icon name="lock" />}
              loading={busy}
              disabled={registered ? stuck : !quoteReady}
            >
              {paying ? 'Processando pagamento…' : ctaLabel}
            </Button>
            <p className="m-0 text-center text-xs leading-5 text-muted-foreground">{consent}</p>
          </div>
        )}
      </div>
      {abandon && registeredSub && (
        <AbandonCheckoutModal
          planName={registeredSub.plan.name}
          switching={abandon === 'switch'}
          onClose={() => setAbandon(null)}
          onDone={() => {
            setAbandon(null);
            editor.commit();
            leave(`/app/plan?cycle=${registeredSub.cycle}`);
          }}
        />
      )}
    </>
  );
}

/** Dados de cobrança: resumidos quando completos ("Alterar" abre os campos), fixos depois da contratação. */
function BillingDetails({
  form,
  editing,
  locked,
  saved,
  onEdit,
}: {
  form: UseFormReturn<BillingForm>;
  editing: boolean;
  locked: boolean;
  /** Dados gravados na contratação registrada, que podem não ser os digitados aqui. */
  saved?: Subscription['billingCustomer'];
  onEdit: () => void;
}) {
  const { register, control, setValue, getValues, formState, watch } = form;
  const errs = formState.errors.customer;
  const [addressOpen, setAddressOpen] = useState(false);
  const [cepState, setCepState] = useState('');
  const cepRequest = useRef<AbortController | null>(null);
  useEffect(() => () => cepRequest.current?.abort(), []);
  useEffect(() => {
    if (errs && ADDRESS_KEYS.some((key) => key in errs)) setAddressOpen(true);
  }, [errs]);
  const values = watch('customer');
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
  const shown = saved ?? values;
  if (!editing)
    return (
      <Card
        title="Dados de cobrança"
        action={
          !locked && (
            <Button variant="ghost" icon={<Icon name="pen-to-square" />} onClick={onEdit}>
              Alterar
            </Button>
          )
        }
      >
        <dl className="m-0 grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
          <div className="min-w-0">
            <dt className="text-muted-foreground">Conta</dt>
            <dd className="m-0 mt-0.5 [overflow-wrap:anywhere]">{shown?.name}</dd>
          </div>
          <div className="min-w-0">
            <dt className="text-muted-foreground">CPF ou CNPJ</dt>
            <dd className="m-0 mt-0.5 tabular-nums">{formatCpfCnpj(shown?.cpfCnpj ?? '')}</dd>
          </div>
          <div className="min-w-0 sm:col-span-2">
            <dt className="text-muted-foreground">E-mail para as faturas</dt>
            <dd className="m-0 mt-0.5 [overflow-wrap:anywhere]">{shown?.email}</dd>
          </div>
        </dl>
      </Card>
    );
  return (
    <Card title="Dados de cobrança" meta="Usados na nota e para enviar as faturas ao responsável financeiro.">
      <fieldset disabled={locked} className="m-0 min-w-0 space-y-4 border-0 p-0">
        <legend className="sr-only">Dados de cobrança</legend>
        <Field label="Nome ou razão social" required htmlFor="co-name" error={errs?.name?.message}>
          <TextInput
            id="co-name"
            autoComplete="organization"
            maxLength={120}
            {...register('customer.name')}
            invalid={!!errs?.name}
          />
        </Field>
        <FormRow>
          <Field label="CPF ou CNPJ" required htmlFor="co-doc" error={errs?.cpfCnpj?.message}>
            <Controller
              control={control}
              name="customer.cpfCnpj"
              render={({ field }) => (
                <MaskedInput
                  id="co-doc"
                  ref={field.ref}
                  mask="cpfCnpj"
                  value={field.value ?? ''}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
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
                  ref={field.ref}
                  mask="phone"
                  autoComplete="tel-national"
                  value={field.value ?? ''}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  invalid={!!errs?.phone}
                />
              )}
            />
          </Field>
        </FormRow>
        <Field label="E-mail para as faturas" required htmlFor="co-email" error={errs?.email?.message}>
          <TextInput
            id="co-email"
            type="email"
            autoComplete="email"
            {...register('customer.email')}
            invalid={!!errs?.email}
          />
        </Field>
        {/* Seção opcional dos formulários longos: o accordion do design system, recolhido até haver erro no endereço. */}
        <FormSection
          collapsible
          keepMounted
          open={addressOpen}
          onOpenChange={setAddressOpen}
          title="Endereço de cobrança (opcional)"
          className="pt-2"
        >
          <div className="space-y-4">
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
                      ref={field.ref}
                      mask="cep"
                      autoComplete="postal-code"
                      value={field.value ?? ''}
                      invalid={!!errs?.postalCode}
                      onBlur={field.onBlur}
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
        </FormSection>
      </fieldset>
    </Card>
  );
}

function PaymentSuccess({ planName, kind }: { planName: string; kind: 'CARD' | 'FREE' | 'OTHER' }) {
  return (
    <Card>
      <div role="status" aria-live="polite" className="flex flex-col items-center gap-3 py-6 text-center">
        <span className="flex size-14 items-center justify-center rounded-full bg-success-soft text-success">
          <Icon name="check-circle" size="xl" />
        </span>
        <h2 className="m-0 font-heading text-2xl">
          {kind === 'FREE'
            ? 'Plano ativado'
            : kind === 'CARD'
              ? 'Pagamento aprovado'
              : 'Pagamento confirmado'}
        </h2>
        <p className="m-0 max-w-md text-sm leading-6 text-muted-foreground">
          {kind === 'FREE'
            ? `O plano ${planName} foi ativado sem cobrança. Os recursos já estão disponíveis para o escritório.`
            : `O plano ${planName} já está ativo. Os recursos foram liberados para o escritório e o recibo chega por e-mail.`}
        </p>
        <div className="mt-2 flex flex-wrap justify-center gap-2">
          <Button asChild>
            <Link to="/app/workspace">Ir para o escritório</Link>
          </Button>
          <Button variant="outline" asChild>
            <Link to="/app/plan">Ver assinatura</Link>
          </Button>
        </div>
      </div>
    </Card>
  );
}
