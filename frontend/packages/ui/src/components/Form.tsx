import { Tooltip } from './Tooltip';
import {
  forwardRef,
  useId,
  useRef,
  useState,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
  type CSSProperties,
  type ComponentProps,
} from 'react';
import { EyeIcon, EyeOffIcon } from '@orvya/ui/icons';
import { SearchBox } from './SearchBox';
import { cn } from '@orvya/ui/lib/utils';
import {
  Field as FieldRoot,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from '@orvya/ui/shadcn/field';
import { Input } from '@orvya/ui/shadcn/input';
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from '@orvya/ui/shadcn/input-group';
import { Label } from '@orvya/ui/shadcn/label';
import { NativeSelect, NativeSelectOption } from '@orvya/ui/shadcn/native-select';
import { RadioGroup as RadioGroupRoot, RadioGroupItem } from '@orvya/ui/shadcn/radio-group';
import { Switch as SwitchRoot } from '@orvya/ui/shadcn/switch';
import { Textarea as TextareaRoot } from '@orvya/ui/shadcn/textarea';
import { FieldContext, useFieldControl } from './fieldContext';
import { Checkbox as CheckboxRoot } from '@orvya/ui/shadcn/checkbox';

export interface FieldProps {
  label?: ReactNode;
  required?: boolean;
  error?: string | null;
  hint?: ReactNode;
  counter?: { value: number; max: number };
  children: ReactNode;
  htmlFor?: string;
  className?: string;
  labelExtra?: ReactNode;
}

/** Rótulo acima do campo, "*" vermelho em obrigatórios, mensagem de erro abaixo (doc 02 §4.2). */
export function Field({
  label,
  required,
  error,
  hint,
  counter,
  children,
  htmlFor,
  className,
  labelExtra,
}: FieldProps) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  const labelId = label ? `${id}-label` : undefined;
  const descriptionId = error || hint ? `${id}-description` : undefined;
  return (
    // O papel "group" do Field shadcn é removido: o rótulo já é ligado aos controles pelo FieldContext.
    <FieldRoot ref={ref} role={undefined} data-invalid={!!error || undefined} className={cn('w-auto min-w-0', className)}>
      {label && (
        <div className="flex items-center gap-2">
          <FieldLabel
            id={labelId}
            htmlFor={htmlFor}
            className="gap-0.5"
            onClick={
              htmlFor
                ? undefined
                : () =>
                    ref.current
                      ?.querySelector<HTMLElement>(
                        'input, select, textarea, [role="textbox"], [role="combobox"]',
                      )
                      ?.focus()
            }
          >
            {label}
            {required && (
              <span className="text-destructive" aria-hidden>
                *
              </span>
            )}
          </FieldLabel>
          {/* Ajuda ou ação ao lado do rótulo (ex.: o ⓘ de 31 px) sem aumentar a linha: os campos lado a lado ficam alinhados. */}
          {labelExtra && <span data-slot="field-label-extra" className="-my-2 flex items-center">{labelExtra}</span>}
        </div>
      )}
      <FieldContext.Provider value={{ labelId, descriptionId, invalid: !!error, required }}>
        {children}
      </FieldContext.Provider>
      {(error || hint || counter) && (
        <div className="flex justify-between gap-3">
          {error ? (
            <FieldError id={descriptionId}>{error}</FieldError>
          ) : hint ? (
            <FieldDescription id={descriptionId} className="nth-last-2:mt-0">
              {hint}
            </FieldDescription>
          ) : (
            <span />
          )}
          {counter && (
            <span className="ml-auto text-sm text-muted-foreground">
              {Math.max(0, counter.max - counter.value)} caracteres restantes
            </span>
          )}
        </div>
      )}
    </FieldRoot>
  );
}

type Common = { invalid?: boolean };


export const TextInput = forwardRef<
  HTMLInputElement,
  InputHTMLAttributes<HTMLInputElement> &
    Common & {
      icon?: ReactNode;
      iconPosition?: 'left' | 'right';
      leadingIcon?: ReactNode;
      trailingActions?: ReactNode;
      onIconClick?: () => void;
      iconLabel?: string;
    }
>(function TextInput(
  {
    invalid,
    icon,
    iconPosition = 'right',
    leadingIcon,
    trailingActions,
    onIconClick,
    iconLabel,
    className,
    title,
    ...rest
  },
  ref,
) {
  const aria = useFieldControl({ invalid, ...rest });
  if (!icon && !leadingIcon && !trailingActions)
    return (
      <Tooltip content={title}><Input
        ref={ref}
        className={className}
        {...rest}
        {...aria}
      /></Tooltip>
    );
  const align = iconPosition === 'left' ? 'inline-start' : 'inline-end';
  return (
    <InputGroup
      data-disabled={rest.disabled || undefined}
      className={undefined}
    >
      <Tooltip content={title}><InputGroupInput ref={ref} className={className} {...rest} {...aria} /></Tooltip>
      {leadingIcon && (
        <InputGroupAddon align="inline-start" aria-hidden>
          {leadingIcon}
        </InputGroupAddon>
      )}
      {trailingActions && <InputGroupAddon align="inline-end">{trailingActions}</InputGroupAddon>}
      {icon &&
        (onIconClick ? (
          <InputGroupAddon align={align}>
            <InputGroupButton
              size="icon-xs"
              // Seta (ou olho) do campo sem fundo no hover: o campo inteiro já indica a interação.
              className="hover:bg-transparent aria-expanded:bg-transparent dark:hover:bg-transparent"
              onClick={onIconClick}
              disabled={rest.disabled}
              aria-label={iconLabel ?? 'Ação'}
            >
              {icon}
            </InputGroupButton>
          </InputGroupAddon>
        ) : (
          <InputGroupAddon align={align} aria-hidden>
            {icon}
          </InputGroupAddon>
        ))}
    </InputGroup>
  );
});

