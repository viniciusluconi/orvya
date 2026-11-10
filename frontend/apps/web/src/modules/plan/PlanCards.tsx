import { planOffer, promotionDeadline } from '../../../../../packages/ui/promotions/black-november.mjs';
import { usePlanPriceVersion } from './usePlanPriceVersion';
import '../../../../../packages/ui/promotions/black-november.css';
import { Card as PlanCard, CardContent, CardFooter, CardHeader } from '@orvya/ui/shadcn/card';
import { Badge as PlanBadge } from '@orvya/ui/shadcn/badge';
import type { ReactNode } from 'react';
import { Icon } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { ADDON_LABEL, formatBRL } from '@orvya/shared';

// Cards de planos ("Escolha o seu plano" — doc 01 §3.21 / doc 05 §4.5). Usado no app e na pré-visualização do Super Admin.

/** Grade de cards (planos e complementos). */
export const planCardsGrid =
  'grid grid-cols-[repeat(auto-fit,minmax(min(270px,100%),1fr))] items-stretch gap-5';
/** Preço em destaque; o `<small>` interno traz a unidade. */
export const planPrice =
  'text-3xl font-semibold tabular-nums text-foreground [&_small]:ml-1 [&_small]:text-sm [&_small]:font-normal [&_small]:tracking-normal [&_small]:text-muted-foreground';

export interface PlanCardData {
  offer?: { timezone?: string };
  id: string;
  code: string;
  name: string;
  description?: string | null;
  audience?: string | null;
  highlightTag?: string | null;
  maxUsers: number;
  storageBytes: string | number;
  monitoredLawsuits: number;
  publicationNames: number;
  maxSignatureSends?: number;
  features?: Record<string, boolean>;
  whatsappEnabled?: boolean;
  prices: {
    MONTHLY?: { value: string; promoValue?: string | null; promoEndsAt?: string | null } | null;
    YEARLY?: { value: string; promoValue?: string | null; promoEndsAt?: string | null } | null;
  };
  addons: { type: string; included: number; maxQuantity: number; unitPrice: string }[];
}

export type Cycle = 'MONTHLY' | 'YEARLY';

export const gbOf = (b: string | number) => Number(b) / 1024 ** 3;
const fmtGb = (b: string | number) => `${gbOf(b).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} GB`;

/** Mesma referência de preço, desconto e arredondamento no app e no website. */
export function priceView(plan: PlanCardData, cycle: Cycle) {
  return planOffer(plan.prices, cycle);
}

export function limitLines(p: PlanCardData): string[] {
  const lines = [
    `${p.maxUsers} ${p.maxUsers === 1 ? 'usuário' : 'usuários'}`,
    `${fmtGb(p.storageBytes)} de armazenamento`,
    `${p.monitoredLawsuits.toLocaleString('pt-BR')} processos monitorados`,
    p.publicationNames
      ? `${p.publicationNames} ${p.publicationNames === 1 ? 'nome' : 'nomes'} para publicações`
      : 'Sem busca de publicações',
  ];
  if (p.whatsappEnabled) lines.push('Integração WhatsApp inclusa');
  if (p.maxSignatureSends !== undefined && p.features?.signatures === true)
    lines.push(
      p.maxSignatureSends === -1
        ? 'Envios de assinatura ilimitados'
        : `${p.maxSignatureSends.toLocaleString('pt-BR')} envios de assinatura por mês`,
    );
  return lines;
}

