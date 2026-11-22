import { useId, useImperativeHandle, useRef, useState, type ComponentProps, type ReactNode, type RefObject } from 'react';
import { CalendarIcon, ChevronLeftIcon, ChevronRightIcon } from '@orvya/ui/icons';
import { Button } from '@orvya/ui/shadcn/button';
import { Popover, PopoverAnchor, PopoverContent } from '@orvya/ui/shadcn/popover';
import { TextInput } from './Form';
import { DateTimeCalendar, MiniCalendar } from './MiniCalendar';

/** Âncora, borda e retorno de foco comuns aos calendários de formulário. */
export function CalendarField({ input, open, setOpen, label, focusCalendar, className, field, children }: {
  input: RefObject<HTMLInputElement | null>;
  open: boolean;
  setOpen: (value: boolean) => void;
  label: string;
  focusCalendar?: boolean;
  className?: string;
  field: (controls: { 'aria-expanded': boolean; 'aria-controls'?: string; 'aria-haspopup': 'dialog'; icon: ReactNode; iconLabel: string; onIconClick: () => void }) => ReactNode;
  children: (finish: () => void) => ReactNode;
}) {
  const anchor = useRef<HTMLDivElement>(null);
  const restore = useRef(false);
  const id = useId();
  function finish() {
    restore.current = true;
    setOpen(false);
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <div ref={anchor} data-calendar-field="" className={className}>
          {field({ 'aria-expanded': open, 'aria-controls': open ? id : undefined, 'aria-haspopup': 'dialog',
            icon: <CalendarIcon />, iconLabel: 'Abrir calendário', onIconClick: () => setOpen(!open) })}
        </div>
      </PopoverAnchor>
      <PopoverContent fieldAnchor={anchor} id={id} align="start" data-popover="" data-overlay-layer="" aria-label={label}
        collisionPadding={8} className="w-auto max-h-(--radix-popover-content-available-height) max-w-[calc(100vw-1rem)] overflow-auto p-0"
        onOpenAutoFocus={(event) => { if (!focusCalendar) event.preventDefault(); }}
        onInteractOutside={(event) => { if (anchor.current?.contains(event.target as Node)) event.preventDefault(); }}
        onEscapeKeyDown={() => { restore.current = true; }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (restore.current) input.current?.focus({ preventScroll: true });
          restore.current = false;
        }}>
        {open && children(finish)}
      </PopoverContent>
    </Popover>
  );
}

const months = Array.from({ length: 12 }, (_, month) =>
  new Date(2000, month, 1).toLocaleString('pt-BR', { month: 'long' }));

function MonthCalendar({ value, select }: { value: string; select: (month: string) => void }) {
  const [year, setYear] = useState(() => Number(value.slice(0, 4)) || new Date().getFullYear());
  return (
    <div className="grid gap-2 p-2">
      <div className="flex items-center justify-between">
        <Button type="button" size="icon-sm" variant="ghost" aria-label="Ano anterior" disabled={year <= 1} onClick={() => setYear(year - 1)}><ChevronLeftIcon /></Button>
        <span aria-live="polite">{year}</span>
        <Button type="button" size="icon-sm" variant="ghost" aria-label="Próximo ano" disabled={year >= 9999} onClick={() => setYear(year + 1)}><ChevronRightIcon /></Button>
      </div>
      <div className="grid grid-cols-3 gap-1">
        {months.map((name, index) => {
          const month = `${String(year).padStart(4, '0')}-${String(index + 1).padStart(2, '0')}`;
          return <Button key={name} type="button" size="sm" variant={month === value ? 'secondary' : 'ghost'}
            aria-pressed={month === value} onClick={() => select(month)}>{name}</Button>;
        })}
      </div>
    </div>
  );
}

/** Campos ISO editáveis conservam os segmentos e a validação nativos e abrem o painel do app. */
export function CalendarInput({ value = '', onChange, type, className, min, max, ...props }: Omit<ComponentProps<typeof TextInput>,
  'type' | 'value' | 'onChange' | 'min' | 'max'> & {
    type: 'date' | 'datetime-local' | 'month'; value?: string; onChange: (value: string) => void; min?: string; max?: string;
  }) {
  const input = useRef<HTMLInputElement>(null);
  useImperativeHandle(props.ref, () => input.current!, []);
  const [open, setOpen] = useState(false);
  const label = type === 'month' ? 'Escolher mês' : type === 'date' ? 'Escolher data' : 'Escolher data e horário';
  const [day, time] = value.split('T');
  return (
    <CalendarField input={input} label={label} open={open && !props.disabled && !props.readOnly} setOpen={setOpen}
      focusCalendar className={className} field={controls => (
        <TextInput {...props} {...controls} ref={input} type={type} min={min} max={max} value={value}
          onChange={event => onChange(event.currentTarget.value)}
          onClick={event => {
            props.onClick?.(event);
            if (event.defaultPrevented) return;
            event.preventDefault();
            if (window.matchMedia?.('(pointer: coarse)').matches) setOpen(true);
          }}
          onKeyDown={event => {
            props.onKeyDown?.(event);
            if (event.defaultPrevented) return;
            if (event.key === 'F4' || event.key === ' ' || (event.altKey && event.key === 'ArrowDown')) {
              event.preventDefault();
              setOpen(true);
            }
          }} />
      )}>
      {finish => {
        const select = (next: string) => { onChange(next); finish(); };
        if (type === 'month') return <MonthCalendar value={value} select={select} />;
        if (type === 'datetime-local') return <DateTimeCalendar value={day || null}
          timeFields={[{ label: 'Horário', value: time ?? '', required: true }]}
          onApply={(date, [clock]) => select(`${date}T${clock}`)} />;
        return <MiniCalendar value={day || null} min={min} max={max} onSelect={select} />;
      }}
    </CalendarField>
  );
}
