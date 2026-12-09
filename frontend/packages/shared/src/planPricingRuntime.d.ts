export function effectivePlanPromo<T>(
  price: { promoValue?: T | null; promoEndsAt?: Date | string | null },
  now?: number,
): T | null;
