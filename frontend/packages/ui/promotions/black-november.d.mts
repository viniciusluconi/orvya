export const BLACK_NOVEMBER_END: number;
export const BLACK_NOVEMBER_DISMISS_KEY: string;
export const BLACK_NOVEMBER_DEADLINE: string;
export const BLACK_NOVEMBER_WEBSITE_TITLE: string;
export function blackNovemberRemaining(now?: number): { active: boolean; days: string; hours: string; minutes: string; seconds: string };
export interface OfferPrice { value: string; promoValue?: string | null; promoEndsAt?: string | null }
export interface PlanOffer { available: boolean; total: number; perMonth: number; originalTotal: number; originalPerMonth: number; savings: number; percent: number; promotion: boolean; campaign: boolean }
export function planOffer(prices: { MONTHLY?: OfferPrice | null; YEARLY?: OfferPrice | null }, cycle: 'MONTHLY' | 'YEARLY', now?: number): PlanOffer;

export function campaignEligible(plans: readonly { prices: { MONTHLY?: OfferPrice | null; YEARLY?: OfferPrice | null } }[] | undefined, now?: number): boolean;

export function campaignSummary(plans: readonly unknown[] | undefined, now?: number): { annual: string; monthly: string; deadline: string };

export function promotionDeadline(price: OfferPrice | null | undefined, timezone?: string): string;
