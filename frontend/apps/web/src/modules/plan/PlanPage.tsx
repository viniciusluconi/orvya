import { SearchBox, ModalActions } from '@orvya/ui';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Banner,
  Button,
  Card,
  EmptyState,
  Field,
  Icon,
  Modal,
  PageHeader,
  Section,
  Segmented,
  Select,
  Skeleton,
  Table,
  Textarea,
  useToast,
  COLUMN_WIDTH,
} from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { normalizeOption } from '@orvya/ui/shadcn/option-search';
import {
  ADDON_LABEL,
  BILLING_TYPE_LABEL,
  formatBRL,
  INVOICE_KIND_LABEL,
  INVOICE_OPEN,
  INVOICE_PAID,
  INVOICE_STATUS_LABEL,
  invoiceBillingTypeLabel,
  planBillingType,
  type BillingType,
  type PlanChangePreview,
} from '@orvya/shared';
import { ErrorCard } from '@/components/ErrorCard';
import { StatusBadge } from '@/components/StatusBadge';
import { api, errorMessage } from '@/lib/api';
import { useMe, usePerms, useRefreshMe } from '@/lib/auth';
import { date, money, plural } from '@/lib/format';
import { useEditorGuard } from '@/lib/useEditorGuard';
import { useSingleFlight } from '@/lib/useSingleFlight';
import { PlanCards, planCardsGrid, planPrice, priceView, type Cycle, type PlanCardData } from './PlanCards';
import {
  accessEnd,
  cancelEnd,
  periodAhead,
  usePlans,
  useSubscription,
  type PlanInvoice,
  type SubscriptionView,
} from './shared';
import { PlanChangeSummary } from './components/PlanChangeSummary';
import { PaymentMethods } from './components/PaymentMethods';
import { InvoicePayment, InvoicePayModal, PixModal } from './components/InvoicePayment';
import { AbandonCheckoutModal } from './components/AbandonCheckout';
import { AdminTabs } from '../admin/AdminTabs';

const CANCEL_REASONS = [
  'Preço',
  'Não estou usando',
  'Mudança para outro sistema',
  'Encerramento do escritório',
  'Outro',
].map((v) => ({ value: v, label: v }));
const CYCLE_LABEL: Record<string, string> = { MONTHLY: 'Mensal', YEARLY: 'Anual' };

/** A fatura da lista já não está em aberto (paga, cancelada ou estornada). */
const settledIn = (list: PlanInvoice[] | undefined, id: string) => {
  const invoice = list?.find((item) => item.id === id);
  return !!invoice && !(INVOICE_OPEN as readonly string[]).includes(invoice.status);
};

