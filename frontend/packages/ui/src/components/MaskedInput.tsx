import { forwardRef, useContext, useEffect, useId, useRef, useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { CalendarIcon } from '@orvya/ui/icons';
import { ptBR } from 'react-day-picker/locale';
import { Calendar } from '@orvya/ui/shadcn/calendar';
import { Popover, PopoverAnchor, PopoverContent } from '@orvya/ui/shadcn/popover';
import { brToIso, decimalToMoneyInput, formatMoneyInput, isoToBr, masks, moneyInputToDecimal, type MaskName } from '../masks';
import { TextInput } from './Form';
import { CalendarTimeZone } from './MiniCalendar';

type BaseProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & { invalid?: boolean; leadingIcon?: ReactNode };

export const MaskedInput = forwardRef<HTMLInputElement, BaseProps & { mask: MaskName; value: string; onChange: (v: string) => void }>(
  function MaskedInput({ mask, value, onChange, ...rest }, ref) {
    return <TextInput ref={ref} inputMode="numeric" value={value ?? ''} onChange={(e) => onChange(masks[mask](e.target.value))} {...rest} />;
  },
);

/** Moeda pt-BR com sinal opcional: "-" no início marca valor negativo (só quando o campo aceita, ex.: saldo inicial). */
const signedMoneyText = (value: string | null | undefined, allowNegative: boolean) => {
  const negative = allowNegative && value !== null && value !== undefined && Number(value) < 0;
  const text = decimalToMoneyInput(negative ? String(value).replace('-', '') : value);
  return negative && text ? `-${text}` : text;
};
const signedMoneyDecimal = (text: string) => {
  const decimal = moneyInputToDecimal(text);
  return decimal && text.trim().startsWith('-') && Number(decimal) !== 0 ? `-${decimal}` : decimal;
};

/** Moeda pt-BR: valor externo em decimal string ("1234.56"). `allowNegative` aceita "-" no início. */
export function MoneyInput({ value, onChange, allowNegative = false, ...rest }: BaseProps & { value: string | null | undefined; onChange: (v: string | null) => void; allowNegative?: boolean }) {
  const [text, setText] = useState(signedMoneyText(value, allowNegative));
  useEffect(() => {
    if (signedMoneyDecimal(text) !== (value ? Number(value).toFixed(2) : null)) setText(signedMoneyText(value, allowNegative));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <TextInput
      // O teclado numérico do celular não tem "-": campos com sinal usam o teclado de texto.
      inputMode={allowNegative ? 'text' : 'numeric'}
      placeholder="0,00"
      value={text}
      onChange={(e) => {
        const negative = allowNegative && e.target.value.trim().startsWith('-');
        const digitsText = formatMoneyInput(e.target.value);
        const t = negative ? `-${digitsText}` : digitsText;
        setText(t);
        onChange(signedMoneyDecimal(t));
      }}
      {...rest}
    />
  );
}

/** O texto inválido permanece no estado externo: nunca reutilize o ISO anterior. */
function parseDateInput(raw: string) {
  const value = brToIso(raw);
  return { raw, value, validity: !raw ? 'empty' : value ? 'valid' : raw.length < 10 ? 'partial' : 'invalid' } as const;
}

const pad = (n: number) => String(n).padStart(2, '0');
/** Datas civis trafegam como ISO; o calendário trabalha com meio-dia local para não cruzar a meia-noite. */
const isoToDate = (iso: string) => new Date(`${iso}T12:00:00`);
const dateToIso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Data civil; valores parciais/inválidos não são valores canônicos ISO. */
export function DateInput({
  value, onChange, placeholder = 'Digite a data', ...rest
}: BaseProps & { value: string | null | undefined; onChange: (v: string | null) => void }) {
  const display = (v: typeof value) => isoToBr(v) || v || '';
  const [text, setText] = useState(() => display(value));
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const returnFocus = useRef(false);
  const errorId = useId();
  const zone = useContext(CalendarTimeZone);
  const parsed = parseDateInput(text);
  const invalid = parsed.validity === 'partial' || parsed.validity === 'invalid';
  const message = invalid ? 'Informe uma data válida no formato dd/mm/aaaa.' : '';
  useEffect(() => { setText(display(value)); }, [value]);
  useEffect(() => {
    const node = input.current;
    node?.setCustomValidity(message);
    // noValidate desativa a validação nativa, mas não autoriza data inválida.
    const form = node?.form;
    const validate = (event: Event) => {
      if (!message || node?.disabled) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      node?.focus();
      node?.reportValidity();
    };
    form?.addEventListener('submit', validate, true);
    return () => form?.removeEventListener('submit', validate, true);
  }, [message]);
  // "Hoje" segue o fuso do escritório (CalendarTimeZone), como no MiniCalendar.
  const today = isoToDate(new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()));
  const selected = parsed.value ? isoToDate(parsed.value) : undefined;
  const [month, setMonth] = useState(() => selected ?? today);
  // Data digitada válida leva o calendário ao mês correspondente, como no MiniCalendar.
  useEffect(() => { if (parsed.value) setMonth(isoToDate(parsed.value)); }, [parsed.value]);
  return (
    <Popover open={open && !rest.disabled} onOpenChange={(next) => { if (!next) setOpen(false); }}>
      <div>
        <PopoverAnchor asChild>
          <div ref={anchor}>
            <TextInput
              {...rest}
              ref={input}
              inputMode="numeric"
              placeholder={placeholder}
              value={text}
              invalid={invalid || rest.invalid}
              aria-describedby={[rest['aria-describedby'], invalid ? errorId : null].filter(Boolean).join(' ') || undefined}
              icon={<CalendarIcon />}
              iconLabel="Abrir calendário"
              onIconClick={() => setOpen((o) => !o)}
              onChange={(e) => {
                const t = masks.date(e.target.value);
                setText(t);
                onChange(brToIso(t) ?? (t || null));
              }}
            />
          </div>
        </PopoverAnchor>
        {invalid && <span id={errorId} role="alert" className="text-xs text-destructive">{message}</span>}
      </div>
      <PopoverContent
        align="start"
        // Integra o painel à pilha de camadas do app: modais e popovers abertos por baixo ignoram Esc/Tab e cliques nele.
        data-popover=""
        data-overlay-layer=""
        className="z-50 w-auto p-0"
        onOpenAutoFocus={(event) => event.preventDefault()}
        onInteractOutside={(event) => {
          // Cliques no próprio campo (inclusive no botão que alterna o calendário) não fecham o painel.
          if (anchor.current?.contains(event.target as Node)) event.preventDefault();
        }}
        onEscapeKeyDown={() => { returnFocus.current = true; }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (returnFocus.current) input.current?.focus();
          returnFocus.current = false;
        }}
      >
        <Calendar
          mode="single"
          required
          locale={ptBR}
          today={today}
          selected={selected}
          month={month}
          onMonthChange={setMonth}
          onSelect={(date) => {
            const iso = dateToIso(date);
            onChange(iso);
            setText(isoToBr(iso));
            setOpen(false);
            input.current?.focus();
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

export function TimeInput({ value, onChange, ...rest }: BaseProps & { value: string; onChange: (v: string) => void }) {
  return <MaskedInput mask="time" placeholder="00:00" value={value} onChange={onChange} {...rest} />;
}
