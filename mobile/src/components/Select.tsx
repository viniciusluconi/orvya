import { useQuery } from '@tanstack/react-query';
import { useDeferredValue, useMemo, useState, type ReactNode } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, View } from 'react-native';
import { ApiError, errorMessage } from '@/lib/errors';
import { haptics } from '@/lib/haptics';
import { normalizeText } from '@/lib/text';
import { useDebounced } from '@/lib/useDebounced';
import { colors, size, space } from '@/theme';
import { Chip } from './Badge';
import { Button } from './Button';
import { PickerField, SearchField, type FieldProps, type Option } from './Field';
import { Icon } from './Icon';
import type { MenuContent } from './Menu';
import { Sheet } from './Sheet';
import { RowLine } from './Surface';
import { Text } from './Text';

export type { Option };

type Base = Omit<FieldProps, 'children'> & {
  placeholder?: string;
  disabled?: boolean;
  /** Título da folha; padrão: o rótulo do campo. */
  sheetTitle?: string;
};

/** Até quantas opções a escolha abre como lista suspensa do iPhone. Acima disso, vira uma folha, com pesquisa. */
const MENU_UP_TO = 12;

/** Opções conhecidas como lista suspensa do iPhone, com a marca na que está em vigor. */
export const optionsMenu = <T extends string>({
  options,
  value,
  onSelect,
  clearLabel,
  title,
}: {
  options: Option<T>[];
  value: T | null;
  onSelect: (value: T | null) => void;
  /** Primeira linha, que limpa a escolha (ex.: "Todos"). */
  clearLabel?: string;
  title?: string;
}): MenuContent => ({
  title,
  actions: [
    ...(clearLabel ? [{ label: clearLabel, selected: value === null, onPress: () => onSelect(null) }] : []),
    ...options.map((option) => ({
      label: option.label,
      description: option.description,
      disabled: option.disabled,
      selected: option.value === value,
      onPress: () => onSelect(option.value),
    })),
  ],
});

/** Linha de opção das folhas de escolha, com a marca na atual. */
export function OptionRow({
  label,
  description,
  selected,
  disabled,
  leading,
  last,
  onPress,
}: {
  label: string;
  description?: string;
  selected?: boolean;
  disabled?: boolean;
  leading?: ReactNode;
  /** Sem a linha divisória. */
  last?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={description ? `${label}, ${description}` : label}
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={() => {
        haptics.selection();
        onPress();
      }}
      style={({ pressed }) => [styles.option, pressed && styles.pressed, disabled && styles.disabled]}
    >
      {leading}
      <View style={styles.optionText}>
        <Text variant="input">{label}</Text>
        {!!description && (
          <Text variant="small" tone="muted" numberOfLines={2}>
            {description}
          </Text>
        )}
      </View>
      {selected && <Icon name="check" color={colors.primary} />}
      {!last && <RowLine />}
    </Pressable>
  );
}

function Message({ children }: { children: string }) {
  return (
    <Text tone="muted" align="center" style={styles.message}>
      {children}
    </Text>
  );
}

/** Lista de opções numa folha, com pesquisa quando são muitas. */
export function OptionSheet<T extends string>({
  open,
  onClose,
  title,
  options,
  value,
  onSelect,
  clearLabel,
  searchable = options.length > MENU_UP_TO,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  options: Option<T>[];
  value: T | null;
  onSelect: (value: T | null) => void;
  /** Primeira linha, que limpa a escolha (ex.: "Todos"). */
  clearLabel?: string;
  /** Pesquisa na folha; por padrão, quando as opções são muitas. Listas de números não precisam dela. */
  searchable?: boolean;
}) {
  const [term, setTerm] = useState('');
  const wanted = normalizeText(term);
  const visible = wanted
    ? options.filter((option) =>
        normalizeText(`${option.label} ${option.description ?? ''}`).includes(wanted),
      )
    : options;
  const choose = (next: T | null) => {
    onSelect(next);
    onClose();
  };
  return (
    <Sheet open={open} onClose={onClose} title={title} tall={searchable}>
      {searchable && <SearchField value={term} onSearch={setTerm} style={styles.search} />}
      <FlatList
        data={visible}
        keyExtractor={(option) => option.value}
        keyboardShouldPersistTaps="handled"
        bounces={searchable}
        ListHeaderComponent={
          clearLabel && !wanted ? (
            <OptionRow label={clearLabel} selected={value === null} onPress={() => choose(null)} />
          ) : undefined
        }
        ListEmptyComponent={<Message>Nenhum resultado encontrado</Message>}
        renderItem={({ item, index }) => (
          <OptionRow
            last={index === visible.length - 1}
            label={item.label}
            description={item.description}
            leading={item.leading}
            disabled={item.disabled}
            selected={item.value === value}
            onPress={() => choose(item.value)}
          />
        )}
      />
    </Sheet>
  );
}