export default function PlanPage() {
  const me = useMe();
  const canManage = usePerms().can('plan.manage');
  const [params, setParams] = useSearchParams();
  const [review, setReview] = useState<PlanCardData | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [pixFor, setPixFor] = useState<string | null>(null);
  const [payFor, setPayFor] = useState<PlanInvoice | null>(null);
  // Última fatura aberta para pagar: a lista é relida até ela ser baixada, mesmo com a janela já fechada.
  const [watched, setWatched] = useState<string | null>(null);
  const [abandon, setAbandon] = useState<{ next?: PlanCardData } | null>(null);
  const navigate = useNavigate();
  const [invoiceFilter, setInvoiceFilter] = useState<'ALL' | 'OPEN' | 'PAID'>('ALL');
  const [search, setSearch] = useState('');
  const toast = useToast();
  const qc = useQueryClient();
  const refreshMe = useRefreshMe();
  const singleFlight = useSingleFlight();
  const plans = usePlans();
  const sub = useSubscription(canManage);
  const invoices = useQuery({
    queryKey: ['subscription', 'invoices'],
    queryFn: ({ signal }) => api.get<PlanInvoice[]>('/subscription/invoices', undefined, { signal }),
    enabled: canManage,
    refetchInterval: (q) =>
      sub.data?.subscription?.status === 'PENDING_PAYMENT' || (watched && !settledIn(q.state.data, watched))
        ? 10_000
        : false,
  });
  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['subscription'] });
    void refreshMe();
  };
  const watchedSettled = !!watched && settledIn(invoices.data, watched);
  useEffect(() => {
    if (watchedSettled) invalidate();
  }, [watchedSettled]);
  const openPix = (id: string) => {
    setWatched(id);
    setPixFor(id);
  };
  const openPay = (invoice: PlanInvoice) => {
    setWatched(invoice.id);
    setPayFor(invoice);
  };
  const live = (id: string) => invoices.data?.find((invoice) => invoice.id === id);
  const changePlan = useMutation({
    mutationFn: (p: { planCode: string; cycle: Cycle; quoteToken: string }) =>
      api.post<{ scheduled: boolean; effectiveAt: string | null; prorationInvoice: PlanInvoice | null }>(
        '/subscription/change-plan',
        p,
      ),
    onMutate: () => toast.loading('Alterando plano…'),
    onSuccess: (r, _v, id) => {
      setReview(null);
      invalidate();
      if (r.scheduled) toast.success(`Mudança agendada para ${date(r.effectiveAt)}.`, { id });
      else if (r.prorationInvoice && (sub.data?.cardInApp || r.prorationInvoice.invoiceUrl))
        toast.success('Plano alterado. Os novos limites já estão valendo.', {
          id,
          description: 'A diferença do período foi gerada em uma fatura.',
          action: {
            label: 'Pagar diferença',
            onClick: () =>
              sub.data?.cardInApp
                ? openPay(r.prorationInvoice!)
                : window.open(r.prorationInvoice!.invoiceUrl!, '_blank', 'noopener,noreferrer'),
          },
        });
      else toast.success('Plano alterado. Os novos limites já estão valendo.', { id });
    },
    onError: (error, _v, id) => {
      toast.error(errorMessage(error), { id });
      // Relê também a prévia, a assinatura e as faturas: a cobrança da diferença é registrada antes da emissão.
      invalidate();
    },
  });
  const reactivate = useMutation({
    mutationFn: () => api.post('/subscription/reactivate'),
    onMutate: () => toast.loading('Desfazendo o cancelamento…'),
    onSuccess: (_r, _v, id) => {
      invalidate();
      toast.success(current?.status === 'TRIAL' ? 'Teste reativado.' : 'Assinatura reativada.', { id });
    },
    onError: (e, _v, id) => {
      toast.error(errorMessage(e), { id });
      invalidate();
    },
  });
  const cancelScheduled = useMutation({
    mutationFn: () => api.del('/subscription/scheduled-change'),
    onMutate: () => toast.loading('Cancelando mudança agendada…'),
    onSuccess: (_r, _v, id) => {
      invalidate();
      toast.success('Mudança agendada cancelada.', { id });
    },
    onError: (e, _v, id) => {
      toast.error(errorMessage(e), { id });
      invalidate();
    },
  });
  const view = sub.data;
  const current = view?.subscription;
  const cycleParam = params.get('cycle');
  const subscribed = !!current && ['ACTIVE', 'PAST_DUE', 'SUSPENDED'].includes(current.status);
  const pending = current?.status === 'PENDING_PAYMENT';
  const list = plans.data ?? [];
  // Sem escolha explícita, a vitrine abre no anual (23/12/2026, pedido do dono; antes, no ciclo da assinatura atual).
  const noYearly = list.length > 0 && !list.some((p) => priceView(p, 'YEARLY').available);
  const cycle: Cycle =
    cycleParam === 'YEARLY' || cycleParam === 'MONTHLY' ? cycleParam : noYearly ? 'MONTHLY' : 'YEARLY';
  const cycleLabel = (value: Cycle, label: string) => {
    const offers = list.map((p) => priceView(p, value)).filter((p) => p.available && p.originalTotal > 0);
    const same = offers.length > 0 && offers.every((p) => p.promotion && p.percent === offers[0].percent);
    return (
      <>
        {label}
        {same && (
          <span
            className={cn(
              'rounded-full px-2 py-0.5 text-xs',
              value === cycle ? 'bg-white/20' : 'bg-success-soft text-success-soft-foreground',
            )}
          >
            Economize {offers[0].percent.toLocaleString('pt-BR')}%
          </span>
        )}
      </>
    );
  };
  const currentPlan = list.find((p) => p.code === current?.plan.code);
  const addonSource = currentPlan ?? list.find((p) => p.addons.length) ?? list[0];
  const currentCode = subscribed || pending ? current?.plan.code : undefined;
  const busy = changePlan.isPending || reactivate.isPending || cancelScheduled.isPending;
  const action = (plan: PlanCardData) => {
    if (!canManage) return null;
    if (!view)
      return (
        <Button block disabled>
          Assinatura indisponível
        </Button>
      );
    if (busy)
      return (
        <Button block disabled>
          Alteração em andamento
        </Button>
      );
    if (!priceView(plan, cycle).available)
      return (
        <Button block disabled>
          Indisponível neste período
        </Button>
      );
    if (currentCode === plan.code && current?.cycle === cycle)
      return pending ? (
        <Button block asChild>
          <Link to={`/app/plan/checkout?plan=${encodeURIComponent(plan.code)}&cycle=${cycle}`}>
            Concluir pagamento
          </Link>
        </Button>
      ) : (
        // O selo no alto do card já diz que é o plano contratado (09/12/2026): aqui fica a ação útil, as faturas.
        <Button block variant="outline" asChild>
          <a href="#plan-invoices">Ver faturas</a>
        </Button>
      );
    if (pending)
      return (
        <Button block variant="outline" onClick={() => setAbandon({ next: plan })}>
          Trocar para este plano
        </Button>
      );
    if (
      subscribed &&
      (current?.isComplimentary || current?.asaasSubscriptionId || priceView(plan, cycle).total === 0)
    ) {
      const next = priceView(plan, cycle);
      const limits = me.plan?.limits;
      // Upgrade só quando o plano custa mais e não reduz nenhum limite; caso contrário é apenas uma mudança.
      const upgrade =
        Number(current.monthlyValue ?? 0) < next.perMonth &&
        (!limits ||
          (plan.maxUsers >= limits.maxUsers &&
            plan.monitoredLawsuits >= limits.monitoredLawsuits &&
            plan.publicationNames >= limits.publicationNames));
      return (
        <Button block variant="outline" onClick={() => setReview(plan)}>
          {current.plan.code === plan.code
            ? `Mudar para ${CYCLE_LABEL[cycle].toLowerCase()}`
            : upgrade
              ? `Fazer upgrade para ${plan.name}`
              : `Mudar para ${plan.name}`}
        </Button>
      );
    }
    return (
      <Button block variant="outline" asChild>
        <Link to={`/app/plan/checkout?plan=${encodeURIComponent(plan.code)}&cycle=${cycle}`}>Contratar</Link>
      </Button>
    );
  };
  // A busca acha pelo que a linha mostra: "1.428,00", "10/01/2027", "Vencida", "Boleto".
  const plain = (text: string) => normalizeOption(text).replace(/\s+/g, ' ');
  const shownText = (invoice: PlanInvoice) =>
    plain(
      [
        invoice.description ?? INVOICE_KIND_LABEL[invoice.kind],
        date(invoice.dueDate),
        money(invoice.value),
        invoice.value,
        INVOICE_STATUS_LABEL[invoice.status],
        invoiceBillingTypeLabel(invoice.billingType, current?.billingType),
        date(invoice.paidAt),
      ].join(' '),
    );
  const rows = (invoices.data ?? []).filter(
    (invoice) =>
      (invoiceFilter === 'ALL' ||
        ((invoiceFilter === 'OPEN' ? INVOICE_OPEN : INVOICE_PAID) as readonly string[]).includes(
          invoice.status,
        )) &&
      shownText(invoice).includes(plain(search)),
  );
  const monitored = me.plan?.usage.monitoredLawsuits ?? 0;
  const monitoredLimit = me.plan?.limits.monitoredLawsuits ?? 0;
  const suspended = me.plan?.usage.suspendedMonitorings ?? 0;
  // Uso de monitoramento só aparece (dentro de "Sua assinatura") quando passa de 80% do limite.
  const showUsage = monitoredLimit > 0 && monitored / monitoredLimit >= 0.8;
  return (
    <div className="w-full space-y-7">
      <AdminTabs active="plan" />
      <PageHeader title="Escolha o seu plano" />
      {view?.mode === 'SIMULATED' && (
        <Banner tone="info" title="Ambiente de demonstração">
          As contratações neste ambiente são simuladas e não realizam cobranças reais.
        </Banner>
      )}
      {view?.mode === 'SANDBOX' && (
        <Banner tone="info" title="Ambiente sandbox">
          As contratações neste ambiente não realizam cobranças reais.
        </Banner>
      )}
      {me.tenant?.status === 'TRIAL' && (
        <Banner
          tone={me.tenant.readOnly ? 'danger' : 'info'}
          title={
            me.tenant.readOnly
              ? 'Seu período de teste terminou'
              : `Você está testando o plano ${me.plan?.limits.planName ?? current?.plan.name ?? ''}`
          }
          action={
            canManage && current?.status === 'TRIAL' && !current.isComplimentary && !current.cancelAt ? (
              // Vermelho de ação destrutiva (09/12/2026; antes, contornado), como o "Limpar toda a conta".
              <Button variant="destructive" size="sm" onClick={() => setCancelOpen(true)}>
                Cancelar teste
              </Button>
            ) : undefined
          }
        >
          {me.tenant.readOnly
            ? 'Os administradores estão em modo somente leitura, e a equipe e os clientes do portal estão sem acesso. Contrate um plano para voltar a usar todos os recursos.'
            : `${me.tenant.trialDaysLeft === 1 ? 'Resta' : 'Restam'} ${plural(me.tenant.trialDaysLeft ?? 0, 'dia', 'dias')} de teste. Contrate um plano para continuar usando o Orvya sem interrupções.`}
        </Banner>
      )}
      {view?.overdueInvoice && (
        <Banner
          tone="warning"
          title={`Há uma fatura vencida desde ${date(view.overdueInvoice.dueDate)} (${money(view.overdueInvoice.value)})`}
          action={
            view.cardInApp ? (
              <Button size="sm" onClick={() => openPay(view.overdueInvoice!)}>
                Pagar agora
              </Button>
            ) : view.overdueInvoice.invoiceUrl ? (
              <Button
                size="sm"
                onClick={() => window.open(view.overdueInvoice!.invoiceUrl!, '_blank', 'noopener,noreferrer')}
              >
                Pagar agora
              </Button>
            ) : undefined
          }
        >
          Regularize o pagamento para manter o acesso aos recursos do escritório.
        </Banner>
      )}
      {!canManage && (
        <Banner tone="gray">
          Fale com o administrador do escritório para contratar ou gerenciar a assinatura.
        </Banner>
      )}
      {canManage &&
        (sub.isError && !view ? (
          <ErrorCard error={sub.error} onRetry={sub.refetch} />
        ) : sub.isLoading ? (
          <Card>
            <Skeleton count={3} />
          </Card>
        ) : (
          current &&
          (current.status !== 'TRIAL' || current.cancelAt || current.pendingPlan || current.pendingCycle) && (
            <Card
              title="Sua assinatura"
              icon={<Icon name="stars" />}
              action={<StatusBadge kind="subscription" status={current.status} />}
            >
              <div className="grid gap-5 border-b pb-5 sm:grid-cols-3">
                <div>
                  <p className="text-xs text-muted-foreground">
                    Plano {CYCLE_LABEL[current.cycle].toLowerCase()}
                  </p>
                  <p className="mt-1 text-xl font-semibold">{current.plan.name}</p>
                  {current.isComplimentary && (
                    <p className="mt-1 text-xs text-muted-foreground">Assinatura de cortesia</p>
                  )}
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">
                    Valor por {current.cycle === 'YEARLY' ? 'ano' : 'mês'}
                  </p>
                  <p className="mt-1 text-xl font-semibold tabular-nums">
                    {current.isComplimentary ? 'Sem cobrança' : money(current.value)}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {!current.billingType
                      ? 'Forma de pagamento não definida'
                      : BILLING_TYPE_LABEL[planBillingType(current.billingType)]}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">
                    {current.cancelAt
                      ? 'Acesso termina em'
                      : current.status === 'TRIAL'
                        ? 'Fim do teste'
                        : current.status === 'CANCELED'
                          ? 'Cancelada em'
                          : 'Próxima renovação'}
                  </p>
                  <p className="mt-1 text-xl font-semibold">
                    {pending && !current.cancelAt
                      ? 'Após pagamento'
                      : date(
                          current.cancelAt ??
                            (current.status === 'TRIAL'
                              ? view?.tenant.trialEndsAt
                              : current.status === 'CANCELED'
                                ? current.canceledAt
                                : current.currentPeriodEnd),
                        ) || 'A definir'}
                  </p>
                  {current.currentPeriodStart && !pending && (
                    <p className="mt-1 text-xs text-muted-foreground">
                      {periodAhead(current.currentPeriodStart) ? 'Período já pago' : 'Período'}:{' '}
                      {date(current.currentPeriodStart)} a {date(current.currentPeriodEnd)}
                    </p>
                  )}
                </div>
              </div>
              {showUsage && (
                <p className="mt-4 text-sm text-muted-foreground tabular-nums">
                  {monitored.toLocaleString('pt-BR')} de{' '}
                  {plural(monitoredLimit, 'processo monitorado', 'processos monitorados')}
                  {suspended > 0 ? ` · ${plural(suspended, 'suspenso', 'suspensos')}` : ''} ·{' '}
                  {plural(Math.max(0, monitoredLimit - monitored), 'vaga disponível', 'vagas disponíveis')}
                </p>
              )}
              {pending && (
                <div className="mt-5">
                  <Banner
                    tone="info"
                    title="Falta concluir o pagamento"
                    action={
                      <Button size="sm" asChild>
                        <Link
                          to={`/app/plan/checkout?plan=${encodeURIComponent(current.plan.code)}&cycle=${current.cycle}`}
                        >
                          Pagar agora
                        </Link>
                      </Button>
                    }
                  >
                    {view?.openInvoice
                      ? 'A contratação foi registrada. Pague a primeira fatura com PIX, boleto ou cartão para ativar o plano.'
                      : 'A primeira fatura está sendo preparada. O status é atualizado automaticamente.'}
                  </Banner>
                </div>
              )}
              {current.cancelAt && current.status !== 'CANCELED' && (
                <div className="mt-5">
                  <Banner tone="warning" title="Cancelamento agendado">
                    O acesso termina {accessEnd(current.cancelAt)}.{' '}
                    {current.status === 'TRIAL'
                      ? 'Reative o teste antes disso para continuar usando o Orvya.'
                      : 'Reative a assinatura antes disso para manter a recorrência.'}
                  </Banner>
                </div>
              )}
              {(current.pendingPlan || current.pendingCycle) && (
                <div className="mt-5">
                  <Banner
                    tone="info"
                    title="Mudança agendada"
                    action={
                      <Button
                        variant="outline"
                        size="sm"
                        loading={cancelScheduled.isPending}
                        disabled={busy && !cancelScheduled.isPending}
                        onClick={() => {
                          void singleFlight(() => cancelScheduled.mutateAsync().catch(() => undefined));
                        }}
                      >
                        Cancelar mudança
                      </Button>
                    }
                  >
                    {current.pendingPlan?.name ?? current.plan.name} ·{' '}
                    {CYCLE_LABEL[current.pendingCycle ?? current.cycle]} a partir de{' '}
                    {date(current.pendingChangeAt)}.
                  </Banner>
                </div>
              )}
              <div className="mt-5 flex flex-wrap items-center gap-3">
                {view?.openInvoice && (
                  <InvoicePayment
                    invoice={view.openInvoice}
                    preferred={current?.billingType}
                    onPix={openPix}
                    onPay={view.cardInApp ? openPay : undefined}
                  />
                )}
                {subscribed && !current.isComplimentary && (
                  <Button
                    variant="outline"
                    icon={<Icon name="credit-card" />}
                    disabled={busy}
                    onClick={() => setPaymentOpen(true)}
                  >
                    Alterar forma de pagamento
                  </Button>
                )}
                <div className="ml-auto flex flex-wrap gap-2">
                  {current.cancelAt && current.status !== 'CANCELED' ? (
                    <Button
                      loading={reactivate.isPending}
                      disabled={busy && !reactivate.isPending}
                      onClick={() => {
                        void singleFlight(() => reactivate.mutateAsync().catch(() => undefined));
                      }}
                    >
                      {current.status === 'TRIAL' ? 'Reativar teste' : 'Reativar assinatura'}
                    </Button>
                  ) : pending ? (
                    <Button variant="ghost" disabled={busy} onClick={() => setAbandon({})}>
                      Desistir da contratação
                    </Button>
                  ) : (
                    ['ACTIVE', 'PAST_DUE', 'SUSPENDED', 'TRIAL'].includes(current.status) &&
                    !current.isComplimentary && (
                      <Button variant="ghost" disabled={busy} onClick={() => setCancelOpen(true)}>
                        {current.status === 'TRIAL' ? 'Cancelar teste' : 'Cancelar assinatura'}
                      </Button>
                    )
                  )}
                </div>
              </div>
            </Card>
          )
        ))}
      <section aria-labelledby="available-plans" className="space-y-6">
        <div className="flex flex-col items-start gap-3">
          <h2 id="available-plans" className="m-0 text-lg">
            Um plano para cada fase do escritório
          </h2>
          <Segmented<Cycle>
            emphasis
            ariaLabel="Ciclo de cobrança"
            value={cycle}
            onChange={(value) =>
              setParams(
                (prev) => {
                  prev.set('cycle', value);
                  return prev;
                },
                { replace: true },
              )
            }
            options={[
              { value: 'YEARLY', label: cycleLabel('YEARLY', 'Anual') },
              { value: 'MONTHLY', label: cycleLabel('MONTHLY', 'Mensal') },
            ]}
          />
        </div>
        {plans.isLoading ? (
          <div className={planCardsGrid}>
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} height={420} />
            ))}
          </div>
        ) : plans.isError && !plans.data ? (
          <ErrorCard
            error={plans.error}
            onRetry={plans.refetch}
            title="Não foi possível carregar os planos."
          />
        ) : list.length === 0 ? (
          <EmptyState compact illustration="plans" title="Nenhum plano disponível no momento" />
        ) : (
          <PlanCards
            plans={list}
            cycle={cycle}
            // Contratação sem pagamento ainda não é o plano atual.
            currentCode={subscribed ? currentCode : undefined}
            currentCycle={current?.cycle}
            renderAction={action}
          />
        )}
      </section>
      {addonSource && addonSource.addons.length > 0 && (
        <Section title="Complementos para o seu plano">
          <AddonsSection source={addonSource} />
        </Section>
      )}
      {canManage && (
        <section id="plan-invoices" aria-labelledby="invoice-title" className="scroll-mt-6 space-y-4">
          <h2 id="invoice-title" className="text-lg">
            Faturas e pagamentos
          </h2>
          <div>
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
              <Segmented
                ariaLabel="Filtrar faturas"
                value={invoiceFilter}
                onChange={setInvoiceFilter}
                options={[
                  { value: 'ALL', label: 'Todas' },
                  { value: 'OPEN', label: 'Em aberto' },
                  { value: 'PAID', label: 'Pagas' },
                ]}
              />
              <SearchBox inputLabel="Buscar faturas" value={search} onChange={(value) => setSearch(value)} />
            </div>
            {invoices.isError && !invoices.data ? (
              <ErrorCard error={invoices.error} onRetry={invoices.refetch} />
            ) : invoices.isLoading ? (
              <Skeleton count={3} />
            ) : (
              <Table<PlanInvoice>
                caption="Faturas da assinatura"
                actionsVisibility="always"
                rowKey={(r) => r.id}
                rows={rows}
                empty={
                  <EmptyState
                    compact
                    illustration="invoice"
                    title={
                      invoices.data?.length
                        ? 'Nenhuma fatura corresponde aos filtros.'
                        : 'Você ainda não tem faturas.'
                    }
                    description={
                      invoices.data?.length ? 'Ajuste a busca ou escolha outro status.' : undefined
                    }
                  />
                }
                columns={[
                  {
                    key: 'due',
                    header: 'Vencimento',
                    width: COLUMN_WIDTH.date,
                    render: (r) => (
                      <span className={r.status === 'OVERDUE' ? 'font-normal text-destructive' : ''}>
                        {date(r.dueDate)}
                      </span>
                    ),
                  },
                  {
                    key: 'desc',
                    header: 'Descrição',
                    render: (r) => (
                      <div className="max-w-80">
                        <span className="list-title">
                          {r.description ?? INVOICE_KIND_LABEL[r.kind] ?? r.kind}
                        </span>
                        {r.failureReason && (
                          <p className="mt-1 text-xs text-destructive">{r.failureReason}</p>
                        )}
                        {r.simulated && (
                          <p className="mt-1 text-xs text-muted-foreground">Cobrança simulada</p>
                        )}
                      </div>
                    ),
                  },
                  {
                    key: 'value',
                    header: 'Valor',
                    width: COLUMN_WIDTH.money,
                    align: 'right',
                    // Valor da fatura em 400, como a coluna Valor das outras tabelas (o 600 fica com os totais).
                    render: (r) => <span className="tabular-nums whitespace-nowrap">{money(r.value)}</span>,
                  },
                  {
                    key: 'status',
                    header: 'Status',
                    width: COLUMN_WIDTH.status,
                    render: (r) => <StatusBadge kind="invoice" status={r.status} />,
                  },
                  {
                    key: 'type',
                    header: 'Forma',
                    width: COLUMN_WIDTH.short,
                    render: (r) => invoiceBillingTypeLabel(r.billingType, current?.billingType),
                  },
                  {
                    key: 'paid',
                    header: 'Pago em',
                    width: COLUMN_WIDTH.date,
                    render: (r) => <span className="whitespace-nowrap">{date(r.paidAt) || '—'}</span>,
                  },
                ]}
                actions={(r) => (
                  <InvoicePayment
                    compact
                    invoice={r}
                    preferred={current?.billingType}
                    onPix={openPix}
                    onPay={view?.cardInApp ? openPay : undefined}
                  />
                )}
              />
            )}
          </div>
        </section>
      )}
      {review && (
        <ChangeReview
          plan={review}
          cycle={cycle}
          pending={changePlan.isPending}
          onClose={() => setReview(null)}
          onConfirm={(quoteToken) => {
            void singleFlight(() =>
              changePlan.mutateAsync({ planCode: review.code, cycle, quoteToken }).catch(() => undefined),
            );
          }}
        />
      )}
      {paymentOpen && current && (
        <PaymentMethodModal
          current={current}
          cardInApp={!!view?.cardInApp}
          onClose={() => setPaymentOpen(false)}
          onDone={invalidate}
          onFailed={invalidate}
        />
      )}
      {cancelOpen && view && current && (
        <CancelModal
          view={view}
          onClose={() => setCancelOpen(false)}
          onDone={() => {
            setCancelOpen(false);
            invalidate();
          }}
          onFailed={invalidate}
        />
      )}
      {pixFor && <PixModal invoiceId={pixFor} invoice={live(pixFor)} onClose={() => setPixFor(null)} />}
      {payFor && (
        <InvoicePayModal
          invoice={live(payFor.id) ?? payFor}
          preferred={current?.billingType}
          cardInApp={!!view?.cardInApp}
          holder={{
            document: current?.billingCustomer?.cpfCnpj ?? view?.tenant.document ?? '',
            phone: current?.billingCustomer?.phone ?? '',
            postalCode: current?.billingCustomer?.postalCode ?? '',
            addressNumber: current?.billingCustomer?.addressNumber ?? '',
          }}
          email={current?.billingCustomer?.email ?? view?.tenant.email}
          onClose={() => setPayFor(null)}
        />
      )}
      {abandon && current && (
        <AbandonCheckoutModal
          planName={current.plan.name}
          switching={!!abandon.next}
          onClose={() => setAbandon(null)}
          onDone={() => {
            const next = abandon.next;
            setAbandon(null);
            if (next) navigate(`/app/plan/checkout?plan=${encodeURIComponent(next.code)}&cycle=${cycle}`);
          }}
        />
      )}
    </div>
  );
}

