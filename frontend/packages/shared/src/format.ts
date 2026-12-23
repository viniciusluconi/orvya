// Formatação pt-BR (doc 01 §5.1): datas dd/mm/aaaa, HH:mm, moeda R$, fuso do usuário (America/Sao_Paulo). Usada pelo app
// web (`@/lib/format`) e pelo app móvel; fora do índice do pacote porque os nomes são curtos (`date`, `time`).
export let TZ = 'America/Sao_Paulo';
export function setTimeZone(zone?: string | null) {
  try {
    new Intl.DateTimeFormat('pt-BR', { timeZone: zone || 'America/Sao_Paulo' }).format();
    TZ = zone || 'America/Sao_Paulo';
  } catch {
    TZ = 'America/Sao_Paulo';
  }
}
export function isCivilDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value;
}
const partsAt = (value: Date) =>
  Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: TZ,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(value)
      .map(({ type, value }) => [type, value]),
  );
export { formatBRL as money } from './money';

/**
 * Datas → dd/mm/aaaa. Datas puras (YYYY-MM-DD ou ISO meia-noite UTC, como `@db.Date`) mantêm o dia
 * civil; demais instantes (createdAt, updatedAt…) usam o dia no fuso do usuário, como `dateTime`.
 */
export function date(v?: string | Date | null): string {
  if (!v) return '';
  const s = typeof v === 'string' ? v : Number.isFinite(v.getTime()) ? v.toISOString() : '';
  const civil = /^(\d{4})-(\d{2})-(\d{2})(?:T00:00(?::00(?:\.0+)?)?(?:Z|[+-]00:?00)?)?$/.exec(s);
  if (civil) return `${civil[3]}/${civil[2]}/${civil[1]}`;
  const instant = /^\d{4}-\d{2}-\d{2}T/.test(s) ? new Date(s) : null;
  if (instant && Number.isFinite(instant.getTime())) {
    const p = partsAt(instant);
    return `${p.day}/${p.month}/${p.year}`;
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

/** Instantes (ISO UTC) → dd/mm/aaaa HH:mm no fuso do usuário. */
export function dateTime(v?: string | Date | null): string {
  if (!v) return '';
  return new Date(v).toLocaleString('pt-BR', {
    timeZone: TZ,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function time(v?: string | Date | null): string {
  if (!v) return '';
  return new Date(v).toLocaleTimeString('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
}

/** "Atualizado às 18h38" (doc 01 §3.17). */
export function updatedAt(v?: string | Date | null): string {
  if (!v) return '';
  return `Atualizado às ${time(v).replace(':', 'h')}`;
}

/** Soma dias a uma data civil (YYYY-MM-DD). */
export function addDaysIso(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Quantidade com o substantivo no número certo: `plural(1, 'processo', 'processos')` → "1 processo". */
export const plural = (n: number, one: string, many: string) =>
  `${n.toLocaleString('pt-BR')} ${n === 1 ? one : many}`;

export function relative(v?: string | Date | null): string {
  if (!v) return '';
  const diff = (Date.now() - new Date(v).getTime()) / 1000;
  if (diff < 60) return 'agora';
  if (diff < 3600) return `há ${Math.floor(diff / 60)} min`;
  if (diff < 86400) return `há ${Math.floor(diff / 3600)} h`;
  if (diff < 86400 * 30) return `há ${plural(Math.floor(diff / 86400), 'dia', 'dias')}`;
  return date(new Date(v).toISOString());
}

/** ISO date (YYYY-MM-DD) de hoje no fuso do usuário. */
export function todayIso(): string {
  const p = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  return p;
}

/** Combina data (YYYY-MM-DD) + hora (HH:mm) no fuso do usuário → ISO UTC. */
export function combineDateTime(dateIso: string, hhmm: string): string {
  if (!isCivilDate(dateIso) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(hhmm || '00:00'))
    throw new Error('Data ou horário inválido.');
  const desired = Date.parse(`${dateIso}T${hhmm || '00:00'}:00Z`);
  let candidate = desired;
  for (let i = 0; i < 4; i++) {
    const p = partsAt(new Date(candidate));
    const observed = Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:00Z`);
    const correction = desired - observed;
    if (!correction) return new Date(candidate).toISOString();
    candidate += correction;
  }
  throw new Error('Este horário não existe no fuso selecionado.');
}

/** ISO UTC → data e hora civis no fuso efetivo. */
export function splitDateTime(iso?: string | null): { date: string; time: string } {
  if (!iso || !Number.isFinite(new Date(iso).getTime())) return { date: '', time: '' };
  const p = partsAt(new Date(iso));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

export const hhmmToMinutes = (v: string) => {
  if (!/^\d{1,2}:[0-5]\d$/.test(v)) return NaN;
  const [h, m] = v.split(':').map(Number);
  return h * 60 + m;
};
const sizeNumber = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
/** Tamanho de arquivo em KB, MB ou GB com vírgula decimal e sem ",0" (25 MB, 2,5 MB). */
export const bytes = (n: number) =>
  n >= 1024 ** 3
    ? `${sizeNumber.format(n / 1024 ** 3)} GB`
    : n >= 1024 ** 2
      ? `${sizeNumber.format(n / 1024 ** 2)} MB`
      : `${Math.ceil(n / 1024)} KB`;
