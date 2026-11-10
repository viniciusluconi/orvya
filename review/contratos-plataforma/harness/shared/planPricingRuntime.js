/**
 * Exclusive expiry boundary, shared by the API, app and static website.
 * @template T
 * @param {{ promoValue?: T | null, promoEndsAt?: Date | string | null }} price
 * @param {number} [now]
 * @returns {T | null}
 */
export function effectivePlanPromo(price, now = Date.now()) {
  if (price.promoValue == null) return null;
  if (price.promoEndsAt && !(new Date(price.promoEndsAt).getTime() > now)) return null;
  return price.promoValue;
}