function AddonsSection({ source }: { source: PlanCardData }) {
  const addons = source.addons;
  return (
    <div className={planCardsGrid}>
      {addons.map((addon) => (
        <Card
          key={addon.type}
          title={ADDON_LABEL[addon.type] ?? addon.type}
          icon={<Icon name={addon.type === 'EXTRA_USER' ? 'user-plus' : 'box'} />}
          meta={`Para o plano ${source.name}`}
          className="h-full"
        >
          <p className={planPrice}>
            {formatBRL(addon.unitPrice)}
            <small>/unidade/mês</small>
          </p>
          <p className="mt-3 text-sm text-muted-foreground">
            {addon.included > 0 ? `${plural(addon.included, 'incluído', 'incluídos')}. ` : ''}Até{' '}
            {addon.maxQuantity.toLocaleString('pt-BR')} por escritório.
          </p>
          <p className="mt-3 border-t pt-3 text-xs text-muted-foreground">
            Para contratar complementos, fale com o suporte.
          </p>
        </Card>
      ))}
    </div>
  );
}

function PaymentMethodModal({
  current,
  cardInApp,
  onClose,
  onDone,
  onFailed,
}: {
  current: NonNullable<SubscriptionView['subscription']>;
  cardInApp: boolean;
  onClose: () => void;
  onDone: () => void;
  onFailed: () => void;
}) {
  const [value, setValue] = useState<BillingType>(planBillingType(current.billingType));
  const toast = useToast();
  const singleFlight = useSingleFlight();
  const mutation = useMutation({
    mutationFn: () => api.post('/subscription/billing-type', { billingType: value }),
    onMutate: () => toast.loading('Alterando forma de pagamento…'),
    onSuccess: (_r, _v, id) => {
      editor.commit();
      onDone();
      onClose();
      toast.success('Forma de pagamento alterada. Válida para cobranças pendentes e próximas.', { id });
    },
    onError: (error, _v, id) => {
      toast.error(errorMessage(error), { id });
      onFailed();
    },
  });
  const editor = useEditorGuard(value, mutation.isPending);
  return (
    <Modal
      open
      title="Alterar forma de pagamento"
      onClose={() => editor.close(onClose)}
      footer={
        <ModalActions
          onCancel={() => editor.close(onClose)}
          cancelLabel="Voltar"
          cancelDisabled={mutation.isPending}
          confirmLabel="Salvar forma de pagamento"
          onConfirm={() => {
            void singleFlight(() => mutation.mutateAsync().catch(() => undefined));
          }}
          loading={mutation.isPending}
          disabled={value === current.billingType}
        />
      }
    >
      <div className="space-y-5">
        <PaymentMethods value={value} onChange={setValue} disabled={mutation.isPending} />
        <Banner tone="info">
          {cardInApp
            ? 'A nova forma será aplicada às faturas pendentes e às próximas cobranças. Com cartão, você paga cada fatura aqui no Orvya: os dados seguem direto para o Asaas e não ficam guardados.'
            : 'A nova forma será aplicada às faturas pendentes e às próximas cobranças. Para informar ou atualizar dados de cartão, abra a fatura no ambiente seguro do Asaas.'}
        </Banner>
      </div>
    </Modal>
  );
}

