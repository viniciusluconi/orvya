import {
  forwardRef,
  useEffect,
  useId,
  useRef,
  useState,
  type InputHTMLAttributes,
  type ReactNode,
} from 'react';
import { DateTimeTextInput } from './DateTimeTextInput';
import { CalendarField } from './CalendarInput';
import {
  brToIso,
  decimalToMoneyInput,
  formatMoneyInput,
  isClockTime,
  isoToBr,
  masks,
  moneyInputToDecimal,
  pastedMoneyToDecimal,
  type MaskName,
} from '../masks';
import { TextInput } from './Form';
import { MiniCalendar, DateTimeCalendar, type CalendarTimeField } from './MiniCalendar';

type BaseProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & {
  invalid?: boolean;
  leadingIcon?: ReactNode;
};

/**
 * Campo com máscara (CPF, CNPJ, CEP, telefone, CNJ...): formata enquanto se digita ou ao colar. Valor recebido sem
 * pontuação (CPF/CNPJ gravados) também aparece formatado; textos antigos em outro formato ficam como estão. Telefone abre
 * o teclado de telefone do celular; CNPJ, o de texto (o CNPJ novo tem letras); as demais máscaras, o numérico.
 */
export const MaskedInput = forwardRef<
  HTMLInputElement,
  BaseProps & { mask: MaskName; value: string; onChange: (v: string) => void }
>(function MaskedInput({ mask, value, onChange, ...rest }, ref) {
  const cnpj = mask === 'cnpj' || mask === 'cpfCnpj';
  const raw = /^\d+$/.test(value) || (cnpj && /^[0-9A-Z]{12}\d{2}$/.test(value));
  const shown = value && raw ? masks[mask](value) : (value ?? '');
  return (
    <TextInput
      ref={ref}
      inputMode={cnpj ? 'text' : mask === 'phone' || mask === 'phoneWithDdi' ? 'tel' : 'numeric'}
      autoCapitalize={cnpj ? 'characters' : undefined}
      value={shown}
      onChange={(e) => onChange(masks[mask](e.target.value))}
      {...rest}
    />
  );
});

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
export function MoneyInput({
  value,
  onChange,
  allowNegative = false,
  leadingIcon = brlAddon,
  onPaste,
  ...rest
}: BaseProps & {
  value: string | null | undefined;
  onChange: (v: string | null) => void;
  allowNegative?: boolean;
}) {
  const [text, setText] = useState(signedMoneyText(value, allowNegative));
  useEffect(() => {
    if (signedMoneyDecimal(text) !== (value ? Number(value).toFixed(2) : null))
      setText(signedMoneyText(value, allowNegative));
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
        if (field.readOnly || field.disabled || e.defaultPrevented || !replacesAll || decimal === null)
          return;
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
  return {
    raw,
    value,
    validity: !raw ? 'empty' : value ? 'valid' : raw.length < 10 ? 'partial' : 'invalid',
  } as const;
}

/** Data civil; valores parciais/inválidos não são valores canônicos ISO. */
export function DateInput({
  value,
  onChange,
  timeFields,
  placeholder = 'Digite a data',
  ...rest
}: BaseProps & {
  value: string | null | undefined;
  onChange: (v: string | null) => void;
  timeFields?: (CalendarTimeField & { onChange: (value: string) => void })[];
}) {
  const display = (v: typeof value) => isoToBr(v) || v || '';
  const [text, setText] = useState(() => display(value));
  useEffect(() => {
    setText(display(value));
  }, [value]);
  const clock = timeFields?.[0];
  const [open, setOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const errorId = useId();
  const parsed = parseDateInput(text);
  const invalidDay = parsed.validity === 'partial' || parsed.validity === 'invalid';
  const invalidTime = !!clock?.value && !isClockTime(clock.value);
  const invalid = invalidDay || invalidTime;
  const message = invalidDay
    ? 'Informe uma data válida no formato dd/mm/aaaa.'
    : invalidTime
      ? 'Informe uma hora válida no formato hh:mm.'
      : '';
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
  const selectDay = (iso: string) => {
    setText(isoToBr(iso));
    onChange(iso);
  };
  return (
    <div>
      <CalendarField
        input={input}
        readOnly={rest.readOnly}
        open={open && !rest.disabled && !rest.readOnly}
        setOpen={setOpen}
        label={timeFields?.length ? 'Escolher data e horário' : 'Escolher data'}
        focusCalendar={!!timeFields?.length}
        field={(controls) => {
          const props = {
            ...rest,
            ...controls,
            ref: input,
            invalid: invalid || rest.invalid,
            'aria-describedby':
              [rest['aria-describedby'], invalid ? errorId : null].filter(Boolean).join(' ') || undefined,
          };
          return clock ? (
            <DateTimeTextInput
              {...props}
              day={value}
              clock={clock.value}
              onChange={(day, time) => {
                setOpen(false);
                setText(display(day));
                onChange(day);
                clock.onChange(time);
              }}
            />
          ) : (
            <TextInput
              {...props}
              inputMode="numeric"
              placeholder={placeholder}
              value={text}
              onChange={(event) => {
                const next = masks.date(event.target.value);
                setText(next);
                onChange(brToIso(next) ?? (next || null));
              }}
            />
          );
        }}
      >
        {(finish) =>
          timeFields?.length ? (
            <DateTimeCalendar
              value={parsed.value}
              timeFields={timeFields}
              onApply={(day, times) => {
                selectDay(day);
                finish();
                timeFields.forEach((field, index) => field.onChange(times[index]));
              }}
            />
          ) : (
            <MiniCalendar
              value={parsed.value}
              onSelect={(day) => {
                selectDay(day);
                finish();
              }}
            />
          )
        }
      </CalendarField>
      {invalid && (
        <span id={errorId} role="alert" className="text-xs text-destructive">
          {message}
        </span>
      )}
    </div>
  );
}

export function TimeInput({
  value,
  onChange,
  ...rest
}: BaseProps & { value: string; onChange: (v: string) => void }) {
  return <MaskedInput mask="time" placeholder="00:00" value={value} onChange={onChange} {...rest} />;
}
