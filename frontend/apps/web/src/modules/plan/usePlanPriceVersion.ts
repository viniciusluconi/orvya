import { useEffect, useState } from 'react';
import type { PlanCardData } from './PlanCards';
/** Refresh precisely at any offer's expiry. */
export function usePlanPriceVersion(plans: PlanCardData[]) {
  const [now, setNow] = useState(Date.now);
  const ends = plans
    .flatMap((plan) => Object.values(plan.prices).map((price) => price?.promoEndsAt))
    .filter(Boolean)
    .sort()
    .join('|');
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      clearTimeout(timer);
      const time = Date.now();
      setNow(time);
      const next = ends
        .split('|')
        .map((value) => Date.parse(value))
        .filter((value) => value > time)
        .sort((a, b) => a - b)[0];
      if (next) timer = setTimeout(schedule, Math.min(next - time, 2147483647));
    };
    schedule();
    window.addEventListener('focus', schedule);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('focus', schedule);
    };
  }, [ends]);
  return ends
    .split('|')
    .map((value) => (Date.parse(value) > now ? 'active' : 'expired'))
    .join('|');
}
