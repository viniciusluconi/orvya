import { Tooltip } from './Tooltip';
import { Tabs as TabsPrimitive } from 'radix-ui';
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
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@orvya/ui/shadcn/input-group';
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
    <FieldRoot ref={ref} data-invalid={!!error || undefined} className={cn('w-auto min-w-0', className)}>
      {label && (
        <div className="flex items-center gap-2">
          {/* Rótulo em Grafite, como nos formulários do Astrea; no campo inválido acompanha o vermelho do erro. */}
          <FieldLabel
            id={labelId}
            htmlFor={htmlFor}
            className="gap-0.5 text-muted-foreground group-data-[invalid=true]/field:text-destructive"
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
          {/* Ação ao lado do rótulo sem aumentar a linha: os campos lado a lado ficam alinhados. */}
          {labelExtra && (
            <span data-slot="field-label-extra" className="-my-2 flex items-center">
              {labelExtra}
            </span>
          )}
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
      <Tooltip content={title}>
        <Input ref={ref} className={className} {...rest} {...aria} />
      </Tooltip>
    );
  const align = iconPosition === 'left' ? 'inline-start' : 'inline-end';
  return (
    <InputGroup data-disabled={rest.disabled || undefined} className={undefined}>
      <Tooltip content={title}>
        <InputGroupInput ref={ref} className={className} {...rest} {...aria} />
      </Tooltip>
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
              aria-haspopup={rest['aria-haspopup']}
              aria-expanded={rest['aria-haspopup'] ? rest['aria-expanded'] : undefined}
              aria-controls={rest['aria-haspopup'] ? rest['aria-controls'] : undefined}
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
    return <TextInput {...props} type="color" ref={ref} className={cn('cursor-pointer', className)} />;
  },
);

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement> & Common>(
  function Textarea({ invalid, className, title, ...rest }, ref) {
    const aria = useFieldControl({ invalid, ...rest });
    return (
      <Tooltip content={title}>
        <TextareaRoot
          ref={ref}
          // Com `rows` explícito a altura pedida pela tela prevalece sobre o ajuste ao conteúdo.
          className={cn(rest.rows && '[field-sizing:fixed]', className)}
          {...rest}
          {...aria}
        />
      </Tooltip>
    );
  },
);

/** Campo de busca composto com os controles existentes e ações opcionais. */
export function SearchField({
  inputLabel,
  filters,
  actions,
  trailing,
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
  /** Controles à direita do campo de busca (ex.: o botão "Filtrar"). */
  trailing?: ReactNode;
  onClear?: () => void;
}) {
  return (
    <div role="search" aria-label={inputLabel} className={cn('page-toolbar', className)} style={style}>
      {filters}
      {actions}
      <SearchBox {...props} inputLabel={inputLabel} onClear={onClear} />
      {trailing}
    </div>
  );
}

export interface Option<V extends string = string> {
  value: V;
  label: string;
  disabled?: boolean;
}

export type SelectProps = SelectHTMLAttributes<HTMLSelectElement> &
  Common &
  Pick<ComponentProps<typeof NativeSelect>, 'onCreate' | 'createLabel' | 'leadingIcon'> & {
    options: Option[];
    placeholder?: string;
    /** Instrução quando não há valor, não uma opção que permite limpar a seleção. */
    placeholderOnly?: boolean;
  };

/**
 * Seletor único: o `<select>` nativo é o campo (register, reset, foco de erro e FormData) e a lista aberta é o menu
 * compartilhado do design system (no toque, a lista do aparelho), com cadastro opcional por um botão "+" ao lado.
 */
