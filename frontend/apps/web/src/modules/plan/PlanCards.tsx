import {
  cycleDiscount,
  planOffer,
  promotionDeadline,
} from '../../../../../packages/ui/promotions/plan-offer.mjs';
import { usePlanPriceVersion } from './usePlanPriceVersion';
import { Card as PlanCard, CardContent, CardFooter, CardHeader } from '@orvya/ui/shadcn/card';
import type { ReactNode } from 'react';
import { Badge, Icon } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { siteUrl } from '@/lib/siteLinks';
import { ADDON_LABEL, PLAN_FUNCTIONS, formatBRL, planIncludes } from '@orvya/shared';

// Cards de planos ("Escolha o seu plano" — doc 01 §3.21 / doc 05 §4.5). Usado no app e na pré-visualização do Super Admin.

/** Grade de cards (planos e complementos). */
export const planCardsGrid =
  'grid grid-cols-[repeat(auto-fit,minmax(min(270px,100%),1fr))] items-stretch gap-5';
/** Preço em destaque (número grande, em font-heading); o `<small>` interno traz a unidade, no corpo do texto. */
export const planPrice =
  'font-heading text-3xl font-semibold tabular-nums text-foreground [&_small]:ml-1 [&_small]:font-sans [&_small]:text-sm [&_small]:font-normal [&_small]:tracking-normal [&_small]:text-muted-foreground';

export interface PlanCardData {
  offer?: { timezone?: string };
  id: string;
  code: string;
  name: string;
  description?: string | null;
  audience?: string | null;
  maxUsers: number;
  monitoredLawsuits: number;
  publicationNames: number;
  features?: Record<string, boolean>;
  prices: {
    MONTHLY?: { value: string; promoValue?: string | null; promoEndsAt?: string | null } | null;
    YEARLY?: { value: string; promoValue?: string | null; promoEndsAt?: string | null } | null;
  };
  addons: { type: string; included: number; maxQuantity: number; unitPrice: string }[];
}

export type Cycle = 'MONTHLY' | 'YEARLY';

/** Mesma referência de preço, desconto e arredondamento no app e no website. */
export function priceView(plan: PlanCardData, cycle: Cycle, now?: number) {
  return planOffer(plan.prices, cycle, now);
}

/** Desconto do ciclo sobre o preço normal do mensal: os selos do website e do checkout ("Anual −50%", "Mensal −20%"). */
export function discountView(plan: PlanCardData, cycle: Cycle, now?: number) {
  return cycleDiscount(plan.prices, cycle, now);
}

export { promotionDeadline };

export function limitLines(p: PlanCardData): string[] {
  const lines = [
    `${p.maxUsers} ${p.maxUsers === 1 ? 'usuário' : 'usuários'}`,
    'Armazenamento ilimitado',
    ...(p.features?.lawsuitSearch === false
      ? []
      : [`${p.monitoredLawsuits.toLocaleString('pt-BR')} processos monitorados`]),
    ...(p.features?.publications === false
      ? []
      : [
          p.publicationNames
            ? `${p.publicationNames} ${p.publicationNames === 1 ? 'nome' : 'nomes'} para publicações`
            : 'Sem busca de publicações',
        ]),
  ];
  return lines;
}

const functionLabels = new Set(PLAN_FUNCTIONS.map((fn) => fn.label.toLocaleLowerCase('pt-BR')));

export function planSummaryLines(plan: PlanCardData): string[] {
  const description = (plan.description ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !functionLabels.has(line.toLocaleLowerCase('pt-BR')));
  return [...limitLines(plan), ...description];
}

/**
 * As funções de cada plano ficam na tabela "Comparar todos os recursos" do site (27/11/2026), no lugar da lista
 * expansível: um link de texto que abre o site nessa seção (`#comparar`, o id da seção na página de planos).
 */