/** Escolha única entre opções conhecidas: lista suspensa do iPhone ou, quando são muitas, folha com pesquisa. */
export function SelectField<T extends string>({
  value,
  onChange,
  options,
  clearable,
  clearLabel,
  placeholder = 'Selecione',
  sheetTitle,
  searchable,
  ...field
}: Base & {
  value: T | null;
  onChange: (value: T | null) => void;
  options: Option<T>[];
  /** Permite voltar a ficar sem escolha. */
  clearable?: boolean;
  clearLabel?: string;
  searchable?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const selected = options.find((option) => option.value === value);
  const clear = clearLabel ?? (clearable ? 'Nenhum' : undefined);
  const picker = { ...field, value: selected?.label, placeholder: clearLabel ?? placeholder };
  // O menu do iPhone só mostra texto: opção com desenho próprio (a cor da etiqueta) fica na folha.
  if (!searchable && options.length <= MENU_UP_TO && !options.some((option) => option.leading))
    return (
      <PickerField
        {...picker}
        menu={optionsMenu({ options, value, onSelect: onChange, clearLabel: clear })}
      />
    );
  return (
    <>
      <PickerField {...picker} onPress={() => setOpen(true)} />
      <OptionSheet
        open={open}
        onClose={() => setOpen(false)}
        title={sheetTitle ?? field.label ?? 'Selecione'}
        options={options}
        value={value}
        onSelect={onChange}
        clearLabel={clear}
        searchable={searchable}
      />
    </>
  );
}

/** Várias escolhas entre opções conhecidas; aplicam ao concluir. */
export function MultiSelectField<T extends string>({
  value,
  onChange,
  options,
  placeholder = 'Todos',
  sheetTitle,
  ...field
}: Base & { value: T[]; onChange: (value: T[]) => void; options: Option<T>[] }) {
  const [open, setOpen] = useState(false);
  const labels = options.filter((option) => value.includes(option.value)).map((option) => option.label);
  return (
    <>
      <PickerField
        {...field}
        value={labels.length > 1 ? `${labels.length} selecionados` : labels[0]}
        placeholder={placeholder}
        onPress={() => setOpen(true)}
        onClear={() => onChange([])}
      />
      <MultiOptionSheet
        open={open}
        onClose={() => setOpen(false)}
        title={sheetTitle ?? field.label ?? 'Selecione'}
        options={options}
        value={value}
        onApply={onChange}
      />
    </>
  );
}

export function MultiOptionSheet<T extends string>({
  open,
  onClose,
  title,
  options,
  value,
  onApply,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  options: Option<T>[];
  value: T[];
  onApply: (value: T[]) => void;
}) {
  const [draft, setDraft] = useState(value);
  const [wasOpen, setWasOpen] = useState(open);
  const [term, setTerm] = useState('');
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setDraft(value);
      setTerm('');
    }
  }
  const searchable = options.length > MENU_UP_TO;
  const wanted = normalizeText(term);
  const visible = wanted ? options.filter((option) => normalizeText(option.label).includes(wanted)) : options;
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={title}
      tall={searchable}
      action={
        draft.length > 0 && <Button title="Limpar" variant="neutral" size="sm" onPress={() => setDraft([])} />
      }
      footer={
        <Button
          title="Aplicar"
          size="lg"
          style={styles.fill}
          onPress={() => {
            onApply(draft);
            onClose();
          }}
        />
      }
    >
      {searchable && <SearchField value={term} onSearch={setTerm} style={styles.search} />}
      <FlatList
        data={visible}
        keyExtractor={(option) => option.value}
        keyboardShouldPersistTaps="handled"
        bounces={searchable}
        ListEmptyComponent={<Message>Nenhum resultado encontrado</Message>}
        renderItem={({ item, index }) => (
          <OptionRow
            last={index === visible.length - 1}
            label={item.label}
            description={item.description}
            leading={item.leading}
            disabled={item.disabled}
            selected={draft.includes(item.value)}
            onPress={() =>
              setDraft((current) =>
                current.includes(item.value)
                  ? current.filter((other) => other !== item.value)
                  : [...current, item.value],
              )
            }
          />
        )}
      />
    </Sheet>
  );
}

