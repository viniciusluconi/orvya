// presentation/date-generator.ts
import { plusDays, plusMonthsClamped, type LocalDate } from '../engine/local-date';

export type Periodicity = 'MONTHLY' | 'WEEKLY' | 'DAILY' | 'YEARLY';

/** Datas das parcelas 1..count, sempre calculadas a partir da data inicial (conferência GEN-01 a GEN-03). */
export function generateDates(start: LocalDate, count: number, periodicity: Periodicity): LocalDate[] {
  const at = (i: number): LocalDate => {
    switch (periodicity) {
      case 'MONTHLY':
        return plusMonthsClamped(start, i); // 31/01 → 28/02 → 31/03 → 30/04
      case 'YEARLY':
        return plusMonthsClamped(start, 12 * i); // 29/02/2024 → 28/02/2025
      case 'WEEKLY':
        return plusDays(start, 7 * i);
      case 'DAILY':
        return plusDays(start, i);
    }
  };
  return Array.from({ length: count }, (_, i) => at(i));
}
