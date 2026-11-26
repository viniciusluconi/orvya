import { cycleDiscount, planOffer, promotionDeadline } from '../../../../../packages/ui/promotions/plan-offer.mjs';
import { usePlanPriceVersion } from './usePlanPriceVersion';
import { Card as PlanCard, CardContent, CardFooter, CardHeader } from '@orvya/ui/shadcn/card';
import type { ReactNode } from 'react';
import { Badge, Icon } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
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
  highlightTag?: string | null;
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
    `${p.monitoredLawsuits.toLocaleString('pt-BR')} processos monitorados`,
    p.publicationNames
      ? `${p.publicationNames} ${p.publicationNames === 1 ? 'nome' : 'nomes'} para publicações`
      : 'Sem busca de publicações',
  ];
  return lines;
}

/** Função da Análise com IA (Super Admin › Planos › Funções): o plano que a inclui ganha a linha em destaque no card. */
const AI_FUNCTION = PLAN_FUNCTIONS.find((fn) => fn.key === 'aiAnalysis');
/** A mesma linha escrita na descrição do plano não se repete abaixo do destaque. */
const AI_LINE = /an[aá]lise com ia/i;

/**
 * "Análise com IA" em destaque, no roxo da IA (o contorno em degradê do `ActionChip` no tom `ai`, o ícone `sparkles` e
 * o texto do roxo ao azul), como o chip "Analisar com IA" das telas. Só aparece se o plano incluir a função.
 */
export function PlanAiLine({ features }: { features?: Record<string, boolean> }) {
  if (!AI_FUNCTION || !planIncludes(features, AI_FUNCTION)) return null;
  return (
    <li data-plan-ai className="ai-outline flex items-start gap-2.5 rounded-md px-2.5 py-2 leading-5">
      <Icon name="sparkles" size="sm" gradient="ai" aria-hidden className="mt-0.5 shrink-0" />
      <span className="bg-linear-to-r from-ai-violet to-ai-blue bg-clip-text font-semibold text-transparent forced-colors:bg-none forced-colors:text-[CanvasText]">{AI_FUNCTION.label}</span>
    </li>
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
                (current || p.highlightTag) && 'ring-2 ring-primary/50',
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
                    ) : p.highlightTag ? (
                      <Badge tone="info" className="h-auto max-w-full whitespace-normal">
                        {p.highlightTag}
                      </Badge>
                    ) : null}
                  </div>
                )}
                <div>
                  <h3 className="m-0 font-heading text-xl font-normal">{p.name}</h3>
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
                      <strong className="text-xl font-semibold leading-tight text-primary-text">Economize {pv.percent.toLocaleString('pt-BR')}%</strong>
                      <span className="text-xs">{formatBRL(pv.savings)} de economia por {cycle === 'YEARLY' ? 'ano' : 'mês'}</span>
                    </div>
                  )}
                  {pv.promotion && <p className="mt-3 text-xs text-muted-foreground">{promotionDeadline(p.prices[cycle], p.offer?.timezone)}</p>}
                </div>
              </CardHeader>
              <CardContent className="flex flex-1 flex-col gap-5">
                <div className="border-t pt-5">
                  <p className="mb-3 text-xs font-normal text-muted-foreground">
                    Incluído no plano
                  </p>
                  <ul className="m-0 flex list-none flex-col gap-3 p-0 text-sm">
                    {[
                      ...limitLines(p),
                      ...(p.description ?? '')
                        .split('\n')
                        .map((l) => l.trim())
                        .filter((l) => !!l && !(AI_FUNCTION && planIncludes(p.features, AI_FUNCTION) && AI_LINE.test(l))),
                    ].map((line, i) => (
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
                    <PlanAiLine features={p.features} />
                  </ul>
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
  p: { prices: { cycle: string; value: string; promoValue: string | null; promoEndsAt?: string | null }[] } & Omit<PlanCardData, 'prices'>,
): PlanCardData {
  const m = p.prices.find((x) => x.cycle === 'MONTHLY');
  const y = p.prices.find((x) => x.cycle === 'YEARLY');
  return { ...p, prices: { MONTHLY: m ?? null, YEARLY: y ?? null } };
}
