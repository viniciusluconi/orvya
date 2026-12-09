export interface OfferPrice {
  value: string;
  promoValue?: string | null;
  promoEndsAt?: string | null;
}
export interface PlanOffer {
  available: boolean;
  total: number;
  perMonth: number;
  originalTotal: number;
  originalPerMonth: number;
  savings: number;
  percent: number;
  promotion: boolean;
}
export function planOffer(
  prices: { MONTHLY?: OfferPrice | null; YEARLY?: OfferPrice | null },
  cycle: 'MONTHLY' | 'YEARLY',
  now?: number,
): PlanOffer;

export interface CycleDiscount {
  percent: number;
  savings: number;
  referencePerMonth: number;
}
export function cycleDiscount(
  prices: { MONTHLY?: OfferPrice | null; YEARLY?: OfferPrice | null },
  cycle: 'MONTHLY' | 'YEARLY',
  now?: number,
): CycleDiscount;

export function promotionDeadline(price: OfferPrice | null | undefined, timezone?: string): string;