function CancelModal({
  view,
  onClose,
  onDone,
  onFailed,
}: {
  view: SubscriptionView;
  onClose: () => void;
  onDone: () => void;
  onFailed: () => void;
}) {
  const toast = useToast();
  const singleFlight = useSingleFlight();
  const [reason, setReason] = useState('');
  const [detail, setDetail] = useState('');
  const trial = view.subscription?.status === 'TRIAL';
  const label = trial ? 'Cancelar teste' : 'Cancelar assinatura';
  const end = cancelEnd(view);
  const m = useMutation({
    mutationFn: () =>
      api.post<{ status: string; cancelAt: string | null }>('/subscription/cancel', {
        reason,
        detail: detail || null,
      }),
    onMutate: () => toast.loading(trial ? 'Cancelando teste…' : 'Cancelando assinatura…'),
    onSuccess: (response, _v, id) => {
      toast.success(
        response.status === 'CANCELED'
          ? trial
            ? 'Teste cancelado.'
            : 'Assinatura cancelada.'
          : `Cancelamento agendado para ${date(response.cancelAt)}.`,
        { id },
      );
      editor.commit();
      onDone();
    },
    onError: (e, _v, id) => {
      toast.error(errorMessage(e), { id });
      onFailed();
    },
  });
  const editor = useEditorGuard({ reason, detail }, m.isPending);
  const requestClose = () => editor.close(onClose);
  return (
    <Modal
      open
      onClose={requestClose}
      title={`${label}?`}
      accent="var(--destructive)"
      footer={
        <ModalActions
          onCancel={requestClose}
          cancelLabel="Voltar"
          cancelDisabled={m.isPending}
          confirmLabel={label}
          onConfirm={() => {
            void singleFlight(() => m.mutateAsync().catch(() => undefined));
          }}
          loading={m.isPending}
          disabled={!reason.trim()}
          danger
        />
      }
    >
      <div className="stack-sm">
        <p style={{ margin: 0 }}>
          {end
            ? `${view.tenant.readOnly ? 'O período contratado' : 'O acesso continua normal e'} termina ${accessEnd(end)}. Depois disso, os administradores ficam em modo somente leitura, e a equipe e os clientes do portal perdem o acesso. Você pode reativar antes disso.`
            : `${trial ? 'O período de teste já terminou: o teste é encerrado agora' : 'O período pago já terminou: a assinatura é encerrada agora'}. Os administradores ficam em modo somente leitura, e a equipe e os clientes do portal ficam sem acesso. Não dá para desfazer: para voltar a usar todos os recursos, contrate um plano.${view.overdueInvoice ? ' Faturas já vencidas continuam em aberto.' : ''}`}
        </p>
        <Field label="Motivo" required>
          <Select
            disabled={m.isPending}
            aria-label="Motivo"
            placeholder="Selecione"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            options={CANCEL_REASONS}
          />
        </Field>
        <Field label="Detalhes" counter={{ value: detail.length, max: 1000 }}>
          <Textarea
            disabled={m.isPending}
            aria-label="Detalhes"
            value={detail}
            maxLength={1000}
            onChange={(e) => setDetail(e.target.value)}
          />
        </Field>
      </div>
    </Modal>
  );
}

