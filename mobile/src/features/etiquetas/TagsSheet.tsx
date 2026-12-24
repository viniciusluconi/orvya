import { useEffect, useRef, useState } from 'react';
import { FlatList, Pressable, StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { MARK, SearchField } from '@/components/Field';
import { Icon } from '@/components/Icon';
import { Skeleton } from '@/components/Loading';
import { Pop } from '@/components/Pop';
import { Sheet } from '@/components/Sheet';
import { ErrorState } from '@/components/States';
import { RowLine } from '@/components/Surface';
import { Text } from '@/components/Text';
import { useToast } from '@/components/Toast';
import { api } from '@/lib/api';
import { haptics } from '@/lib/haptics';
import { useRefreshAreas } from '@/lib/refresh';
import { normalizeText } from '@/lib/text';
import { colors, radius, size, space } from '@/theme';
import { useTags, type TagRef } from './api';
import { TagDot } from './TagDot';

type TagEntity = 'CONTACT' | 'MATTER' | 'CONSULTATION';

/** Limite do servidor por registro. */
const MAX_TAGS = 20;
/** Acima desta quantidade de etiquetas no escritório, a folha ganha a pesquisa. */
const SEARCH_ABOVE = 12;

interface TagsSheetProps {
  open: boolean;
  onClose: () => void;
  entity: TagEntity;
  id: string;
  /** Etiquetas atuais do registro. */
  value: string[];
  /** Depois de gravar, com a lista completa. */
  onChanged?: (tagIds: string[]) => void;
}

/** Folha "Etiquetas": marca e desmarca na hora, gravando a cada toque. */
export const TagsSheet = (props: TagsSheetProps) => (
  // Uma por registro: a gravação de um processo não se mistura com a do próximo aberto na mesma lista.
  <RecordTags key={`${props.entity} ${props.id}`} {...props} />
);

function RecordTags({ open, onClose, entity, id, value, onChanged }: TagsSheetProps) {
  const query = useTags(open);
  const { selected, toggle } = useTagSelection({ entity, id, value, onChanged });
  const [term, setTerm] = useState('');
  const tags = query.data ?? [];
  const searchable = tags.length > SEARCH_ABOVE;
  const wanted = normalizeText(term);
  const visible = wanted ? tags.filter((tag) => normalizeText(tag.name).includes(wanted)) : tags;
  const full = selected.length >= MAX_TAGS;
  const close = () => {
    setTerm('');
    onClose();
  };
  return (
    <Sheet
      open={open}
      onClose={close}
      title="Etiquetas"
      description={full ? `Máximo de ${MAX_TAGS} etiquetas por registro.` : undefined}
      tall={searchable}
      footer={<Button title="Concluir" size="lg" style={styles.fill} onPress={close} />}
    >
      {searchable && <SearchField value={term} onSearch={setTerm} style={styles.search} />}
      <FlatList
        data={visible}
        keyExtractor={(tag) => tag.id}
        keyboardShouldPersistTaps="handled"
        bounces={searchable}
        ListEmptyComponent={
          query.data ? (
            <Text tone="muted" align="center" style={styles.message}>
              {wanted ? 'Nenhum resultado encontrado' : 'Nenhuma etiqueta cadastrada.'}
            </Text>
          ) : query.error ? (
            <ErrorState compact error={query.error} onRetry={() => void query.refetch()} />
          ) : (
            <TagsSkeleton />
          )
        }
        renderItem={({ item, index }) => (
          <TagOption
            tag={item}
            last={index === visible.length - 1}
            checked={selected.includes(item.id)}
            disabled={full && !selected.includes(item.id)}
            onPress={() => toggle(item.id)}
          />
        )}
      />
    </Sheet>
  );
}

function TagOption({
  tag,
  last,
  checked,
  disabled,
  onPress,
}: {
  tag: TagRef;
  last: boolean;
  checked: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={tag.name}
      accessibilityState={{ checked, disabled }}
      disabled={disabled}
      onPress={() => {
        haptics.selection();
        onPress();
      }}
      style={({ pressed }) => [
        styles.option,
        pressed && { backgroundColor: colors.pressed },
        disabled && styles.disabled,
      ]}
    >
      <View style={[styles.box, checked && styles.boxChecked]}>
        <Pop on={checked}>
          <Icon name="check" size="small" color={colors.inverse} />
        </Pop>
      </View>
      <TagDot color={tag.color} />
      <Text variant="input" style={styles.fill}>
        {tag.name}
      </Text>
      {!last && <RowLine />}
    </Pressable>
  );
}

function TagsSkeleton() {
  return (
    <View accessible accessibilityLabel="Carregando" accessibilityState={{ busy: true }}>
      {[42, 28, 36, 24].map((width) => (
        <View key={width} style={styles.option}>
          <Skeleton width={MARK} height={MARK} />
          <Skeleton width={`${width}%`} height={14} />
        </View>
      ))}
    </View>
  );
}

/**
 * Seleção que aparece na hora e grava em seguida. Os toques dados durante uma gravação seguem juntos na próxima, e uma
 * recusa volta ao que está gravado. Quando o registro atualizado chega, vale o dele, inclusive a mudança de outra pessoa.
 */
function useTagSelection({
  entity,
  id,
  value,
  onChanged,
}: Pick<TagsSheetProps, 'entity' | 'id' | 'value' | 'onChanged'>) {
  const toast = useToast();
  const refresh = useRefreshAreas();
  const [saving, setSaving] = useState(false);
  // `from`: as etiquetas do registro quando a pessoa começou a marcar.
  const [local, setLocal] = useState<{ from: string; tagIds: string[] } | null>(null);
  const next = useRef<string[] | null>(null);
  const running = useRef(false);
  const left = useRef(false);
  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
    };
  }, []);
  const from = value.join(' ');
  const selected = local && (saving || local.from === from) ? local.tagIds : value;

  const save = async () => {
    if (running.current) return;
    running.current = true;
    setSaving(true);
    let saved: string[] | null = null;
    try {
      while (next.current) {
        const tagIds = next.current;
        next.current = null;
        saved = (await api.put<{ tagIds: string[] }>('/tags/assign', { entity, id, tagIds })).tagIds;
      }
      if (saved) setLocal({ from, tagIds: saved });
    } catch (error) {
      next.current = null;
      setLocal(saved && { from, tagIds: saved });
      toast.error(error);
    } finally {
      running.current = false;
      setSaving(false);
    }
    if (!saved) return;
    if (!left.current) onChanged?.(saved);
    void refresh('tags');
  };

  const toggle = (tagId: string) => {
    const tagIds = selected.includes(tagId)
      ? selected.filter((other) => other !== tagId)
      : [...selected, tagId];
    next.current = tagIds;
    setLocal({ from, tagIds });
    void save();
  };

  return { selected, toggle };
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  search: { marginHorizontal: space.lg, marginBottom: space.sm },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm + 2,
    minHeight: size.touch + 4,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm + 2,
  },
  disabled: { opacity: 0.5 },
  // A caixa de marcar dos formulários.
  box: {
    width: MARK,
    height: MARK,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: colors.control,
    borderRadius: radius.badge,
    backgroundColor: colors.background,
  },
  boxChecked: { borderColor: colors.primary, backgroundColor: colors.primary },
  message: { padding: space.xxl },
});
