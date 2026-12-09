import { createContext, useContext, useEffect, useState, type ComponentProps } from 'react';
import { ptBR } from 'react-day-picker/locale';
import { Calendar, CalendarDayButton } from '@orvya/ui/shadcn/calendar';
import { Button } from '@orvya/ui/shadcn/button';
import { DateTimeTextInput } from './DateTimeTextInput';
import { brToIso, isoToBr, isClockTime, masks } from '../masks';
import { Input } from '@orvya/ui/shadcn/input';
import { cn } from '@orvya/ui/lib/utils';
import { Badge, CORNER_COUNTER, Counter } from './Chips';

export const CalendarTimeZone = createContext('America/Sao_Paulo');
const DOW = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const pad = (n: number) => String(n).padStart(2, '0');
const isoOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** Datas do calendário são locais ao meio-dia, para que o ISO não mude com o horário de verão. */
const dateOf = (iso: string) => new Date(`${iso}T12:00:00`);
const monthOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), 1);
const capitalize = (text: string) => text.charAt(0).toLocaleUpperCase('pt-BR') + text.slice(1);
const plural = (count: number) => (count === 1 ? '1 compromisso' : `${count} compromissos`);

/** Título à esquerda e setas à direita, usados no tamanho `lg`; as demais peças seguem o Calendar do shadcn. */
const LG_CLASS_NAMES = {
  nav: 'absolute right-0 top-0 flex items-center gap-1 [&_button]:hover:bg-transparent dark:[&_button]:hover:bg-transparent',
  month_caption: 'flex h-(--cell-size) w-full items-center pr-[calc(var(--cell-size)*2)]',
  caption_label: 'flex items-start gap-0.5 text-lg font-normal whitespace-nowrap select-none',
  weekday: 'flex-1 text-xs font-medium capitalize text-muted-foreground select-none',
  week: 'mt-2 flex w-full gap-1',
  weekdays: 'flex gap-1',
};

/** Tamanho e contagens chegam por contexto: os componentes do DayPicker precisam manter a identidade entre renders. */
const CalendarLook = createContext<{
  large: boolean;
  counts?: Record<string, number>;
  total: number;
  showMonthCount: boolean;
}>({ large: false, total: 0, showMonthCount: true });

/** Dia com os mesmos atributos do legado: `data-date` (ISO), `aria-pressed` e `aria-current`. */
function DayButton({ children, className, ...props }: ComponentProps<typeof CalendarDayButton>) {
  const { day, modifiers } = props;
  const { large, counts } = useContext(CalendarLook);
  const iso = isoOf(day.date);
  const count = modifiers.outside ? 0 : (counts?.[iso] ?? 0);
  return (
    <CalendarDayButton
      {...props}
      className={cn(
        className,
        // O dia fica em 400, como na agenda; o 600 fica com os dias da semana, como nos cabeçalhos de tabela.
        large && 'mx-auto size-8 min-w-0 text-sm [&>[data-slot=button-label]]:text-sm',
        large && modifiers.outside && !modifiers.today && 'text-muted-foreground/70',
      )}
      data-date={iso}
      aria-pressed={!!modifiers.selected}
    >
      {children}
      {/* Contador do canto do dia, no neutro do Counter: a quantidade informa, sem o alarme do vermelho em todo o mês. */}
      {count > 0 && (
        <Counter
          value={count}
          tone="neutral"
          className={cn('pointer-events-none absolute -top-1.5 -right-1.5 z-10', CORNER_COUNTER)}
        />
      )}
    </CalendarDayButton>
  );
}

/** Mês por extenso com o total de compromissos do mês. */
function CaptionLabel({ children, ...props }: ComponentProps<'span'>) {
  const { total, showMonthCount } = useContext(CalendarLook);
  return (
    <span {...props}>
      {children}
      {showMonthCount && total > 0 && (
        <>
          <Counter value={total} tone="neutral" />
          <span className="sr-only">{total === 1 ? 'compromisso' : 'compromissos'} no mês</span>
        </>
      )}
    </span>
  );
}

