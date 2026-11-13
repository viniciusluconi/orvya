import { effectivePlanPromo } from '../../shared/src/planPricingRuntime.js';

/** Preço de um ciclo com a promoção vigente. A economia compara o preço de tabela e a oferta do MESMO ciclo, em centavos. */
export function planOffer(prices, cycle, now = Date.now()) {
  const price = prices?.[cycle];
  const empty = { available: false, total: 0, perMonth: 0, originalTotal: 0, originalPerMonth: 0, savings: 0, percent: 0, promotion: false };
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
  };
}

/**
 * Prazo da promoção por extenso, como no site (Pricing.tsx): `promoEndsAt` é exclusivo, então mostra o último minuto
 * válido, no fuso da oferta; o de São Paulo aparece como "horário de Brasília".
 */
export function promotionDeadline(price, timezone = 'America/Sao_Paulo') {
  const end = price?.promoEndsAt ? Date.parse(price.promoEndsAt) : NaN;
  if (!Number.isFinite(end)) return '';
  const last = new Date(end - 1);
  const day = last.toLocaleDateString('pt-BR', { timeZone: timezone, day: '2-digit', month: '2-digit', year: 'numeric' });
  const time = last.toLocaleTimeString('pt-BR', { timeZone: timezone, hour: '2-digit', minute: '2-digit' }).replace(':', 'h');
  return `Promoção válida até ${day}, às ${time} (${timezone === 'America/Sao_Paulo' ? 'horário de Brasília' : timezone}).`;
}