export interface LookupItem {
  id: string;
  label: string;
  sublabel?: string | null;
}

interface LookupSource {
  /** Chave da consulta, para dividir os resultados entre os campos iguais. */
  queryKey: readonly unknown[];
  load: (term: string, signal: AbortSignal) => Promise<LookupItem[]>;
  minChars?: number;
  /** Cadastra o texto digitado quando nada foi encontrado. */
  onCreate?: (term: string) => Promise<LookupItem | null>;
  createLabel?: (term: string) => string;
  leading?: (item: LookupItem) => ReactNode;
}

/** Pesquisa no servidor numa folha: pessoas, processos, contatos. */
export function LookupSheet({
  open,
  onClose,
  title,
  onSelect,
  selectedIds = [],
  queryKey,
  load,
  minChars = 0,
  onCreate,
  createLabel = (term) => `Adicionar “${term}”`,
  leading,
  keepOpen,
}: LookupSource & {
  open: boolean;
  onClose: () => void;
  title: string;
  onSelect: (item: LookupItem) => void;
  selectedIds?: string[];
  /** Escolha múltipla: a folha segue aberta. */
  keepOpen?: boolean;
}) {
  const [term, setTerm] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const applied = useDebounced(term.trim(), 200);
  const ready = applied.length >= minChars;
  const query = useQuery({
    queryKey: ['lookup', ...queryKey, applied],
    queryFn: ({ signal }) => load(applied, signal),
    enabled: open && ready,
    staleTime: 60_000,
    placeholderData: (previous) => previous,
  });
  const items = ready ? (query.data ?? []) : [];
  const select = (item: LookupItem) => {
    onSelect(item);
    if (!keepOpen) onClose();
  };
  const create = async () => {
    if (!onCreate) return;
    setCreating(true);
    setCreateError(null);
    try {
      const created = await onCreate(applied);
      if (created) select(created);
    } catch (error) {
      // A recusa do nome vem no campo ("Esta qualificação já existe."); a mensagem geral não diria o motivo.
      const [reason] = error instanceof ApiError ? Object.values(error.fieldErrors) : [];
      setCreateError(reason ?? errorMessage(error));
    } finally {
      setCreating(false);
    }
  };
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={title}
      tall
      footer={keepOpen && <Button title="Concluir" size="lg" style={styles.fill} onPress={onClose} />}
    >
      <SearchField value={term} onSearch={setTerm} autoFocus style={styles.search} />
      <FlatList
        data={items}
        keyExtractor={(item) => item.id}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        style={query.isPlaceholderData && styles.stale}
        renderItem={({ item, index }) => (
          <OptionRow
            last={index === items.length - 1}
            label={item.label}
            description={item.sublabel ?? undefined}
            leading={leading?.(item)}
            selected={selectedIds.includes(item.id)}
            onPress={() => select(item)}
          />
        )}
        ListEmptyComponent={
          !ready ? (
            <Message>Digite para pesquisar</Message>
          ) : query.error ? (
            <View style={styles.retry}>
              <Message>{errorMessage(query.error)}</Message>
              <Button title="Tentar novamente" variant="neutral" onPress={() => void query.refetch()} />
            </View>
          ) : query.isPending ? (
            <ActivityIndicator color={colors.muted} style={styles.message} />
          ) : (
            <Message>Nenhum resultado encontrado</Message>
          )
        }
        ListFooterComponent={
          onCreate && ready && applied && !query.isFetching && !query.error ? (
            <View style={styles.create}>
              <Button
                title={createLabel(applied)}
                icon="plus"
                variant="neutral"
                loading={creating}
                onPress={() => void create()}
              />
              {createError && (
                <Text tone="danger" align="center">
                  {createError}
                </Text>
              )}
            </View>
          ) : undefined
        }
      />
    </Sheet>
  );
}

