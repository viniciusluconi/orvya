import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Badge, Banner, Button, Card, DescriptionList, Disclosure, Skeleton, Table, useConfirm, useToast } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { api, errorMessage } from '@/lib/api';
import { date, dateTime, money } from '@/lib/format';
import { InvoicePayModal } from '@/modules/plan/components/InvoicePayment';
import type { PlanInvoice } from '@/modules/plan/shared';
import { useSubscription } from '@/modules/plan/shared';
import { AI_CREDITS_KEY, type AiCreditMovement, type AiCreditPack, type AiCreditsSummary, costText, credits, useAiCredits, useAiCreditsEnabled } from './api';

const MOVEMENT_LABEL: Record<AiCreditMovement['kind'], string> = {
  GRANT: 'Crédito', DEBIT: 'Uso', REFUND: 'Devolução', EXPIRE: 'Vencimento', REVOKE: 'Estorno',
};

/**
 * Configurações › Escritório › Créditos de IA (docs/modulos/creditos-ia.md): o saldo, de onde vêm os créditos e quando
 * vencem, quanto cada tarefa usa, o extrato e, para quem gere o plano, a compra de pacotes paga por Pix, boleto ou
 * cartão no próprio Orvya. Só com `features.aiCredits`.
 */
export function OfficeAiCreditsCard() {
  return useAiCreditsEnabled() ? <OfficeAiCreditsBody /> : null;
}

function OfficeAiCreditsBody() {
  const q = useAiCredits();
  const s = q.data;
  if (q.isError) return <Card title="Créditos de IA"><ErrorCard error={q.error} onRetry={() => q.refetch()} /></Card>;
  if (!s) return <Card title="Créditos de IA"><Skeleton count={3} /></Card>;
  if (!s.active) return null;
  return <CreditsCard s={s} />;
}

