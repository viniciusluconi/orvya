import { useEffect, useRef, useState, type ComponentRef, type ReactNode, type Ref } from 'react';
import {
  Pressable,
  StyleSheet,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';
import { decimalToMoneyInput, masks, type MaskName } from '@orvya/ui/masks';
import { haptics } from '@/lib/haptics';
import { readMoney } from '@/lib/money-input';
import { colors, radius, size as sizes, space, typography } from '@/theme';
import { IconButton } from './Button';
import { Glass } from './Glass';
import { Icon, type IconName } from './Icon';
import { Menu, type MenuContent } from './Menu';
import { Pop } from './Pop';
import { useFill, useGrouped } from './Surface';
import { Text } from './Text';

export interface FieldProps {
  label?: string;
  required?: boolean;
  /** Mensagem de erro: ocupa o lugar da dica e pinta o rótulo. */
  error?: string | null;
  hint?: string;
  /** Ação pequena ao lado do rótulo. */
  extra?: ReactNode;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}

/** Rótulo, controle e, embaixo, a dica ou o erro. */
export function Field({ label, required, error, hint, extra, children, style }: FieldProps) {
  // No cinza, o campo é um bloco como os outros, e o que fica em volta se alinha com o texto de dentro.
  const aside = useGrouped() && styles.aside;
  return (
    <View style={[styles.field, style]}>
      {(label || extra) && (
        <View style={[styles.labelRow, aside]}>
          {!!label && (
            <Text variant="strong" tone={error ? 'danger' : 'muted'} style={styles.label}>
              {label}
              {required && (
                <Text variant="strong" tone="danger">
                  {' *'}
                </Text>
              )}
            </Text>
          )}
          {extra}
        </View>
      )}
      {children}
      {error ? (
        <Text variant="small" tone="danger" accessibilityLiveRegion="polite" style={aside}>
          {error}
        </Text>
      ) : hint ? (
        <Text variant="small" tone="muted" style={aside}>
          {hint}
        </Text>
      ) : null}
    </View>
  );
}

/** Moldura comum dos campos: só o preenchimento, sem contorno; azul em uso e vermelho com erro. */
export function FieldFrame({
  focused,
  invalid,
  disabled,
  children,
  style,
}: {
  focused?: boolean;
  invalid?: boolean;
  disabled?: boolean;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View
      style={[
        styles.frame,
        useGrouped() && styles.block,
        { backgroundColor: useFill() },
        invalid && { borderColor: colors.danger },
        focused && { borderColor: invalid ? colors.danger : colors.primary },
        disabled && styles.disabled,
        style,
      ]}
    >
      {children}
    </View>
  );
}

/** Campo de texto nativo, para passar o foco de um campo ao outro. */
export type TextInputRef = ComponentRef<typeof TextInput>;

type FieldBase = Omit<FieldProps, 'children' | 'extra'> & { extra?: ReactNode };

export interface TextFieldProps
  extends
    FieldBase,
    Omit<TextInputProps, 'style' | 'onChange' | 'value' | 'onChangeText' | 'children' | 'hitSlop'> {
  value: string;
  onChangeText: (value: string) => void;
  /** Texto fixo antes do valor (ex.: "R$"). */
  prefix?: string;
  icon?: IconName;
  /** Botão dentro do campo, à direita. */
  trailing?: ReactNode;
  disabled?: boolean;
  inputRef?: Ref<TextInputRef>;
}

export function TextField({
  label,
  required,
  error,
  hint,
  extra,
  style,
  value,
  onChangeText,
  prefix,
  icon,
  trailing,
  disabled,
  inputRef,
  multiline,
  onFocus,
  onBlur,
  ...input
}: TextFieldProps) {
  const [focused, setFocused] = useState(false);
  return (
    <Field label={label} required={required} error={error} hint={hint} extra={extra} style={style}>
      <FieldFrame focused={focused} invalid={!!error} disabled={disabled} style={multiline && styles.area}>
        {icon && <Icon name={icon} color={colors.muted} style={styles.leading} />}
        {!!prefix && (
          <Text variant="input" tone="muted" style={styles.leading}>
            {prefix}
          </Text>
        )}
        <TextInput
          ref={inputRef}
          accessibilityLabel={label}
          placeholderTextColor={colors.muted}
          selectionColor={colors.primary}
          maxFontSizeMultiplier={1.4}
          {...input}
          multiline={multiline}
          editable={!disabled}
          value={value}
          onChangeText={onChangeText}
          onFocus={(event) => {
            setFocused(true);
            onFocus?.(event);
          }}
          onBlur={(event) => {
            setFocused(false);
            onBlur?.(event);
          }}
          style={[styles.input, multiline && styles.areaInput, !!error && { color: colors.danger }]}
        />
        {trailing}
      </FieldFrame>
    </Field>
  );
}

/** Texto longo, que cresce com o conteúdo. */
export function TextArea(props: Omit<TextFieldProps, 'multiline'>) {
  return <TextField {...props} multiline textAlignVertical="top" />;
}

export function PasswordField(props: Omit<TextFieldProps, 'secureTextEntry' | 'trailing'>) {
  const [visible, setVisible] = useState(false);
  return (
    <TextField
      autoCapitalize="none"
      autoCorrect={false}
      textContentType="password"
      autoComplete="current-password"
      {...props}
      secureTextEntry={!visible}
      trailing={
        <IconButton
          icon={visible ? 'eye-slash' : 'eye'}
          variant="plain"
          label={visible ? 'Ocultar senha' : 'Mostrar senha'}
          onPress={() => setVisible((current) => !current)}
        />
      }
    />
  );
}

/** Campo com máscara do web (CPF, CNPJ, telefone, CEP, número do processo, data, hora). */
export function MaskField({
  mask,
  onChangeText,
  ...props
}: Omit<TextFieldProps, 'multiline'> & { mask: MaskName }) {
  return (
    <TextField
      keyboardType={mask === 'phone' || mask === 'phoneWithDdi' ? 'phone-pad' : 'number-pad'}
      {...props}
      onChangeText={(text) => onChangeText(masks[mask](text))}
    />
  );
}

/**
 * Valor em reais ou, com `prefix="%"`, percentual de duas casas: os algarismos digitados são centavos, e o que é colado vale
 * como está escrito. `value` é o decimal da API ("1234.56") ou `null`.
 */
export function MoneyField({
  value,
  onChangeValue,
  prefix = 'R$',
  ...props
}: Omit<TextFieldProps, 'value' | 'onChangeText' | 'keyboardType'> & {
  value: string | null;
  onChangeValue: (value: string | null) => void;
}) {
  const shown = decimalToMoneyInput(value);
  /** Último texto do teclado, com os valores de antes e de depois dele: outro valor veio de fora, e o texto não conta. */
  const last = useRef<{ text: string; values: unknown[] }>({ text: '', values: [] });
  return (
    <TextField
      placeholder="0,00"
      {...props}
      prefix={prefix}
      keyboardType="number-pad"
      value={shown}
      onChangeText={(text) => {
        const { current } = last;
        const next = readMoney(text, shown, current.values.includes(value) ? current.text : shown);
        last.current = { text, values: [value, next] };
        // O que não cabe não entra: o campo volta ao que mostrava.
        if (next !== undefined) onChangeValue(next);
      }}
    />
  );
}

/** Aparência de campo para o que abre uma escolha: a lista suspensa do iPhone, com `menu`, ou uma folha. */
export function PickerField({
  label,
  required,
  error,
  hint,
  extra,
  style,
  value,
  placeholder,
  icon = 'angle-down',
  leadingIcon,
  disabled,
  onPress,
  menu,
  onClear,
}: FieldBase & {
  value?: string | null;
  placeholder?: string;
  icon?: IconName;
  leadingIcon?: IconName;
  disabled?: boolean;
  onPress?: () => void;
  menu?: MenuContent;
  onClear?: () => void;
}) {
  // O X fica fora do botão do campo, para o VoiceOver alcançar os dois.
  const clear = value && !disabled ? onClear : undefined;
  const spoken = {
    accessibilityLabel: required && label ? `${label}, obrigatório` : label,
    accessibilityValue: { text: value || placeholder || 'Vazio' },
    accessibilityHint: 'Abre as opções',
  };
  const content = (
    <>
      {leadingIcon && <Icon name={leadingIcon} color={colors.muted} style={styles.leading} />}
      <Text variant="input" tone={value ? 'default' : 'muted'} numberOfLines={1} style={styles.pickerText}>
        {value || placeholder || ' '}
      </Text>
      {!clear && <Icon name={icon} size="small" color={colors.action} style={styles.trailing} />}
    </>
  );
  return (
    <Field label={label} required={required} error={error} hint={hint} extra={extra} style={style}>
      <FieldFrame invalid={!!error} disabled={disabled}>
        {menu ? (
          <Menu {...spoken} menu={menu} disabled={disabled} style={styles.picker}>
            {content}
          </Menu>
        ) : (
          <Pressable
            {...spoken}
            accessibilityRole="button"
            accessibilityState={{ disabled: !!disabled }}
            disabled={disabled}
            onPress={onPress}
            style={({ pressed }) => [styles.picker, pressed && styles.pickerPressed]}
          >
            {content}
          </Pressable>
        )}
        {clear && (
          <IconButton icon="times" variant="plain" label={`Limpar ${label ?? 'seleção'}`} onPress={clear} />
        )}
      </FieldFrame>
    </Field>
  );
}

/** Pesquisa das listas, numa pílula de vidro como a dos botões ao lado. Aplica 350 ms depois da última tecla, ao confirmar e ao limpar, como no web. */
export function SearchField({
  value,
  onSearch,
  label = 'Pesquisar',
  autoFocus,
  style,
}: {
  /** Termo aplicado. */
  value: string;
  onSearch: (term: string) => void;
  /** O que se pesquisa, para o VoiceOver (ex.: "Pesquisar contatos"). Na tela, todas dizem só "Pesquisar". */
  label?: string;
  autoFocus?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const [text, setText] = useState(value);
  const [applied, setApplied] = useState(value);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // O termo pode mudar por fora (visão salva, "Limpar filtros").
  if (value !== applied) {
    setApplied(value);
    setText(value);
  }
  const commit = (next: string) => {
    clearTimeout(timer.current);
    const term = next.trim();
    if (term === applied) return;
    setApplied(term);
    onSearch(term);
  };
  // Durante a pausa a pessoa pode ter escolhido um filtro: vale o `onSearch` de agora, e não o de quando ela digitou.
  const latest = useRef(commit);
  useEffect(() => {
    latest.current = commit;
  });
  return (
    <Glass inline style={[styles.search, style]}>
      <TextInput
        testID="pesquisa"
        accessibilityLabel={label}
        accessibilityRole="search"
        placeholder="Pesquisar"
        placeholderTextColor={colors.muted}
        selectionColor={colors.primary}
        maxFontSizeMultiplier={1.3}
        returnKeyType="search"
        autoCorrect={false}
        autoCapitalize="none"
        autoFocus={autoFocus}
        value={text}
        onChangeText={(next) => {
          setText(next);
          clearTimeout(timer.current);
          timer.current = setTimeout(() => latest.current(next), 350);
        }}
        onSubmitEditing={() => commit(text)}
        onBlur={() => commit(text)}
        style={styles.searchInput}
      />
      {!!text && (
        <IconButton
          icon="times"
          variant="plain"
          label="Limpar busca"
          onPress={() => {
            setText('');
            commit('');
          }}
        />
      )}
    </Glass>
  );
}

/** Quadradinho de marcar, com o texto ao lado. */
export function Checkbox({
  checked,
  onChange,
  label,
  description,
  disabled,
  accessibilityLabel,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: string;
  description?: string;
  disabled?: boolean;
  accessibilityLabel?: string;
}) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={description}
      accessibilityState={{ checked, disabled }}
      disabled={disabled}
      hitSlop={12}
      onPress={() => {
        haptics.selection();
        onChange(!checked);
      }}
      style={[styles.option, disabled && styles.disabled]}
    >
      <View style={[styles.checkbox, checked && styles.checked]}>
        <Pop on={checked}>
          <Icon name="check" size="small" color={colors.inverse} />
        </Pop>
      </View>
      {!!label && (
        <View style={styles.optionText}>
          <Text>{label}</Text>
          {!!description && (
            <Text variant="small" tone="muted">
              {description}
            </Text>
          )}
        </View>
      )}
    </Pressable>
  );
}