export function PlanCards({
  plans,
  cycle,
  currentCode,
  currentCycle,
  renderAction,
}: {
  plans: PlanCardData[];
  cycle: Cycle;
  currentCode?: string | null;
  currentCycle?: Cycle | null;
  renderAction?: (p: PlanCardData) => ReactNode;
}) {
  usePlanPriceVersion(plans);
  // A linha de selo só existe se algum card tiver selo (plano atual ou destaque), para manter os cards alinhados.
  const anyBadge = plans.some(
    (p) => !!p.highlightTag || (currentCode === p.code && (!currentCycle || currentCycle === cycle)),
  );
  return (
    <div className={planCardsGrid}>
      {plans.map((p) => {
        const pv = priceView(p, cycle);
        const free = pv.available && pv.total === 0;
        const current = currentCode === p.code && (!currentCycle || currentCycle === cycle);
        return (
          <article key={p.id} aria-label={`Plano ${p.name}`} className="min-w-0">
            <PlanCard
              className={cn(
                'h-full gap-5 transition-shadow motion-reduce:transition-none',
                (current || p.highlightTag) && !pv.campaign && 'ring-2 ring-primary/50',
                pv.campaign && 'bn-plan-card',
                pv.campaign && !!p.highlightTag && 'bn-plan-card-featured',
                pv.campaign && current && 'bn-plan-card-current',
              )}
            >
              <CardHeader className={cn('gap-3', pv.campaign && 'bn-plan-top')}>
                {pv.campaign && <span className="bn-plan-label">Black <strong>November</strong> <span>2026</span></span>}
                {anyBadge && (
                  <div className="flex min-h-6 flex-wrap items-center gap-2">
                    {current ? (
                      <PlanBadge variant="secondary">
                        <Icon name="check_circle" size={14} />
                        Plano atual
                      </PlanBadge>
                    ) : p.highlightTag ? (
                      <PlanBadge
                        variant="secondary"
                        className="max-w-full whitespace-normal bg-primary/10 text-primary-text"
                      >
                        {p.highlightTag}
                      </PlanBadge>
                    ) : null}
                  </div>
                )}
                <div>
                  <h3 className="bn-plan-heading m-0 text-xl font-semibold">{p.name}</h3>
                  <p className="bn-plan-description mt-1 min-h-10 text-sm leading-5 text-muted-foreground">
                    {p.audience || 'Para organizar a rotina do seu escritório.'}
                  </p>
                </div>
                <div className={cn('min-h-24', pv.campaign && 'bn-plan-price-block')}>
                  {pv.promotion && (
                    <span className="bn-plan-original text-xs text-muted-foreground">
                      De <s>{formatBRL(pv.originalPerMonth)}/mês</s> por
                    </span>
                  )}
                  <div className={cn(planPrice, 'bn-plan-price')}>
                    {!pv.available ? (
                      <small>Indisponível neste ciclo</small>
                    ) : free ? (
                      'Gratuito'
                    ) : (
                      <>
                        {formatBRL(pv.perMonth)}
                        <small>/mês</small>
                      </>
                    )}
                  </div>
                  {pv.available && !free && (
                    <p className="bn-plan-detail mt-1 text-xs leading-5 text-muted-foreground">
                      {cycle === 'YEARLY' ? `${formatBRL(pv.total)} cobrados por ano` : 'Cobrança mensal'}
                    </p>
                  )}
                  {pv.savings > 0 && (
                    <div className="bn-plan-savings" data-plan-savings>
                      <strong>Economize {pv.percent.toLocaleString('pt-BR')}%</strong>
                      <span>{formatBRL(pv.savings)} de economia por {cycle === 'YEARLY' ? 'ano' : 'mês'}</span>
                    </div>
                  )}
                  {pv.promotion && <p className="bn-plan-validity">{promotionDeadline(p.prices[cycle], p.offer?.timezone)}</p>}
                </div>
              </CardHeader>
              <CardContent className="flex flex-1 flex-col gap-5">
                <div className="border-t pt-5">
                  <p className="mb-3 text-xs font-normal uppercase text-muted-foreground">
                    Incluído no plano
                  </p>
                  <ul className="m-0 flex list-none flex-col gap-3 p-0 text-sm">
                    {[
                      ...limitLines(p),
                      ...(p.description ?? '')
                        .split('\n')
                        .map((l) => l.trim())
                        .filter(Boolean),
                    ].map((line, i) => (
                      <li key={`${i}-${line}`} className="flex items-start gap-2.5 leading-5">
                        <Icon
                          name="check"
                          size={16}
                          aria-hidden
                          className="mt-0.5 shrink-0 text-primary-text"
                        />
                        <span>{line}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                {p.addons.length > 0 && (
                  <p className="mt-auto border-t pt-4 text-xs leading-5 text-muted-foreground">
                    Complementos disponíveis: {p.addons.map((a) => ADDON_LABEL[a.type] ?? a.type).join(', ')}.
                  </p>
                )}
              </CardContent>
              {renderAction && <CardFooter className="bn-plan-footer mt-auto block">{renderAction(p)}</CardFooter>}
            </PlanCard>
          </article>
        );
      })}
    </div>
  );
}

/** Converte o formato do Super Admin (prices[] em lista) para o dos cards. */
export function toCardData(
  p: { prices: { cycle: string; value: string; promoValue: string | null; promoEndsAt?: string | null }[] } & Omit<PlanCardData, 'prices'>,
): PlanCardData {
  const m = p.prices.find((x) => x.cycle === 'MONTHLY');
  const y = p.prices.find((x) => x.cycle === 'YEARLY');
  return { ...p, prices: { MONTHLY: m ?? null, YEARLY: y ?? null } };
}
