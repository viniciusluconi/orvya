import { forwardRef, useContext, useEffect, useId, useRef, useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { CalendarIcon } from '@orvya/ui/icons';
import { ptBR } from 'react-day-picker/locale';
import { Calendar } from '@orvya/ui/shadcn/calendar';
import { Popover, PopoverAnchor, PopoverContent } from '@orvya/ui/shadcn/popover';
import { brToIso, decimalToMoneyInput, formatMoneyInput, isoToBr, masks, moneyInputToDecimal, pastedMoneyToDecimal, type MaskName } from '../masks';
import { TextInput } from './Form';
import { CalendarTimeZone, DateTimeCalendar, type CalendarTimeField } from './MiniCalendar';

type BaseProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & { invalid?: boolean; leadingIcon?: ReactNode };

/**
 * Campo com máscara (CPF, CNPJ, CEP, telefone, CNJ...): formata enquanto se digita ou ao colar. Valor recebido só com
 * dígitos (CPF/CNPJ gravados sem pontuação) também aparece formatado; textos antigos em outro formato ficam como estão.
 * Telefone abre o teclado de telefone do celular; as demais máscaras, o numérico.
 */
export const MaskedInput = forwardRef<HTMLInputElement, BaseProps & { mask: MaskName; value: string; onChange: (v: string) => void }>(
  function MaskedInput({ mask, value, onChange, ...rest }, ref) {
    const shown = value && /^\d+$/.test(value) ? masks[mask](value) : (value ?? '');
    return <TextInput ref={ref} inputMode={mask === 'phone' || mask === 'phoneWithDdi' ? 'tel' : 'numeric'} value={shown} onChange={(e) => onChange(masks[mask](e.target.value))} {...rest} />;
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

/** "R$" à frente dos valores em reais; percentuais trocam por "%" via `leadingIcon`. */
const brlAddon = <span className="text-sm text-muted-foreground">R$</span>;

/**
 * Moeda pt-BR ("R$ 1.234,56"): valor externo em decimal string ("1234.56"). A digitação entra como centavos; o texto
 * colado sobre o campo inteiro vale como reais ("1500" → 1.500,00). `allowNegative` aceita "-" no início.
 */
export function MoneyInput({ value, onChange, allowNegative = false, leadingIcon = brlAddon, onPaste, ...rest }: BaseProps & { value: string | null | undefined; onChange: (v: string | null) => void; allowNegative?: boolean }) {
  const [text, setText] = useState(signedMoneyText(value, allowNegative));
  useEffect(() => {
    if (signedMoneyDecimal(text) !== (value ? Number(value).toFixed(2) : null)) setText(signedMoneyText(value, allowNegative));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  const update = (next: string) => {
    setText(next);
    onChange(signedMoneyDecimal(next));
  };
  return (
    <TextInput
      // O teclado numérico do celular não tem "-": campos com sinal usam o teclado de texto.
      inputMode={allowNegative ? 'text' : 'numeric'}
      placeholder="0,00"
      leadingIcon={leadingIcon}
      value={text}
      onChange={(e) => {
        const negative = allowNegative && e.target.value.trim().startsWith('-');
        const digitsText = formatMoneyInput(e.target.value);
        update(negative ? `-${digitsText}` : digitsText);
      }}
      onPaste={(e) => {
        onPaste?.(e);
        const field = e.currentTarget;
        const replacesAll = field.selectionStart === 0 && field.selectionEnd === field.value.length;
        const decimal = pastedMoneyToDecimal(e.clipboardData.getData('text'), allowNegative);
        // Colagem no meio do texto segue a digitação (centavos).
        if (e.defaultPrevented || !replacesAll || decimal === null) return;
        e.preventDefault();
        update(signedMoneyText(decimal, allowNegative));
      }}
      {...rest}
    />
  );
}

const pctAddon = <span className="text-sm text-muted-foreground">%</span>;

/** Percentual com duas casas, no mesmo campo dos valores, com "%" à frente: valor externo em decimal string ("12.50"). */
export function PercentInput(props: Omit<Parameters<typeof MoneyInput>[0], 'leadingIcon'>) {
  return <MoneyInput {...props} leadingIcon={pctAddon} />;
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
  value, onChange, timeFields, placeholder = 'Digite a data', ...rest
}: BaseProps & {
  value: string | null | undefined;
  onChange: (v: string | null) => void;
  timeFields?: (CalendarTimeField & { onChange: (value: string) => void })[];
}) {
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
  const selectDay = (iso: string) => {
    onChange(iso);
    setText(isoToBr(iso));
    returnFocus.current = true;
    setOpen(false);
  };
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
                if (timeFields?.length) setOpen(false);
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
        aria-label={timeFields?.length ? 'Escolher data e horário' : undefined}
        className="z-50 max-h-(--radix-popover-content-available-height) w-auto overflow-y-auto p-0"
        onOpenAutoFocus={(event) => { if (!timeFields?.length) event.preventDefault(); }}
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
        {timeFields?.length ? open && (
          <DateTimeCalendar value={parsed.value} timeFields={timeFields} onApply={(day, times) => {
            selectDay(day);
            timeFields.forEach((field, index) => field.onChange(times[index]));
          }} />
        ) : (
          <Calendar
            mode="single"
            required
            locale={ptBR}
            today={today}
            selected={selected}
            month={month}
            onMonthChange={setMonth}
            onSelect={(date) => selectDay(dateToIso(date))}
          />
        )}
      </PopoverContent>
    </Popover>
  );
}

export function TimeInput({ value, onChange, ...rest }: BaseProps & { value: string; onChange: (v: string) => void }) {
  return <MaskedInput mask="time" placeholder="00:00" value={value} onChange={onChange} {...rest} />;
}
