import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { BackLink, Banner, Button, Card, EmptyState, Icon, PageHeader, RadioGroup, Skeleton, useToast } from '@orvya/ui';
import type { BillingType } from '@orvya/shared';
import { ErrorCard } from '@/components/ErrorCard';
import { api, ApiError, errorMessage } from '@/lib/api';
import { date, money } from '@/lib/format';
import { CardPaymentPanel } from '@/modules/plan/components/CardPayment';
import { BoletoPanel, invoiceMethods, PixPanel } from '@/modules/plan/components/InvoicePayment';
import { PaymentMethods } from '@/modules/plan/components/PaymentMethods';
import { useSubscription, type PlanInvoice } from '@/modules/plan/shared';
import { AI_CREDITS_KEY, type AiCreditsSummary, credits, unitPrice, useAiCredits, useAiCreditsEnabled } from './api';

const TAB = '/app/config/ai-credits';
const ACTIVATION = 'os créditos entram no saldo automaticamente em seguida';

/**
 * Compra de créditos de IA no formato do checkout do plano (desde 28/11/2026): numa página só, o pacote e a forma de
 * pagamento à esquerda e o resumo do pedido à direita. "Gerar cobrança" cria o pedido (fatura que aceita cartão, Pix e
 * boleto) e o pagamento acontece ali mesmo, com os mesmos painéis do checkout do plano. `?pacote=` traz o pacote
 * escolhido na aba e `?pedido=` retoma um pedido aguardando pagamento.
 */
export default function AiCreditsCheckoutPage() {
  const enabled = useAiCreditsEnabled();
  const q = useAiCredits(enabled);
  const s = q.data;
  let body;
  if (!enabled || (s && !s.active))
    body = <EmptyState illustration="plans" title="Créditos de IA indisponíveis" description="A cobrança por créditos de IA não está ativa para este escritório." />;
  else if (q.isError) body = <ErrorCard error={q.error} onRetry={() => q.refetch()} />;
  else if (!s)
    body = (
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <Skeleton height={420} />
        <Skeleton height={320} />
      </div>
    );
  else if (!s.canBuy) body = <Banner tone="gray">Somente quem gere o plano do escritório pode comprar créditos de IA.</Banner>;
  else if (!s.packs?.some((p) => p.active !== false) && !s.openPurchases?.length)
    body = <Banner tone="gray">Nenhum pacote de créditos está à venda no momento.</Banner>;
  else body = <Checkout s={s} />;
  return (
    <div className="mx-auto w-full max-w-6xl">
      <PageHeader title="Comprar créditos de IA" back={<BackLink to={TAB} label="Créditos de IA" />} />
      {body}
    </div>
  );
}

