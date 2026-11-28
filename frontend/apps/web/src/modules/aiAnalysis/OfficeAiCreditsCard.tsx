import { type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AiButton, Badge, Banner, Button, Card, Icon, Skeleton, Table } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { date, dateTime, money } from '@/lib/format';
import { type AiCreditMovement, type AiCreditsSummary, costText, credits, unitPrice, useAiCredits, useAiCreditsEnabled } from './api';

const CHECKOUT = '/app/config/ai-credits/comprar';

const MOVEMENT_LABEL: Record<AiCreditMovement['kind'], string> = {
  GRANT: 'Crédito', DEBIT: 'Uso', REFUND: 'Devolução', EXPIRE: 'Vencimento', REVOKE: 'Estorno',
};

/**
 * Configurações › Créditos de IA (aba própria desde 28/11/2026; antes um bloco em Configurações › Escritório;
 * docs/modulos/creditos-ia.md): o saldo, de onde vêm os créditos e quando vencem, quanto cada tarefa usa, o extrato e,
 * para quem gere o plano, a compra de pacotes paga por Pix, boleto ou cartão no próprio Orvya. Só com
 * `features.aiCredits`; sem a cobrança ativa, mostra `empty`.
 */
export function OfficeAiCreditsCard({ empty = null }: { empty?: ReactNode }) {
  return useAiCreditsEnabled() ? <OfficeAiCreditsBody empty={empty} /> : <>{empty}</>;
}

function OfficeAiCreditsBody({ empty }: { empty: ReactNode }) {
  const q = useAiCredits();
  const s = q.data;
  if (q.isError) return <Card title="Créditos de IA"><ErrorCard error={q.error} onRetry={() => q.refetch()} /></Card>;
  if (!s) return <Card title="Créditos de IA"><Skeleton count={3} /></Card>;
  if (!s.active) return <>{empty}</>;
  return <CreditsCard s={s} />;
}

/**
 * Aba no estilo da IA (desde 28/11/2026): o saldo em destaque num bloco com o contorno em degradê da IA e o atalho para
 * comprar, os pacotes lado a lado com o preço por crédito e, depois, de onde vêm os créditos, quanto cada tarefa usa e o
 * extrato. A compra e o pagamento dos pedidos em aberto acontecem na página de compra, no formato do checkout do plano.
 */