function ChangeReview({
  plan,
  cycle,
  pending,
  onClose,
  onConfirm,
}: {
  plan: PlanCardData;
  cycle: Cycle;
  pending: boolean;
  onClose: () => void;
  onConfirm: (token: string) => void;
}) {
  const preview = useQuery({
    queryKey: ['subscription', 'preview', plan.code, cycle],
    queryFn: () =>
      api.post<PlanChangePreview>('/subscription/change-plan/preview', { planCode: plan.code, cycle }),
    retry: false,
    staleTime: 0,
  });
  const editor = useEditorGuard({}, pending);
  return (
    <Modal
      open
      title={`Mudar para o plano ${plan.name}`}
      onClose={() => editor.close(onClose)}
      footer={
        <ModalActions
          onCancel={() => editor.close(onClose)}
          confirmLabel="Confirmar mudança"
          onConfirm={() => preview.data && onConfirm(preview.data.quoteToken)}
          loading={pending}
          disabled={!preview.data || preview.isFetching || preview.isError}
        />
      }
    >
      {preview.isError ? (
        <ErrorCard error={preview.error} onRetry={preview.refetch} />
      ) : !preview.data || preview.isFetching ? (
        <Skeleton count={4} />
      ) : (
        <PlanChangeSummary quote={preview.data} />
      )}
    </Modal>
  );
}