export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { invalid, className, style, options, placeholder, placeholderOnly, title, size: _size, ...rest },
  ref,
) {
  const aria = useFieldControl({ invalid, ...rest });
  const choices =
    placeholder === undefined
      ? options
      : [{ value: '', label: placeholder }, ...options.filter((option) => option.value !== '')];
  return (
    <div
      data-slot="select"
      className="w-full min-w-0 *:data-[slot=native-select-wrapper]:w-full"
      style={style}
    >
      <Tooltip content={title}>
        <NativeSelect {...rest} {...aria} ref={ref} className={className}>
          {choices.map((option) => (
            <NativeSelectOption
              key={option.value}
              value={option.value}
              disabled={option.disabled}
              hidden={placeholderOnly && placeholder !== undefined && option.value === ''}
            >
              {option.label}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </Tooltip>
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
      <CheckboxRoot
        {...aria}
        {...rest}
        aria-labelledby={rest['aria-labelledby'] ?? (label ? undefined : aria['aria-labelledby'])}
        id={id}
        ref={ref}
        disabled={disabled}
        checked={indeterminate ? 'indeterminate' : checked}
      />
      {label && (
        <Label
          htmlFor={id}
          className="cursor-pointer font-normal leading-snug peer-disabled:cursor-not-allowed peer-disabled:opacity-50"
        >
          {label}
        </Label>
      )}
    </div>
  );
});

/** Em células distintas de uma matriz não há raiz visual comum. O `name` nativo forma um só grupo,
 * com uma parada de Tab e navegação pelas setas, sem inventar um radiogroup de uma opção por célula. */
export function Radio({
  label,
  onCheckedChange,
  name,
  value = 'selected',
  className,
  ...props
}: Omit<ComponentProps<'input'>, 'type' | 'onChange' | 'name' | 'value'> & {
  label?: ReactNode;
  onCheckedChange?: () => void;
  name: string;
  value?: string;
}) {
  const autoId = useId();
  const id = props.id ?? autoId;
  const input = (
    <input
      {...props}
      id={id}
      type="radio"
      name={name}
      value={value}
      onChange={() => onCheckedChange?.()}
      className={cn('size-4 shrink-0 accent-primary-action', className)}
    />
  );
  return label ? (
    <Label htmlFor={id} className="flex items-center gap-2 font-normal">
      {input}
      {label}
    </Label>
  ) : (
    input
  );
}

export function RadioGroup<V extends string>({
  name,
  value,
  onChange,
  options,
  vertical,
  variant = 'plain',
  disabled,
  ariaLabel,
}: {
  name?: string;
  value: V | null | undefined;
  onChange: (v: V) => void;
  /** `iconOnly`: mostra só o ícone; o rótulo segue para leitores de tela e na dica ao passar o mouse. */
  options: readonly (Option<V> & { icon?: ReactNode; iconOnly?: boolean; description?: string })[];
  /** Opções com mais contexto (ex.: forma de pagamento), empilhadas no celular. */
  variant?: 'plain' | 'cards';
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
      className={
        variant === 'cards'
          ? cn(
              'grid min-w-0 gap-3',
              !vertical && (options.length === 2 ? 'sm:grid-cols-2' : options.length > 2 && 'sm:grid-cols-3'),
            )
          : cn('flex flex-wrap', vertical ? 'flex-col gap-3' : 'gap-x-6 gap-y-3')
      }
      data-layout={variant === 'cards' ? 'cards' : vertical ? 'vertical' : 'inline'}
      aria-label={ariaLabel}
      {...aria}
    >
      {options.map((o, index) => {
        const id = `${auto}-${index}`;
        const off = disabled || o.disabled;
        return (
          <Label
            key={o.value}
            htmlFor={id}
            title={o.icon && o.iconOnly ? o.label : undefined}
            className={cn(
              'flex min-w-0 gap-2 font-normal',
              off ? 'cursor-not-allowed opacity-50' : 'cursor-pointer',
              variant === 'cards' && [
                'items-start gap-3 rounded-lg border bg-card p-3.5 has-focus-visible:ring-2 has-focus-visible:ring-ring',
                o.value === value ? 'border-primary-action bg-primary-soft' : !off && 'hover:bg-muted',
              ],
            )}
          >
            <RadioGroupItem
              id={id}
              value={o.value}
              disabled={o.disabled}
              className={variant === 'cards' ? 'mt-0.5' : undefined}
              aria-labelledby={`${id}-label`}
              aria-describedby={o.description ? `${id}-hint` : undefined}
            />
            <span className="min-w-0">
              {/* Nome da opção em 400 também nos cartões, como os nomes com descrição das listas. */}
              <span id={`${id}-label`} className="flex items-start gap-2">
                {o.icon && (
                  <span aria-hidden className="inline-flex shrink-0 items-center">
                    {o.icon}
                  </span>
                )}
                {o.icon && o.iconOnly ? <span className="sr-only">{o.label}</span> : o.label}
              </span>
              {o.description && (
                <span id={`${id}-hint`} className="mt-1 block text-xs leading-snug text-muted-foreground">
                  {o.description}
                </span>
              )}
            </span>
          </Label>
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
    <Label
      className={cn('cursor-pointer font-normal leading-snug', disabled && 'cursor-not-allowed opacity-50')}
    >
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
  idPrefix,
  emphasis,
}: {
  value: V;
  onChange: (v: V) => void;
  options: (Omit<Option<V>, 'label'> & { label: ReactNode })[];
  /** A opção atual no azul primário, para uma escolha que pede destaque (ex.: anual ou mensal nos planos). */
  emphasis?: boolean;
  ariaLabel?: string;
  /** Liga as abas aos painéis de TabPanel e habilita navegação por setas. */
  idPrefix?: string;
}) {
  const List = idPrefix ? TabsPrimitive.List : 'div';
  const OptionButton = idPrefix ? TabsPrimitive.Trigger : 'button';
  const list = (
    <List
      role={idPrefix ? 'tablist' : 'group'}
      aria-label={ariaLabel}
      // Trilho cinza na altura dos controles (38 px), com 4 px de respiro e a opção atual num cartão branco com sombra leve (desde 29/11/2026; antes,
      // pílula com a opção atual em cinza). No celular, rótulos que não cabem na largura dividem a linha e quebram (a
      // barra de rolagem fica escondida e a última opção sumiria sem sinal); quando cabem, nada muda.
      className="segmented inline-flex h-(--control-h-md) w-fit max-w-full items-center gap-0.5 overflow-x-auto rounded-control-md bg-muted p-1 pointer-coarse:h-10 max-sm:h-auto! max-sm:min-h-(--control-h-md) max-sm:items-stretch max-sm:pointer-coarse:min-h-10 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {options.map((o) => (
        <OptionButton
          key={o.value}
          value={o.value}
          id={idPrefix ? `${idPrefix}-tab-${o.value}` : undefined}
          aria-controls={idPrefix ? `${idPrefix}-panel-${o.value}` : undefined}
          type="button"
          aria-pressed={idPrefix ? undefined : value === o.value}
          onClick={() => onChange(o.value)}
          disabled={o.disabled}
          className={cn(
            'segmented-option inline-flex self-stretch shrink-0 items-center justify-center gap-1.5 rounded-control-md border border-transparent bg-transparent px-3 py-0.5 text-sm font-medium whitespace-nowrap max-sm:shrink max-sm:whitespace-normal max-sm:text-center max-sm:leading-tight text-muted-foreground transition-[color,background-color,box-shadow] outline-none hover:text-foreground disabled:pointer-events-none disabled:opacity-50 aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm aria-selected:bg-background aria-selected:text-foreground aria-selected:shadow-sm data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-sm dark:aria-pressed:border-input dark:aria-pressed:bg-input/40 dark:aria-selected:border-input dark:aria-selected:bg-input/40 dark:data-[state=active]:border-input dark:data-[state=active]:bg-input/40',
            emphasis &&
              'aria-pressed:bg-primary-action aria-pressed:text-primary-foreground dark:aria-pressed:border-transparent dark:aria-pressed:bg-primary-action',
          )}
        >
          {o.label}
        </OptionButton>
      ))}
    </List>
  );
  return idPrefix ? (
    <TabsPrimitive.Root value={value} activationMode="manual" className="flex min-w-0 max-w-full">
      {list}
    </TabsPrimitive.Root>
  ) : (
    list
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
export const PasswordInput = forwardRef<
  HTMLInputElement,
  Omit<React.ComponentProps<typeof TextInput>, 'type'>
>(function PasswordInput(props, ref) {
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
});
