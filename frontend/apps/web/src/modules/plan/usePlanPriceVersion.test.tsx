import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { usePlanPriceVersion } from './usePlanPriceVersion';
import type { PlanCardData } from './PlanCards';
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
it('an open app updates at a promotion expiry', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2027-01-01T00:00:00Z'));
  const plan = {
    prices: { MONTHLY: { value: '100', promoValue: '70', promoEndsAt: '2027-01-01T00:00:01Z' } },
  } as PlanCardData;
  const { result } = renderHook(() => usePlanPriceVersion([plan]));
  expect(result.current).toBe('active');
  act(() => vi.advanceTimersByTime(1000));
  expect(result.current).toBe('expired');
});
it('focus reconciles a browser suspended past the deadline', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2027-01-01T00:00:00Z'));
  const plan = {
    prices: { YEARLY: { value: '1000', promoValue: '700', promoEndsAt: '2027-01-01T00:01:00Z' } },
  } as PlanCardData;
  const { result } = renderHook(() => usePlanPriceVersion([plan]));
  vi.setSystemTime(new Date('2027-01-02T00:00:00Z'));
  act(() => window.dispatchEvent(new Event('focus')));
  expect(result.current).toBe('expired');
});