function Checkout({ s }: { s: AiCreditsSummary }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const sub = useSubscription(true);
  const view = sub.data;
  const cardInApp = view?.cardInApp ?? true;
  const bc = view?.subscription?.billingCustomer;
  const packs = (s.packs ?? []).filter((p) => p.active !== false);
  const [invoice, setInvoice] = useState<PlanInvoice | null>(() => s.openPurchases?.find((i) => i.id === params.get('pedido')) ?? null);
  const [packId, setPackId] = useState(() => {
    const wanted = params.get('pacote');
    return packs.find((p) => p.id === wanted)?.id ?? packs[0]?.id ?? '';
  });
  const methods: BillingType[] = invoice ? invoiceMethods(invoice, cardInApp) : cardInApp ? ['CREDIT_CARD', 'PIX', 'BOLETO'] : ['PIX', 'BOLETO'];
  const [method, setMethod] = useState<BillingType>(methods[0] ?? 'PIX');
  const pack = packs.find((p) => p.id === packId);
  const validity = s.packValidityMonths ?? 12;
  const [billingIssue, setBillingIssue] = useState<string | null>(null);
  const buy = useMutation({
    mutationFn: (id: string) => api.post<{ invoice: PlanInvoice; summary: AiCreditsSummary }>('/office/ai-credits/purchase', { packId: id }),
    onSuccess: (r) => {
      qc.setQueryData(AI_CREDITS_KEY, r.summary);
      void qc.invalidateQueries({ queryKey: ['subscription', 'invoices'] });
      setBillingIssue(null);
      setInvoice(r.invoice);
      const next = new URLSearchParams(params);
      next.delete('pacote');
      next.set('pedido', r.invoice.id);
      setParams(next, { replace: true });
    },
    onError: (e) => {
      // Sem CPF ou CNPJ de cobrança, o pedido não sai: o aviso leva aos dados do escritório.
      if (e instanceof ApiError && e.code === 'AI_CREDITS_BILLING_DATA') setBillingIssue(errorMessage(e));
      else toast.error(errorMessage(e));
    },
  });
  const total = invoice ? invoice.value : pack?.price;
  const otherOpen = (s.openPurchases ?? []).filter((i) => i.id !== invoice?.id);

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
      <div className="flex min-w-0 flex-col gap-5">
        {billingIssue && (
          <Banner tone="warning" title="Complete os dados de cobrança" action={<Button asChild variant="outline"><Link to="/app/config/office">Dados do escritório</Link></Button>}>
            {billingIssue}
          </Banner>
        )}
        {!invoice && otherOpen.length > 0 && (
          <Banner tone="info" title="Há pedidos aguardando pagamento">
            {otherOpen.map((i) => (
              <span key={i.id} className="block">
                {i.description} · {money(i.value)} ·{' '}
                <Link className="text-primary-text hover:underline" to={`?pedido=${i.id}`} onClick={() => { setInvoice(i); setMethod(invoiceMethods(i, cardInApp)[0] ?? 'PIX'); }}>
                  pagar este pedido
                </Link>
              </span>
            ))}
          </Banner>
        )}
        <Card title={<><Icon name="sparkles" gradient="ai" aria-hidden />{invoice ? 'Pacote escolhido' : '1. Escolha o pacote'}</>}>
          {invoice ? (
            <p className="m-0 text-sm">{invoice.description ?? 'Pacote de créditos de IA'}</p>
          ) : (
            <RadioGroup
              variant="cards"
              ariaLabel="Pacote de créditos"
              value={packId}
              onChange={setPackId}
              disabled={buy.isPending}
              options={packs.map((p) => ({
                value: p.id,
                label: credits(p.credits),
                description: `${money(p.price)} · ${unitPrice(p)}`,
                icon: <Icon name="sparkles" size="md" gradient="ai" />,
              }))}
            />
          )}
        </Card>
        <Card title={invoice ? 'Pagamento' : '2. Forma de pagamento'}>
          <div className="space-y-5">
            {methods.length > 1 && <PaymentMethods value={method} onChange={setMethod} options={methods} disabled={buy.isPending} />}
            {!invoice && (
              <p className="m-0 text-sm text-muted-foreground">
                Gere a cobrança no resumo ao lado para pagar aqui mesmo{method === 'CREDIT_CARD' ? ', com o cartão' : method === 'PIX' ? ', com o Pix' : ', com o boleto'}.
              </p>
            )}
            {invoice && invoice.status === 'AWAITING_RISK_ANALYSIS' && (
              <Banner tone="info" title="Pagamento em análise">O provedor está analisando o pagamento. Assim que for aprovado, os créditos entram no saldo.</Banner>
            )}
            {invoice && invoice.status !== 'AWAITING_RISK_ANALYSIS' && (
              <>
                {method === 'CREDIT_CARD' && (
                  <CardPaymentPanel
                    invoice={invoice}
                    holder={{ document: bc?.cpfCnpj ?? view?.tenant.document ?? '', phone: bc?.phone ?? '', postalCode: bc?.postalCode ?? '', addressNumber: bc?.addressNumber ?? '' }}
                    email={bc?.email ?? view?.tenant.email}
                    onPaid={() => void qc.invalidateQueries({ queryKey: AI_CREDITS_KEY })}
                  />
                )}
                {method === 'PIX' && <PixPanel invoiceId={invoice.id} />}
                {method === 'BOLETO' && <BoletoPanel invoice={invoice} activation={ACTIVATION} />}
              </>
            )}
          </div>
        </Card>
      </div>

      <aside className="lg:sticky lg:top-4">
        <div className="ai-outline rounded-lg bg-card p-5">
          <h2 className="m-0 flex items-center gap-2 text-base font-medium">
            <Icon name="sparkles" gradient="ai" aria-hidden />
            Resumo do pedido
          </h2>
          <dl className="mt-4 mb-0 space-y-3 text-sm">
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">Pacote</dt>
              <dd className="m-0 text-right">{invoice ? invoice.description ?? 'Créditos de IA' : pack ? credits(pack.credits) : '—'}</dd>
            </div>
            {!invoice && pack && (
              <div className="flex justify-between gap-3">
                <dt className="text-muted-foreground">Preço por crédito</dt>
                <dd className="m-0 text-right">{unitPrice(pack).replace(' por crédito', '')}</dd>
              </div>
            )}
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">Validade</dt>
              <dd className="m-0 text-right">{validity} meses após o pagamento</dd>
            </div>
            {invoice && (
              <div className="flex justify-between gap-3">
                <dt className="text-muted-foreground">Vencimento</dt>
                <dd className="m-0 text-right">{date(invoice.dueDate)}</dd>
              </div>
            )}
            <div className="flex items-baseline justify-between gap-3 border-t border-border pt-3">
              <dt className="font-medium">Total</dt>
              <dd className="m-0 text-xl font-medium">{total ? money(total) : '—'}</dd>
            </div>
          </dl>
          {!invoice ? (
            <Button className="mt-5 w-full" loading={buy.isPending} disabled={!pack} onClick={() => pack && buy.mutate(pack.id)}>
              Gerar cobrança
            </Button>
          ) : (
            <Button asChild variant="outline" className="mt-5 w-full">
              <Link to={TAB}>Voltar para Créditos de IA</Link>
            </Button>
          )}
          <p className="mt-4 mb-0 text-xs leading-5 text-muted-foreground">
            Os créditos entram no saldo assim que o pagamento é confirmado e só são usados depois da franquia do mês. Sem
            pagamento até o vencimento, o pedido é cancelado.
          </p>
        </div>
      </aside>
    </div>
  );
}