/** Calendário mensal (Calendar do shadcn, pt-BR, semana começando no domingo), com atalhos opcionais. */
export function MiniCalendar({
  value,
  onSelect,
  shortcuts,
  min,
  max,
  size = 'default',
  counts,
  showMonthCount = true,
  onMonthChange,
  fill,
}: {
  /** Ocupa a largura do contêiner, com a grade centralizada (no calendário com horário, mais largo que a grade). */
  fill?: boolean;
  value: string | null;
  onSelect: (iso: string) => void;
  shortcuts?: { label: string; iso: string | null }[];
  size?: 'default' | 'lg';
  min?: string;
  max?: string;
  /** Marcadores por dia (ISO), somados no título do mês. */
  counts?: Record<string, number>;
  /** Mostra o contador de compromissos ao lado do mês e ano. */
  showMonthCount?: boolean;
  /** Recebe o mês visível (`AAAA-MM`). */
  onMonthChange?: (month: string) => void;
}) {
  const zone = useContext(CalendarTimeZone);
  // "Hoje" segue o fuso do escritório/usuário, não o do navegador.
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const selected = value && Number.isFinite(dateOf(value).getTime()) ? dateOf(value) : undefined;
  const [month, setMonth] = useState(() => monthOf(selected ?? dateOf(today)));
  useEffect(() => {
    if (!value) return;
    const date = dateOf(value);
    if (Number.isFinite(date.getTime())) setMonth(monthOf(date));
  }, [value]);
  useEffect(() => {
    onMonthChange?.(isoOf(month).slice(0, 7));
  }, [month, onMonthChange]);
  const outsideLimits = (iso: string) => (min !== undefined && iso < min) || (!!max && iso > max);
  const large = size === 'lg';
  const prefix = `${isoOf(month).slice(0, 7)}-`;
  const total = Object.entries(counts ?? {}).reduce(
    (sum, [iso, count]) => (iso.startsWith(prefix) ? sum + count : sum),
    0,
  );
  return (
    <div className={cn('max-w-full select-none', fill ? 'w-full' : 'w-fit')}>
      <CalendarLook.Provider value={{ large, counts, total, showMonthCount }}>
        <Calendar
          className={cn(
            large && '[--cell-size:--spacing(8)] min-[360px]:[--cell-size:--spacing(9)] p-3',
            fill && 'mx-auto w-fit',
          )}
          classNames={large ? LG_CLASS_NAMES : undefined}
          mode="single"
          locale={ptBR}
          weekStartsOn={0}
          fixedWeeks
          today={dateOf(today)}
          month={month}
          onMonthChange={setMonth}
          selected={selected}
          disabled={min || max ? (day) => outsideLimits(isoOf(day)) : undefined}
          // A seleção é publicada em todo clique (inclusive no dia já escolhido), como no legado.
          onSelect={() => undefined}
          onDayClick={(day, modifiers) => {
            if (!modifiers.disabled) onSelect(isoOf(day));
          }}
          labels={{
            labelPrevious: () => 'Mês anterior',
            labelNext: () => 'Próximo mês',
            labelDayButton: (date, modifiers) => {
              const label = date.toLocaleDateString('pt-BR', {
                day: 'numeric',
                month: 'long',
                year: 'numeric',
              });
              const count = modifiers.outside ? 0 : counts?.[isoOf(date)];
              return count ? `${label}, ${plural(count)}` : label;
            },
          }}
          formatters={{
            formatCaption: (date) =>
              capitalize(
                large
                  ? `${date.toLocaleDateString('pt-BR', { month: 'long' })} ${date.getFullYear()}`
                  : date.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }),
              ),
            formatWeekdayName: (date) => DOW[date.getDay()],
          }}
          components={{ DayButton, CaptionLabel }}
        />
      </CalendarLook.Provider>
      {shortcuts && (
        // Atalhos no tamanho dos badges (27/11/2026), clicáveis.
        <div className="flex flex-wrap gap-1.5 border-t border-border px-3 py-2">
          {shortcuts.map(
            ({ label, iso }) =>
              iso && (
                <Badge key={label} asChild>
                  <button type="button" disabled={outsideLimits(iso)} onClick={() => onSelect(iso)}>
                    {label}
                  </button>
                </Badge>
              ),
          )}
        </div>
      )}
    </div>
  );
}

export interface CalendarTimeField {
  label: string;
  value: string;
  required?: boolean;
}

/** Mantém a data e os horários em edição até a confirmação no próprio calendário. */
export function DateTimeCalendar({
  value,
  shortcuts,
  timeFields,
  onApply,
  editableDate,
  min,
  max,
}: {
  value: string | null;
  shortcuts?: ComponentProps<typeof MiniCalendar>['shortcuts'];
  timeFields: CalendarTimeField[];
  editableDate?: boolean;
  min?: string;
  max?: string;
  onApply: (day: string, times: string[]) => void;
}) {
  const [day, setDay] = useState(value);
  const [times, setTimes] = useState(() => timeFields.map(({ value }) => (isClockTime(value) ? value : '')));
  const validDay = brToIso(isoToBr(day));
  const canApply =
    !!validDay &&
    !(min && validDay < min) &&
    !(max && validDay > max) &&
    timeFields.every((field, index) => (times[index] ? isClockTime(times[index]) : !field.required));
  const setClock = (index: number, value: string) =>
    setTimes((current) => current.map((time, i) => (i === index ? value : time)));
  return (
    <div className="w-fit max-w-full">
      <MiniCalendar fill value={validDay} onSelect={setDay} shortcuts={shortcuts} min={min} max={max} />
      <div className="grid gap-2 border-t border-border px-3 pt-2.5 pb-2">
        <div className="flex gap-2">
          {timeFields.map((field, index) => (
            <label key={field.label} className="grid min-w-0 flex-1 gap-1 text-sm">
              {editableDate && index === 0 ? 'Data e hora' : field.label}
              {editableDate && index === 0 ? (
                <DateTimeTextInput
                  day={day}
                  clock={times[index]}
                  required={field.required}
                  onChange={(date, time) => {
                    setDay(date);
                    setClock(index, time);
                  }}
                />
              ) : (
                <Input
                  inputMode="numeric"
                  placeholder="hh:mm"
                  required={field.required}
                  value={times[index]}
                  onChange={(event) => setClock(index, masks.time(event.currentTarget.value))}
                />
              )}
            </label>
          ))}
        </div>
        {/* "Aplicar" só em texto, como nos modais (styles/global.css, `data-text-actions`). */}
        <div data-text-actions="" className="flex justify-end">
          <Button type="button" size="xs" disabled={!canApply} onClick={() => day && onApply(day, times)}>
            Aplicar
          </Button>
        </div>
      </div>
    </div>
  );
}

export const addDaysIso = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + n);
  return isoOf(d);
};
export const nextWeekdayIso = (weekday: number, from?: string) => {
  const d = from ? dateOf(from) : new Date();
  d.setDate(d.getDate() + ((7 + weekday - d.getDay()) % 7 || 7));
  return isoOf(d);
};
