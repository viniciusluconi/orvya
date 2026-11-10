import { formatInTimeZone } from 'date-fns-tz';
import type { PublicCourt } from '@prisma/client';
import { isDateKey } from '../../lib/dates';
import { brDateTime } from './html';

const ZONES: Partial<Record<PublicCourt, string>> = {
  TJAC: 'America/Rio_Branco',
  TJAM: 'America/Manaus',
  TJMT: 'America/Cuiaba',
  TJMS: 'America/Campo_Grande',
  TJRO: 'America/Porto_Velho',
  TJRR: 'America/Boa_Vista',
  // TRTs com sede fora do horário de Brasília (a API do PJe-JT pode trazer o instante com offset).
  TRT11: 'America/Manaus',
  TRT14: 'America/Porto_Velho',
  TRT23: 'America/Cuiaba',
  TRT24: 'America/Campo_Grande',
};

/** JSON com offset representa instante; JSON sem offset e HTML brasileiro representam hora civil. */
export function publicCourtDate(value: unknown, court: PublicCourt): string | null {
  if (typeof value !== 'string') return null;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) {
    const instant = new Date(value);
    if (!Number.isFinite(instant.getTime())) return null;
    return formatInTimeZone(instant, ZONES[court] ?? 'America/Sao_Paulo', "yyyy-MM-dd'T'HH:mm");
  }
  if (
    /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)?$/.test(value) &&
    isDateKey(value.slice(0, 10))
  )
    return value.slice(0, value.includes('T') ? 16 : 10);
  return brDateTime(value);
}
