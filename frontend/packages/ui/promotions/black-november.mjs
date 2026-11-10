import { effectivePlanPromo } from '../../shared/src/planPricingRuntime.js';
// Limite exclusivo: a oferta vale por todo o dia 30/11, no horário de Brasília.
export const BLACK_NOVEMBER_END = Date.parse('2026-12-01T00:00:00-03:00');
export const BLACK_NOVEMBER_DISMISS_KEY = 'orvya.black-november.2026.dismissed';
export const BLACK_NOVEMBER_DEADLINE = 'Até 30/11/2026, às 23h59 (Brasília).';
export const BLACK_NOVEMBER_WEBSITE_TITLE = 'BLACK NOVEMBER ORVYA — CONDIÇÕES DO CATÁLOGO';

/** A economia compara o preço de tabela e a oferta do MESMO ciclo, em centavos. */
export function planOffer(prices, cycle, now = Date.now()) {
  const price = prices?.[cycle];
  const empty = { available: false, total: 0, perMonth: 0, originalTotal: 0, originalPerMonth: 0, savings: 0, percent: 0, promotion: false, campaign: false };
  if (!price || !Number.isFinite(Number(price.value))) return empty;
  const original = Math.round(Number(price.value) * 100);
  const promo = effectivePlanPromo(price, now);
  const discounted = promo != null ? Math.round(Number(promo) * 100) : original;
  const total = Number.isFinite(discounted) && discounted >= 0 && discounted < original ? discounted : original;
  const savings = Math.max(0, original - total);
  const percent = original > 0 ? Math.round(savings / original * 10000) / 100 : 0;
  const divisor = cycle === 'YEARLY' ? 12 : 1;
  return {
    available: true, total: total / 100, perMonth: total / 100 / divisor,
    originalTotal: original / 100, originalPerMonth: original / 100 / divisor,
    savings: savings / 100, percent, promotion: savings > 0,
    campaign: savings > 0 && now < BLACK_NOVEMBER_END && Date.parse(price.promoEndsAt) === BLACK_NOVEMBER_END,
  };
}

export function blackNovemberRemaining(now = Date.now()) {
  const total = Math.max(0, Math.ceil((BLACK_NOVEMBER_END - now) / 1000));
  return {
    active: now < BLACK_NOVEMBER_END,
    days: String(Math.floor(total / 86400)).padStart(2, '0'),
    hours: String(Math.floor(total / 3600) % 24).padStart(2, '0'),
    minutes: String(Math.floor(total / 60) % 60).padStart(2, '0'),
    seconds: String(total % 60).padStart(2, '0'),
  };
}

/** Each claim is derived from currently eligible prices; no fixed discount in copy. */
export function campaignSummary(plans, now = Date.now()) {
  const list = Array.isArray(plans) ? plans : [];
  const label = cycle => {
    const values = list.map(plan => planOffer(plan.prices, cycle, now)).filter(offer => offer.campaign).map(offer => offer.percent);
    return values.length ? `Até ${Math.max(...values).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}% OFF` : 'Consulte condições';
  };
  const timezone = list[0]?.offer?.timezone || 'America/Sao_Paulo';
  return { annual: label('YEARLY'), monthly: label('MONTHLY'), deadline: `Até ${new Date(BLACK_NOVEMBER_END - 1).toLocaleString('pt-BR', { timeZone: timezone })} (${timezone}).` };
}
export function campaignEligible(plans, now = Date.now()) {
  return Array.isArray(plans) && blackNovemberRemaining(now).active && plans.some(plan => ['MONTHLY', 'YEARLY'].some(cycle => planOffer(plan.prices, cycle, now).campaign));
}

export function promotionDeadline(price, timezone = 'America/Sao_Paulo') {
  if (!price?.promoEndsAt || !Number.isFinite(Date.parse(price.promoEndsAt))) return '';
  return `Até ${new Date(Date.parse(price.promoEndsAt) - 1).toLocaleString('pt-BR', { timeZone: timezone })} (${timezone}).`;
}