function CreditsCard({ s }: { s: AiCreditsSummary }) {
  const navigate = useNavigate();
  const balance = s.balance ?? 0;
  const packs = (s.packs ?? []).filter((p) => p.active !== false);
  const cheapest = packs.length > 1 ? packs.reduce((best, p) => (Number(p.price) / p.credits < Number(best.price) / best.credits ? p : best)) : null;
  const canBuy = !!s.canBuy && packs.length > 0;
  return (
    <div className="flex flex-col gap-5">
      <section aria-label="Saldo de créditos de IA" className="ai-outline rounded-lg bg-card p-5 sm:p-6">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-4">
          <span aria-hidden className="flex size-12 shrink-0 items-center justify-center rounded-full bg-ai-violet/10">
            <Icon name="sparkles" size="lg" gradient="ai" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="m-0 text-sm text-muted-foreground">Saldo de créditos de IA</p>
            <p className="m-0 bg-linear-to-r from-ai-violet to-ai-blue bg-clip-text text-3xl leading-tight font-medium text-transparent tabular-nums">
              {balance.toLocaleString('pt-BR')} <span className="text-base">{balance === 1 ? 'crédito' : 'créditos'}</span>
            </p>
          </div>
          {canBuy && <AiButton filled onClick={() => navigate(CHECKOUT)}>Comprar créditos</AiButton>}
        </div>
        <dl className="mt-5 mb-0 grid gap-4 border-t border-border pt-4 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-muted-foreground">Franquia do plano</dt>
            <dd className="m-0">{s.monthly ? `${credits(s.monthly)} por mês${s.planName ? ` (${s.planName})` : ''}` : 'Sem franquia mensal'}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Renovação da franquia</dt>
            <dd className="m-0">{s.monthly && s.renewsAt ? date(s.renewsAt) : '—'}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Usados neste mês</dt>
            <dd className="m-0">{credits(s.usedThisMonth ?? 0)}</dd>
          </div>
        </dl>
      </section>

      {balance === 0 && (
        <Banner tone="warning" title="O escritório está sem créditos">
          {canBuy ? 'Compre um pacote para continuar usando a análise com IA.' : 'Peça a quem gere o plano para comprar um pacote.'}
          {s.monthly && s.renewsAt ? ` A franquia do plano renova em ${date(s.renewsAt)}.` : ''}
        </Banner>
      )}

      {s.canBuy && !!s.openPurchases?.length && (
        <Card title="Pedidos aguardando pagamento">
          <ul className="m-0 list-none divide-y divide-border p-0 text-sm">
            {s.openPurchases.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                <span className="min-w-0">
                  {i.description} · {money(i.value)} · vence em {date(i.dueDate)}
                  {i.failureReason && <span className="block text-xs text-muted-foreground">{i.failureReason}</span>}
                </span>
                <Button asChild size="sm"><Link to={`${CHECKOUT}?pedido=${i.id}`}>Pagar</Link></Button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {canBuy && (
        <Card title="Pacotes de créditos" meta={`Pague por cartão, Pix ou boleto. Os créditos comprados valem por ${s.packValidityMonths ?? 12} meses e só são usados depois da franquia do mês.`}>
          <ul className="m-0 grid list-none gap-3 p-0 sm:grid-cols-2 xl:grid-cols-3">
            {packs.map((p) => (
              <li key={p.id} className="flex min-w-0 flex-col gap-3 rounded-lg border border-ai-violet/30 p-4">
                <div className="flex items-start justify-between gap-2">
                  <span className="flex items-center gap-2 text-base font-medium">
                    <Icon name="sparkles" size="sm" gradient="ai" aria-hidden />
                    {credits(p.credits)}
                  </span>
                  {cheapest?.id === p.id && <Badge tone="info">Melhor preço</Badge>}
                </div>
                <div>
                  <p className="m-0 text-xl font-medium">{money(p.price)}</p>
                  <p className="m-0 text-xs text-muted-foreground">{unitPrice(p)}</p>
                </div>
                <AiButton className="mt-auto w-full" onClick={() => navigate(`${CHECKOUT}?pacote=${p.id}`)}>Comprar</AiButton>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        {!!s.buckets?.length && (
          <Card title="De onde vêm os créditos" meta="O uso começa pelos créditos que vencem antes. A franquia do mês não acumula.">
            <ul className="m-0 list-none divide-y divide-border p-0 text-sm">
              {s.buckets.map((b) => (
                <li key={b.id} className="flex flex-wrap items-baseline justify-between gap-x-3 py-2 first:pt-0 last:pb-0">
                  <span>{b.sourceLabel}{b.note && b.source !== 'PLAN' ? ` · ${b.note}` : ''}</span>
                  <span className="text-muted-foreground">
                    {b.remaining.toLocaleString('pt-BR')} de {credits(b.amount)}{b.expiresAt ? ` · vence em ${dateTime(b.expiresAt)}` : ''}
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        )}
        {!!s.costs?.length && (
          <Card title="Quanto cada tarefa usa" meta="A análise reaproveitada (o mesmo item, sem mudança) não usa créditos de novo. A que não termina devolve os créditos.">
            <ul className="m-0 list-none divide-y divide-border p-0 text-sm">
              {s.costs.map((c) => (
                <li key={c.kind} className="flex flex-wrap justify-between gap-x-3 py-2 first:pt-0 last:pb-0">
                  <span>{c.label}</span>
                  <span className="text-muted-foreground">{costText(c)}</span>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>

      {!!s.movements?.length && (
        <Card title="Extrato">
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
              { key: 'amount', header: 'Créditos', align: 'right', render: (m) => <span className={m.amount < 0 ? '' : 'text-success'}>{m.amount > 0 ? `+${m.amount}` : m.amount}</span> },
              { key: 'balance', header: 'Saldo', align: 'right', render: (m) => m.balanceAfter.toLocaleString('pt-BR') },
            ]}
          />
        </Card>
      )}
    </div>
  );
}