export function IncludedFunctions({ plan }: { plan: PlanCardData }) {
  const included = PLAN_FUNCTIONS.filter((fn) => planIncludes(plan.features, fn));
  if (!included.length) return null;
  return (
    <a
      href={siteUrl('/planos#comparar')}
      target="_blank"
      rel="noopener noreferrer"
      className="mt-4 inline-block text-sm text-primary-text no-underline hover:underline"
    >
      Ver funções no site
    </a>
  );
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
  const anyBadge = plans.some((p) => currentCode === p.code && (!currentCycle || currentCycle === cycle));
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
                current && 'ring-2 ring-primary/50',
              )}
            >
              <CardHeader className="gap-3">
                {anyBadge && (
                  <div className="flex min-h-6 flex-wrap items-center gap-2">
                    {current ? (
                      <Badge tone="neutral">
                        <Icon name="check-circle" />
                        Plano atual
                      </Badge>
                    ) : null}
                  </div>
                )}
                <div>
                  <h3 className="m-0 font-heading text-xl">{p.name}</h3>
                  <p className="mt-1 min-h-10 text-sm leading-5 text-muted-foreground">
                    {p.audience || 'Para organizar a rotina do seu escritório.'}
                  </p>
                </div>
                <div className="min-h-24">
                  {pv.promotion && (
                    <span className="block text-xs text-muted-foreground">
                      De <s>{formatBRL(pv.originalPerMonth)}/mês</s> por
                    </span>
                  )}
                  <div className={planPrice}>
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
                    <p className="mt-1 text-xs leading-5 text-muted-foreground">
                      {cycle === 'YEARLY' ? `${formatBRL(pv.total)} cobrados por ano` : 'Cobrança mensal'}
                    </p>
                  )}
                  {pv.savings > 0 && (
                    <div className="mt-4 flex flex-col gap-1 border-t pt-4" data-plan-savings>
                      <strong className="text-xl font-semibold leading-tight text-primary-text">
                        Economize {pv.percent.toLocaleString('pt-BR')}%
                      </strong>
                      <span className="text-xs">
                        {formatBRL(pv.savings)} de economia por {cycle === 'YEARLY' ? 'ano' : 'mês'}
                      </span>
                    </div>
                  )}
                  {pv.promotion && (
                    <p className="mt-3 text-xs text-muted-foreground">
                      {promotionDeadline(p.prices[cycle], p.offer?.timezone)}
                    </p>
                  )}
                </div>
              </CardHeader>
              <CardContent className="flex flex-1 flex-col gap-5">
                <div className="border-t pt-5">
                  <p className="mb-3 text-xs font-normal text-muted-foreground">Incluído no plano</p>
                  <ul className="m-0 flex list-none flex-col gap-3 p-0 text-sm">
                    {planSummaryLines(p).map((line, i) => (
                      <li key={`${i}-${line}`} className="flex items-start gap-2.5 leading-5">
                        <Icon
                          name="check"
                          size="sm"
                          aria-hidden
                          className="mt-0.5 shrink-0 text-primary-text"
                        />
                        <span>{line}</span>
                      </li>
                    ))}
                  </ul>
                  <IncludedFunctions plan={p} />
                </div>
                {p.addons.length > 0 && (
                  <p className="mt-auto border-t pt-4 text-xs leading-5 text-muted-foreground">
                    Complementos disponíveis: {p.addons.map((a) => ADDON_LABEL[a.type] ?? a.type).join(', ')}.
                  </p>
                )}
              </CardContent>
              {renderAction && <CardFooter className="mt-auto block">{renderAction(p)}</CardFooter>}
            </PlanCard>
          </article>
        );
      })}
    </div>
  );
}

/** Converte o formato do Super Admin (prices[] em lista) para o dos cards. */
export function toCardData(
  p: {
    prices: { cycle: string; value: string; promoValue: string | null; promoEndsAt?: string | null }[];
  } & Omit<PlanCardData, 'prices'>,
): PlanCardData {
  const m = p.prices.find((x) => x.cycle === 'MONTHLY');
  const y = p.prices.find((x) => x.cycle === 'YEARLY');
  return { ...p, prices: { MONTHLY: m ?? null, YEARLY: y ?? null } };
}
