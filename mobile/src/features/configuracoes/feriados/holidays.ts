import { queryOptions } from '@tanstack/react-query';
import { z } from 'zod';
import type { ListSection } from '@/components/Screen';
import { api } from '@/lib/api';
import { capitalize, MONTHS } from '@/lib/calendar';
import { isCivilDate } from '@/lib/format';

/** Feriado (GET /holidays). `date` é o dia puro, sem fuso. */
export interface Holiday {
  id: string;
  date: string;
  name: string;
  scope: string;
  uf: string | null;
  city: string | null;
  /** Nacional: entra sozinho e não pode ser removido. */
  isNational: boolean;
}

export const holidaysQuery = (year: number) =>
  queryOptions({
    queryKey: ['holidays', year],
    queryFn: ({ signal }) => api.get<Holiday[]>('/holidays', { year }, { signal }),
  });

const SCOPE_LABEL: Record<string, string> = {
  NACIONAL: 'Nacional',
  FORENSE: 'Forense',
  MUNICIPAL: 'Municipal',
  ESTADUAL: 'Estadual',
};
export const scopeLabel = (scope: string) => SCOPE_LABEL[scope] ?? scope;

/** Abrangências que o escritório pode cadastrar. */
export const SCOPES = [
  { value: 'FORENSE', label: 'Forense (tribunal ou comarca)' },
  { value: 'MUNICIPAL', label: 'Municipal' },
  { value: 'ESTADUAL', label: 'Estadual' },
];

/** "Campinas/SP" */
export const placeText = ({ city, uf }: Pick<Holiday, 'city' | 'uf'>) => [city, uf].filter(Boolean).join('/');

/** Feriados do ano por mês, na ordem em que vieram. */
export function byMonth(holidays: Holiday[]): ListSection<Holiday>[] {
  const sections = new Map<string, ListSection<Holiday>>();
  for (const holiday of holidays) {
    const key = holiday.date.slice(0, 7);
    const section = sections.get(key) ?? {
      key,
      title: capitalize(MONTHS[Number(key.slice(5)) - 1]),
      data: [],
    };
    section.data.push(holiday);
    sections.set(key, section);
  }
  return [...sections.values()];
}

// ---------------------------------------------------------------- formulário

/** Abrangência e local do último cadastro: o próximo feriado da mesma comarca abre já preenchido. */
export interface HolidayPlace {
  scope: string;
  uf: string;
  city: string;
}

/** Fica no conjunto de consultas da sessão: outro escritório, ou outra pessoa, começa em branco. */
export const LAST_PLACE_KEY = ['holidays', 'last-place'];

export interface HolidayValues extends HolidayPlace {
  name: string;
  date: string | null;
}

export const holidayValues = (place?: HolidayPlace): HolidayValues => ({
  name: '',
  date: null,
  scope: 'FORENSE',
  uf: '',
  city: '',
  ...place,
});

const schema = z.object({
  name: z.string().trim().min(1, 'Obrigatório').max(120, 'Máximo de 120 caracteres'),
  date: z.string('Informe a data').refine(isCivilDate, 'Informe a data'),
  scope: z.string(),
  uf: z.string().nullable(),
  city: z.string().nullable(),
});

export const parseHoliday = ({ uf, city, ...values }: HolidayValues) =>
  schema.safeParse({ ...values, uf: uf || null, city: city.trim() || null });