function CreditsCard({ s }: { s: AiCreditsSummary }) {
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const [payFor, setPayFor] = useState<PlanInvoice | null>(null);
  const sub = useSubscription(!!s.canBuy && !!payFor);
  const buy = useMutation({
    mutationFn: (packId: string) => api.post<{ invoice: PlanInvoice; summary: AiCreditsSummary }>('/office/ai-credits/purchase', { packId }),
    onSuccess: (r) => {
      qc.setQueryData(AI_CREDITS_KEY, r.summary);
      void qc.invalidateQueries({ queryKey: ['subscription', 'invoices'] });
      setPayFor(r.invoice);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const order = async (p: AiCreditPack) => {
    const ok = await confirm({
      title: `Comprar ${credits(p.credits)}?`,
      message: `O pedido gera uma cobrança de ${money(p.price)}, paga por Pix, boleto ou cartão. Os créditos entram no saldo assim que o pagamento é confirmado e valem por ${s.packValidityMonths ?? 12} meses. Sem pagamento até o vencimento, o pedido é cancelado.`,
      confirmLabel: 'Gerar cobrança',
    });
    if (ok) buy.mutate(p.id);
  };

  const balance = s.balance ?? 0;
  const view = sub.data;
  const bc = view?.subscription?.billingCustomer;
  return (
    <Card title="Créditos de IA" action={<Badge tone={balance > 0 ? 'primary' : 'warning'}>{credits(balance)}</Badge>}>
      <div className="stack">
        {balance === 0 && (
          <Banner tone="warning" title="O escritório está sem créditos">
            {s.canBuy ? 'Compre um pacote abaixo para continuar usando a análise com IA.' : 'Peça a um administrador para comprar um pacote.'}
            {s.monthly ? ` A franquia do plano renova em ${date(s.renewsAt)}.` : ''}
          </Banner>
        )}
        <DescriptionList
          inline
          divided
          items={[
            ['Saldo', credits(balance)],
            ['Franquia do plano', s.monthly ? `${credits(s.monthly)} por mês${s.planName ? ` (${s.planName})` : ''}, renova em ${date(s.renewsAt)}` : 'Sem franquia mensal'],
            ['Usados neste mês', credits(s.usedThisMonth ?? 0)],
          ]}
        />
        {!!s.buckets?.length && (
          <div className="stack-sm">
            <strong className="text-sm">De onde vêm os créditos</strong>
            <ul className="m-0 list-none space-y-1 p-0 text-sm">
              {s.buckets.map((b) => (
                <li key={b.id} className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span>{b.sourceLabel}{b.note && b.source !== 'PLAN' ? ` · ${b.note}` : ''}</span>
                  <span className="text-muted-foreground">
                    {b.remaining.toLocaleString('pt-BR')} de {credits(b.amount)}{b.expiresAt ? ` · vence em ${dateTime(b.expiresAt)}` : ''}
                  </span>
                </li>
              ))}
            </ul>
            <p className="m-0 text-xs text-muted-foreground">O uso começa pelos créditos que vencem antes. A franquia do mês não acumula.</p>
          </div>
        )}

        {s.canBuy && !!s.openPurchases?.length && (
          <div className="stack-sm">
            <strong className="text-sm">Pedidos aguardando pagamento</strong>
            <ul className="m-0 list-none space-y-2 p-0 text-sm">
              {s.openPurchases.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    {i.description} · {money(i.value)} · vence em {date(i.dueDate)}
                    {i.failureReason && <span className="block text-xs text-muted-foreground">{i.failureReason}</span>}
                  </span>
                  <Button size="sm" variant="outline" onClick={() => setPayFor(i)}>Pagar</Button>
                </li>
              ))}
            </ul>
          </div>
        )}

        {s.canBuy && !!s.packs?.length && (
          <div className="stack-sm">
            <strong className="text-sm">Comprar créditos</strong>
            <div className="flex flex-wrap gap-2">
              {s.packs.map((p) => (
                <Button key={p.id} variant="outline" loading={buy.isPending && buy.variables === p.id} disabled={buy.isPending} onClick={() => void order(p)}>
                  {credits(p.credits)} · {money(p.price)}
                </Button>
              ))}
            </div>
            <p className="m-0 text-xs text-muted-foreground">
              Pague por Pix, boleto ou cartão. Os créditos comprados valem por {s.packValidityMonths ?? 12} meses e só são usados depois da franquia do mês.
            </p>
          </div>
        )}

        {!!s.costs?.length && (
          <Disclosure title="Quanto cada tarefa usa">
            <ul className="m-0 list-none space-y-1 p-0 text-sm">
              {s.costs.map((c) => (
                <li key={c.kind} className="flex flex-wrap justify-between gap-x-3">
                  <span>{c.label}</span>
                  <span className="text-muted-foreground">{costText(c)}</span>
                </li>
              ))}
            </ul>
            <p className="mt-2 mb-0 text-xs text-muted-foreground">
              A análise reaproveitada (o mesmo item, sem mudança) não usa créditos de novo. A que não termina devolve os créditos.
            </p>
          </Disclosure>
        )}

        {!!s.movements?.length && (
          <Disclosure title="Extrato">
            <Table<AiCreditMovement>
              caption="Extrato de créditos de IA"
              rowKey={(m) => m.id}
              rows={s.movements}
              columns={[
                { key: 'when', header: 'Data', render: (m) => dateTime(m.createdAt) },
                {
                  key: 'what',
                  header: 'Lançamento',
                  render: (m) => (
                    <div>
                      <span className="font-semibold">{MOVEMENT_LABEL[m.kind]}{m.taskLabel ? ` · ${m.taskLabel}` : ''}</span>
                      {(m.note && m.kind !== 'DEBIT') || m.userName ? (
                        <span className="block text-xs text-muted-foreground">{[m.kind !== 'DEBIT' ? m.note : null, m.userName].filter(Boolean).join(' · ')}</span>
                      ) : null}
                    </div>
                  ),
                },
                { key: 'amount', header: 'Créditos', render: (m) => <span className={m.amount < 0 ? '' : 'text-success'}>{m.amount > 0 ? `+${m.amount}` : m.amount}</span> },
                { key: 'balance', header: 'Saldo', render: (m) => m.balanceAfter.toLocaleString('pt-BR') },
              ]}
            />
          </Disclosure>
        )}
      </div>
      {payFor && (
        <InvoicePayModal
          invoice={payFor}
          cardInApp={view?.cardInApp ?? true}
          holder={{
            document: bc?.cpfCnpj ?? view?.tenant.document ?? '',
            phone: bc?.phone ?? '',
            postalCode: bc?.postalCode ?? '',
            addressNumber: bc?.addressNumber ?? '',
          }}
          email={bc?.email ?? view?.tenant.email}
          onClose={() => {
            setPayFor(null);
            void qc.invalidateQueries({ queryKey: AI_CREDITS_KEY });
          }}
        />
      )}
    </Card>
  );
}
