import {
  useId,
  useImperativeHandle,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
  type RefObject,
} from 'react';
import { CalendarIcon, ChevronLeftIcon, ChevronRightIcon } from '@orvya/ui/icons';
import { Button } from '@orvya/ui/shadcn/button';
import { Popover, PopoverAnchor, PopoverContent } from '@orvya/ui/shadcn/popover';
import { DateTimeTextInput } from './DateTimeTextInput';
import { isLocalDateTime, isoToBr, brToIso } from '../masks';
import { TextInput } from './Form';
import { IconButton } from './Button';
import { DateTimeCalendar, MiniCalendar } from './MiniCalendar';

/** Âncora, borda e retorno de foco comuns aos calendários de formulário. */
export function CalendarField({
  input,
  open,
  setOpen,
  label,
  readOnly,
  focusCalendar,
  className,
  field,
  children,
}: {
  input: RefObject<HTMLInputElement | null>;
  open: boolean;
  setOpen: (value: boolean) => void;
  label: string;
  readOnly?: boolean;
  focusCalendar?: boolean;
  className?: string;
  field: (controls: {
    'aria-expanded'?: boolean;
    'aria-controls'?: string;
    'aria-haspopup'?: 'dialog';
    icon: ReactNode;
    iconLabel?: string;
    onIconClick?: () => void;
  }) => ReactNode;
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
          {field(
            readOnly
              ? { icon: <CalendarIcon /> }
              : {
                  'aria-expanded': open,
                  'aria-controls': open ? id : undefined,
                  'aria-haspopup': 'dialog',
                  icon: <CalendarIcon />,
                  iconLabel: 'Abrir calendário',
                  onIconClick: () => setOpen(!open),
                },
          )}
        </div>
      </PopoverAnchor>
      <PopoverContent
        fieldAnchor={anchor}
        id={id}
        align="start"
        data-popover=""
        data-overlay-layer=""
        aria-label={label}
        collisionPadding={8}
        className="w-auto max-h-(--radix-popover-content-available-height) max-w-[calc(100vw-1rem)] overflow-auto p-0"
        onOpenAutoFocus={(event) => {
          if (!focusCalendar) event.preventDefault();
        }}
        onInteractOutside={(event) => {
          if (anchor.current?.contains(event.target as Node)) event.preventDefault();
        }}
        onEscapeKeyDown={() => {
          restore.current = true;
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (restore.current) input.current?.focus({ preventScroll: true });
          restore.current = false;
        }}
      >
        {open && children(finish)}
      </PopoverContent>
    </Popover>
  );
}

const months = Array.from({ length: 12 }, (_, month) =>
  new Date(2000, month, 1).toLocaleString('pt-BR', { month: 'long' }),
);

function MonthCalendar({
  value,
  min,
  max,
  select,
}: {
  value: string;
  min?: string;
  max?: string;
  select: (month: string) => void;
}) {
  const validMonth = (v?: string) =>
    v && /^\d{4}-(0[1-9]|1[0-2])$/.test(v) && Number(v.slice(0, 4)) > 0 ? v : undefined;
  const lower = validMonth(min);
  const upper = validMonth(max);
  const firstYear = lower ? Number(lower.slice(0, 4)) : 1;
  const lastYear = upper ? Number(upper.slice(0, 4)) : 9999;
  const [year, setYear] = useState(() =>
    Math.max(firstYear, Math.min(lastYear, Number(value.slice(0, 4)) || new Date().getFullYear())),
  );
  return (
    <div className="grid gap-2 p-2">
      <div className="flex items-center justify-between">
        <IconButton label="Ano anterior" disabled={year <= firstYear} onClick={() => setYear(year - 1)}>
          <ChevronLeftIcon />
        </IconButton>
        <span aria-live="polite">{year}</span>
        <IconButton label="Próximo ano" disabled={year >= lastYear} onClick={() => setYear(year + 1)}>
          <ChevronRightIcon />
        </IconButton>
      </div>
      <div className="grid grid-cols-3 gap-1">
        {months.map((name, index) => {
          const month = `${String(year).padStart(4, '0')}-${String(index + 1).padStart(2, '0')}`;
          return (
            <Button
              key={name}
              type="button"
              size="sm"
              variant={month === value ? 'secondary' : 'ghost'}
              aria-pressed={month === value}
              disabled={(!!lower && month < lower) || (!!upper && month > upper)}
              onClick={() => select(month)}
            >
              {name}
            </Button>
          );
        })}
      </div>
    </div>
  );
}

/** Datas e meses nativos e data/hora local com máscara brasileira. */
export function CalendarInput({
  value = '',
  onChange,
  type,
  className,
  min,
  max,
  ...props
}: Omit<ComponentProps<typeof TextInput>, 'type' | 'value' | 'onChange' | 'min' | 'max'> & {
  type: 'date' | 'datetime-local' | 'month';
  value?: string;
  onChange: (value: string) => void;
  min?: string;
  max?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  useImperativeHandle(props.ref, () => input.current!, []);
  const [open, setOpen] = useState(false);
  const label =
    type === 'month' ? 'Escolher mês' : type === 'date' ? 'Escolher data' : 'Escolher data e horário';
  const [day, time] = value.split('T');
  const invalidDateTime =
    type === 'datetime-local' &&
    !!value &&
    (!isLocalDateTime(value) || (!!min && value < min) || (!!max && value > max));
  return (
    <CalendarField
      input={input}
      label={label}
      readOnly={props.readOnly}
      open={open && !props.disabled && !props.readOnly}
      setOpen={setOpen}
      focusCalendar
      className={className}
      field={(controls) =>
        type === 'datetime-local' ? (
          <DateTimeTextInput
            {...props}
            {...controls}
            ref={input}
            day={day}
            clock={time ?? ''}
            invalid={invalidDateTime || props.invalid}
            onKeyDown={(event) => {
              props.onKeyDown?.(event);
              if (
                !props.readOnly &&
                !event.defaultPrevented &&
                (event.key === 'F4' || (event.altKey && event.key === 'ArrowDown'))
              ) {
                event.preventDefault();
                setOpen(true);
              }
            }}
            onChange={(date, clock) => onChange(date ? `${date}T${clock}` : '')}
          />
        ) : (
          <TextInput
            {...props}
            {...controls}
            ref={input}
            type={type}
            min={min}
            max={max}
            value={value}
            onChange={(event) => onChange(event.currentTarget.value)}
            onClick={(event) => {
              props.onClick?.(event);
              if (props.readOnly || event.defaultPrevented) return;
              event.preventDefault();
              if (window.matchMedia?.('(pointer: coarse)').matches) setOpen(true);
            }}
            onKeyDown={(event) => {
              props.onKeyDown?.(event);
              if (props.readOnly || event.defaultPrevented) return;
              if (event.key === 'F4' || event.key === ' ' || (event.altKey && event.key === 'ArrowDown')) {
                event.preventDefault();
                setOpen(true);
              }
            }}
          />
        )
      }
    >
      {(finish) => {
        const select = (next: string) => {
          onChange(next);
          finish();
        };
        if (type === 'month') return <MonthCalendar value={value} min={min} max={max} select={select} />;
        if (type === 'datetime-local')
          return (
            <DateTimeCalendar
              value={brToIso(isoToBr(day))}
              min={min?.slice(0, 10)}
              max={max?.slice(0, 10)}
              timeFields={[{ label: 'Horário', value: time ?? '', required: true }]}
              onApply={(date, [clock]) => select(`${date}T${clock}`)}
            />
          );
        return <MiniCalendar value={day || null} min={min} max={max} onSelect={select} />;
      }}
    </CalendarField>
  );
}