/** Escolha de um registro pesquisado no servidor. */
export function LookupField({
  value,
  onChange,
  clearable = true,
  placeholder = 'Selecione',
  sheetTitle,
  queryKey,
  load,
  minChars,
  onCreate,
  createLabel,
  leading,
  ...field
}: Base &
  LookupSource & {
    value: LookupItem | null;
    onChange: (value: LookupItem | null) => void;
    clearable?: boolean;
  }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <PickerField
        {...field}
        value={value?.label}
        placeholder={placeholder}
        onPress={() => setOpen(true)}
        onClear={clearable ? () => onChange(null) : undefined}
      />
      <LookupSheet
        open={open}
        onClose={() => setOpen(false)}
        title={sheetTitle ?? field.label ?? 'Pesquisar'}
        selectedIds={value ? [value.id] : []}
        onSelect={onChange}
        {...{ queryKey, load, minChars, onCreate, createLabel, leading }}
      />
    </>
  );
}

/** Vários registros pesquisados no servidor, com as escolhas em etiquetas. */
export function MultiLookupField({
  value,
  onChange,
  placeholder = 'Selecione',
  sheetTitle,
  queryKey,
  load,
  minChars,
  onCreate,
  createLabel,
  leading,
  ...field
}: Base & LookupSource & { value: LookupItem[]; onChange: (value: LookupItem[]) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <View style={styles.multi}>
      <PickerField
        {...field}
        value={value.length ? (value.length === 1 ? '1 selecionado' : `${value.length} selecionados`) : null}
        placeholder={placeholder}
        onPress={() => setOpen(true)}
      />
      {value.length > 0 && (
        <View style={styles.chips}>
          {value.map((item) => (
            <Chip
              key={item.id}
              onRemove={
                field.disabled ? undefined : () => onChange(value.filter((other) => other.id !== item.id))
              }
            >
              {item.label}
            </Chip>
          ))}
        </View>
      )}
      <LookupSheet
        open={open}
        onClose={() => setOpen(false)}
        title={sheetTitle ?? field.label ?? 'Pesquisar'}
        keepOpen
        selectedIds={value.map((item) => item.id)}
        onSelect={(item) =>
          onChange(
            value.some((other) => other.id === item.id)
              ? value.filter((other) => other.id !== item.id)
              : [...value, item],
          )
        }
        {...{ queryKey, load, minChars, onCreate, createLabel, leading }}
      />
    </View>
  );
}

/** Pesquisa local em listas já carregadas, sem travar a digitação. */
export function useLocalSearch<T>(items: T[], term: string, textOf: (item: T) => string): T[] {
  const wanted = useDeferredValue(normalizeText(term));
  return useMemo(
    () => (wanted ? items.filter((item) => normalizeText(textOf(item)).includes(wanted)) : items),
    [items, wanted, textOf],
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  search: { marginHorizontal: space.lg, marginBottom: space.sm },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: size.touch + 4,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm + 2,
  },
  optionText: { flex: 1, gap: 2 },
  pressed: { backgroundColor: colors.pressed },
  disabled: { opacity: 0.5 },
  stale: { opacity: 0.6 },
  message: { padding: space.xxl },
  retry: { alignItems: 'center' },
  create: { alignItems: 'center', gap: space.sm, padding: space.md },
  multi: { gap: space.sm },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm - 2 },
});