export interface Option<T extends string = string> {
  value: T;
  label: string;
  description?: string;
  disabled?: boolean;
  /** Antes do nome, nas folhas de opções (ex.: a cor da etiqueta). */
  leading?: ReactNode;
}

/** Escolha única com todas as opções à vista. */
export function RadioGroup<T extends string>({
  value,
  onChange,
  options,
  disabled,
  inline,
}: {
  value: T | null;
  onChange: (value: T) => void;
  options: Option<T>[];
  disabled?: boolean;
  inline?: boolean;
}) {
  return (
    <View accessibilityRole="radiogroup" style={inline ? styles.radiosInline : styles.radios}>
      {options.map((option) => {
        const selected = option.value === value;
        const off = disabled || option.disabled;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="radio"
            accessibilityLabel={option.label}
            accessibilityHint={option.description}
            accessibilityState={{ checked: selected, disabled: off }}
            disabled={off}
            hitSlop={8}
            onPress={() => {
              if (selected) return;
              haptics.selection();
              onChange(option.value);
            }}
            style={[styles.option, off && styles.disabled]}
          >
            <View style={[styles.radio, selected && styles.radioSelected]}>
              <Pop on={selected}>
                <View style={styles.radioDot} />
              </Pop>
            </View>
            <View style={styles.optionText}>
              <Text>{option.label}</Text>
              {!!option.description && (
                <Text variant="small" tone="muted">
                  {option.description}
                </Text>
              )}
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

/** Lado dos controles de marcar: caixa, opção e o círculo de concluir uma atividade. */
export const MARK = 22;

const styles = StyleSheet.create({
  field: { gap: space.sm },
  labelRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  label: { flexShrink: 1 },
  aside: { paddingHorizontal: space.lg },
  block: { borderRadius: radius.card, paddingHorizontal: space.xs },
  frame: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: sizes.touch,
    borderWidth: 1,
    borderColor: 'transparent',
    borderRadius: radius.control,
    borderCurve: 'continuous',
  },
  disabled: { opacity: 0.5 },
  input: {
    flex: 1,
    minWidth: 0,
    paddingHorizontal: space.md,
    paddingVertical: 10,
    fontWeight: typography.input.fontWeight,
    fontSize: typography.input.fontSize,
    color: colors.text,
  },
  area: { alignItems: 'flex-start' },
  areaInput: { minHeight: 96, maxHeight: 280, lineHeight: typography.input.lineHeight },
  leading: { marginLeft: space.md },
  trailing: { marginRight: 12 },
  picker: { flex: 1, flexDirection: 'row', alignItems: 'center', minWidth: 0, minHeight: sizes.touch - 2 },
  pickerPressed: { opacity: 0.6 },
  pickerText: { flex: 1, paddingHorizontal: space.md, paddingVertical: 10 },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    height: sizes.control,
    paddingLeft: space.lg,
    borderRadius: sizes.control / 2,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    paddingVertical: 0,
    fontWeight: typography.input.fontWeight,
    fontSize: typography.input.fontSize,
    color: colors.text,
  },
  option: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm + 2, minHeight: 24 },
  // `flexShrink`, e não `flex`: lado a lado, cada opção tem a largura do próprio texto, que com `flex` sumiria no iPhone.
  optionText: { flexShrink: 1, gap: 2, paddingTop: 1 },
  checkbox: {
    width: MARK,
    height: MARK,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: colors.control,
    borderRadius: radius.badge,
    backgroundColor: colors.background,
  },
  checked: { borderColor: colors.primary, backgroundColor: colors.primary },
  radios: { gap: space.lg },
  radiosInline: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.xxl, rowGap: space.md },
  radio: {
    width: MARK,
    height: MARK,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: colors.control,
    borderRadius: MARK / 2,
    backgroundColor: colors.background,
  },
  radioSelected: { borderColor: colors.primary, backgroundColor: colors.primary },
  radioDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.background },
});
