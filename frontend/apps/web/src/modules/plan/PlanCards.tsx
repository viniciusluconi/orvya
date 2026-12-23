import {
  cycleDiscount,
  planOffer,
  promotionDeadline,
} from '../../../../../packages/ui/promotions/plan-offer.mjs';
import { usePlanPriceVersion } from './usePlanPriceVersion';
import type { ReactNode } from 'react';
import { Icon } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { siteUrl } from '@/lib/siteLinks';
import { ADDON_LABEL, PLAN_FUNCTIONS, formatBRL, planIncludes } from '@orvya/shared';

// Cards de planos ("Escolha o seu plano" — doc 01 §3.21 / doc 05 §4.5). Usado no app e na pré-visualização do Super Admin.

/** Grade dos cards de complementos (os de plano usam a `.plan-grid` do site, em styles/planCards.css). */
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

/**
 * Limites do plano com o número separado do texto: no site ele vem em negrito dentro da linha, e é assim que os cards
 * mostram. `limitLines` segue devolvendo a frase inteira, para o resumo do checkout.
 */
export function limitItems(p: PlanCardData): { value?: string; text: string }[] {
  // A mesma lista da vitrine, na mesma ordem e com as mesmas palavras (09/12/2026).
  return [
    { value: String(p.maxUsers), text: p.maxUsers === 1 ? 'usuário' : 'usuários' },
    { text: 'Processos cadastrados ilimitados' },
    ...(p.features?.lawsuitSearch === false
      ? []
      : [
          {
            value: p.monitoredLawsuits.toLocaleString('pt-BR'),
            text: p.monitoredLawsuits === 1 ? 'processo monitorado' : 'processos monitorados',
          },
        ]),
    ...(p.features?.publications === false
      ? []
      : [
          p.publicationNames
            ? {
                value: String(p.publicationNames),
                text: p.publicationNames === 1 ? 'nome no DJEN' : 'nomes no DJEN',
              }
            : { text: 'Sem busca de publicações' },
        ]),
    { text: 'Armazenamento ilimitado' },
  ];
}

export function limitLines(p: PlanCardData): string[] {
  return limitItems(p).map((item) => (item.value ? `${item.value} ${item.text}` : item.text));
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
  return (
    <div className="plan-grid">
      {plans.map((p) => {
        const pv = priceView(p, cycle);
        const dv = discountView(p, cycle);
        const free = pv.available && pv.total === 0;
        const current = currentCode === p.code && (!currentCycle || currentCycle === cycle);
        // No anual, a economia é contra 12 mensalidades normais (a conta da vitrine); no mensal, a da promoção.
        const saving = cycle === 'YEARLY' ? dv.savings : pv.savings;
        return (
          <article
            key={p.id}
            aria-label={`Plano ${p.name}`}
            className={cn('plan-card', current && 'plan-current')}
          >
            {current && <span className="plan-flag">Plano atual</span>}
            <div className="plan-title">
              <h3>{p.name}</h3>
            </div>
            <p className="plan-audience">
              {p.audience || 'Para organizar a rotina do seu escritório.'}
            </p>
            <div className="plan-offer">
              {dv.percent > 0 && (
                <span className="plan-discount">{dv.percent.toLocaleString('pt-BR')}% de desconto</span>
              )}
              {pv.available && !free && dv.referencePerMonth > pv.perMonth && (
                <span className="plan-previous">
                  De <s>{formatBRL(dv.referencePerMonth)}/mês</s>
                </span>
              )}
            </div>
            <div className="plan-price">
              {!pv.available ? (
                <span className="plan-previous">Indisponível neste ciclo</span>
              ) : (
                <>
                  <strong>{free ? 'Gratuito' : formatBRL(pv.perMonth)}</strong>
                  {!free && <span>/mês</span>}
                </>
              )}
            </div>
            <p className="plan-saving">
              {pv.available && !free && saving > 0 && (
                <>
                  <Icon name="check-circle" size="xs" aria-hidden />
                  Economize {formatBRL(saving)}/{cycle === 'YEARLY' ? 'ano' : 'mês'}
                </>
              )}
            </p>
            <p className="plan-total">
              {pv.available &&
                !free &&
                (cycle === 'YEARLY'
                  ? `${formatBRL(pv.total)} em uma cobrança anual`
                  : `${formatBRL(pv.total)} cobrados por mês`)}
            </p>
            <p className="plan-benefit">
              {pv.promotion && promotionDeadline(p.prices[cycle], p.offer?.timezone)}
            </p>
            <ul className="plan-limits">
              {limitItems(p).map((item) => (
                <li key={item.text}>
                  <Icon name="check" size="xs" aria-hidden />
                  {item.value && <strong>{item.value}</strong>}
                  {item.value ? ` ${item.text}` : item.text}
                </li>
              ))}
              {planSummaryLines(p)
                .slice(limitItems(p).length)
                .map((line, i) => (
                  <li key={`${i}-${line}`}>
                    <Icon name="check" size="xs" aria-hidden />
                    {line}
                  </li>
                ))}
            </ul>
            {/*
             * A faixa do app, que na vitrine leva os selos da App Store e da Play Store. Aqui vai o celular do catálogo
             * do app: os selos de lá são Font Awesome Pro, e o app não carrega esse pacote.
             */}
            <p className="plan-mobile">
              <Icon name="mobile" size="xs" aria-hidden />
              App iOS e Android incluso
            </p>
            <p className="plan-addons">
              {p.addons.length > 0 &&
                `Complementos disponíveis: ${p.addons.map((a) => ADDON_LABEL[a.type] ?? a.type).join(', ')}.`}
            </p>
            <div className="plan-action">{renderAction?.(p)}</div>
            {/* Mesma posição do "Contratar com minha conta" da vitrine: um link de texto fechando o card. */}
            <div className="plan-checkout">
              <a href={siteUrl('/planos#comparar')} target="_blank" rel="noopener noreferrer">
                Ver funções no site
              </a>
            </div>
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