export const ColorInput = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  function ColorInput({ className, ...props }, ref) {
    return <TextInput {...props} type="color" ref={ref} className={cn("cursor-pointer", className)} />;
  },
);

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement> & Common>(
  function Textarea({ invalid, className, title, ...rest }, ref) {
    const aria = useFieldControl({ invalid, ...rest });
    return (
      <Tooltip content={title}><TextareaRoot
        ref={ref}
        // Com `rows` explícito a altura pedida pela tela prevalece sobre o ajuste ao conteúdo.
        className={cn(rest.rows && '[field-sizing:fixed]', className)}
        {...rest}
        {...aria}
      /></Tooltip>
    );
  },
);

/** Campo de busca composto com os controles existentes e ações opcionais. */
export function SearchField({
  inputLabel,
  filters,
  actions,
  className,
  style,
  onClear,
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & {
  inputLabel: string;
  value: string;
  onChange: (value: string) => void;
  filters?: ReactNode;
  actions?: ReactNode;
  onClear?: () => void;
}) {
  return (
    <div
      role="search"
      aria-label={inputLabel}
      className={cn('page-toolbar', className)}
      style={style}
    >
      {filters}
      {actions}
      <SearchBox {...props} inputLabel={inputLabel} onClear={onClear} />
    </div>
  );
}

export interface Option<V extends string = string> {
  value: V;
  label: string;
  disabled?: boolean;
}

/** Seletor com dropdown padronizado; preserva register, reset, validação e foco do formulário. */
export const Select = forwardRef<
  HTMLSelectElement,
  SelectHTMLAttributes<HTMLSelectElement> & Common & { options: Option[]; placeholder?: string }
>(function Select({ invalid, className, style, options, placeholder, title, size: _size, ...rest }, ref) {
  const aria = useFieldControl({ invalid, ...rest });
  const choices = placeholder === undefined
    ? options
    : [{ value: '', label: placeholder }, ...options.filter((option) => option.value !== '')];
  return (
    <div data-slot="select" className="w-full min-w-0 *:data-[slot=native-select-wrapper]:w-full" style={style}>
      <Tooltip content={title}><NativeSelect {...rest} {...aria} ref={ref} className={className}>
        {choices.map((option) => (
          <NativeSelectOption key={option.value} value={option.value} disabled={option.disabled}>
            {option.label}
          </NativeSelectOption>
        ))}
      </NativeSelect></Tooltip>
    </div>
  );
});

/**
 * Composição de Checkbox + Label do shadcn, com a API de estado do Radix. Há um único tamanho, o das listas e tabelas,
 * em formulários, filtros e seleção de linhas.
 */
export const Checkbox = forwardRef<
  HTMLButtonElement,
  ComponentProps<typeof CheckboxRoot> & { label?: ReactNode; indeterminate?: boolean }
>(function Checkbox({ label, className, disabled, indeterminate, checked, ...rest }, ref) {
  const autoId = useId();
  const id = rest.id ?? autoId;
  const aria = useFieldControl(rest);
  return (
    <div data-slot="checkbox-field" className={cn('flex items-center gap-2', className)}>
      <CheckboxRoot {...aria} {...rest} aria-labelledby={rest['aria-labelledby'] ?? (label ? undefined : aria['aria-labelledby'])} id={id} ref={ref} disabled={disabled} checked={indeterminate ? 'indeterminate' : checked} />
      {label && <Label htmlFor={id} className="cursor-pointer font-normal leading-snug peer-disabled:cursor-not-allowed peer-disabled:opacity-50">{label}</Label>}
    </div>
  );
});

/** Rádio isolado em matrizes: a seleção de cada grupo é controlada pela tela. */
export function Radio({ label, checked, onCheckedChange, name, value = 'selected', ...props }: Omit<ComponentProps<typeof RadioGroupItem>, 'value' | 'onChange'> & {
  label?: ReactNode;
  checked?: boolean;
  onCheckedChange?: () => void;
  name?: string;
  value?: string;
}) {
  const autoId = useId();
  const id = props.id ?? autoId;
  return (
    <RadioGroupRoot name={name} value={checked ? value : ''} onValueChange={onCheckedChange}>
      <div className="flex items-center gap-2">
        <RadioGroupItem {...props} id={id} value={value} />
        {label && <Label htmlFor={id}>{label}</Label>}
      </div>
    </RadioGroupRoot>
  );
}

export function RadioGroup<V extends string>({
  name,
  value,
  onChange,
  options,
  vertical,
  disabled,
  ariaLabel,
}: {
  name?: string;
  value: V | null | undefined;
  onChange: (v: V) => void;
  options: Option<V>[];
  vertical?: boolean;
  disabled?: boolean;
  /** Nome do grupo quando não há `Field` ao redor: sem ele, várias listas de opções iguais soam idênticas. */
  ariaLabel?: string;
}) {
  const auto = useId();
  const aria = useFieldControl({});
  return (
    <RadioGroupRoot
      name={name ?? auto}
      value={value ?? ''}
      onValueChange={(next) => onChange(next as V)}
      disabled={disabled}
      className={cn('flex flex-wrap', vertical ? 'flex-col gap-3' : 'gap-x-6 gap-y-3')}
      data-layout={vertical ? 'vertical' : 'inline'}
      aria-label={ariaLabel}
      {...aria}
    >
      {options.map((o, index) => {
        const id = `${auto}-${index}`;
        const off = disabled || o.disabled;
        return (
          <div key={o.value} className={cn('flex items-center gap-2', off && 'opacity-50')}>
            <RadioGroupItem id={id} value={o.value} disabled={o.disabled} aria-labelledby={`${id}-label`} />
            <Label id={`${id}-label`} htmlFor={id} className={cn('font-normal', off ? 'cursor-not-allowed' : 'cursor-pointer')}>
              {o.label}
            </Label>
          </div>
        );
      })}
    </RadioGroupRoot>
  );
}

export function Switch({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label?: ReactNode;
  disabled?: boolean;
}) {
  const labelId = useId();
  return (
    <Label className={cn('cursor-pointer font-normal leading-snug', disabled && 'cursor-not-allowed opacity-50')}>
      <SwitchRoot
        checked={checked}
        disabled={disabled}
        onCheckedChange={onChange}
        aria-labelledby={label ? labelId : undefined}
      />
      {label && <span id={labelId}>{label}</span>}
    </Label>
  );
}

export function Segmented<V extends string>({
  value,
  onChange,
  options,
  ariaLabel,
}: {
  value: V;
  onChange: (v: V) => void;
  options: Option<V>[];
  ariaLabel?: string;
}) {
  return (
    // Botões com aria-pressed (e não rádios): todos permanecem na ordem de tabulação, como no legado.
    // Mesmo visual das abas `Tabs` variant="default": barra em pílula de 28 px na cor do botão primário, divisórias claras e a
    // opção ativa no tom mais escuro. Cada botão tem a própria cor (sem fundo na barra, que vazaria nas pontas).
    <div
      role="group"
      aria-label={ariaLabel}
      className="inline-flex h-7 w-fit max-w-full items-center overflow-x-auto rounded-full [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
          disabled={o.disabled}
          className="segmented-option inline-flex h-full shrink-0 items-center justify-center gap-1.5 bg-button-primary px-4 py-1 text-sm font-normal whitespace-nowrap text-primary-foreground transition-all outline-none first:rounded-l-full last:rounded-r-full not-first:border-l not-first:border-primary-foreground/70 hover:bg-button-primary-hover focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset disabled:pointer-events-none disabled:opacity-50 aria-pressed:bg-button-primary-active"
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Grade de campos em linha (2/3 colunas) que colapsa no mobile. */
export function FormRow({
  cols = 2,
  children,
  style,
  className,
}: {
  cols?: number;
  children: ReactNode;
  style?: CSSProperties;
  className?: string;
}) {
  const { gridTemplateColumns, ...layout } = style ?? {};
  return (
    <div
      data-slot="field-row"
      className={cn(
        'grid grid-cols-1 gap-x-6 gap-y-4 md:grid-cols-[var(--form-columns,repeat(var(--cols,2),minmax(0,1fr)))]',
        className,
      )}
      style={{ ['--cols' as string]: cols, ['--form-columns' as string]: gridTemplateColumns, ...layout }}
    >
      {children}
    </div>
  );
}

export function FormStack({ children, className }: { children: ReactNode; className?: string }) {
  return <FieldGroup className={cn('gap-4', className)}>{children}</FieldGroup>;
}

/** Campo compatível com gerenciadores de senha e alternância nomeada. */
export const PasswordInput = forwardRef<HTMLInputElement, Omit<React.ComponentProps<typeof TextInput>, 'type'>>(
  function PasswordInput(props, ref) {
    const [visible, setVisible] = useState(false);
    return (
      <TextInput
        {...props}
        ref={ref}
        type={visible ? 'text' : 'password'}
        icon={visible ? <EyeOffIcon /> : <EyeIcon />}
        iconLabel={visible ? 'Ocultar senha' : 'Mostrar senha'}
        onIconClick={() => setVisible((value) => !value)}
      />
    );
  },
);
