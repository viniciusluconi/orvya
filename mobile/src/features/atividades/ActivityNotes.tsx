import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { TextArea } from '@/components/Field';
import { useUnsavedGuard } from '@/components/FormScreen';
import { Text } from '@/components/Text';
import { useToast } from '@/components/Toast';
import { api, ApiError } from '@/lib/api';
import { confirm } from '@/lib/dialogs';
import { useRefreshAreas } from '@/lib/refresh';
import { colors, radius, space } from '@/theme';
import { activityKey } from './queries';
import { toastRefusal } from './refusal';
import type { ActivityDetail } from './types';

const MAX_NOTES = 10_000;

/** Alguém gravou primeiro: a pessoa escolhe entre ver o que mudou e manter o que escreveu. */
export const confirmConflict = () =>
  confirm({
    title: 'Esta atividade foi alterada por outra pessoa.',
    message: 'O que você escreveu ainda não foi salvo.',
    confirmLabel: 'Ver versão atual',
    cancelLabel: 'Continuar editando',
  });

/**
 * Rascunho das observações. Enquanto difere do salvo, a ação principal da tela vira "Salvar", e sair pergunta antes. Se
 * outra pessoa mudar as observações nesse meio-tempo, nada é gravado por cima sem perguntar.
 */
export function useNotes(
  activity: Pick<ActivityDetail, 'id' | 'type' | 'description' | 'version'> | undefined,
) {
  const toast = useToast();
  const client = useQueryClient();
  const refresh = useRefreshAreas();
  const saved = activity?.description ?? '';
  /** `base`: o texto do servidor quando a pessoa começou a escrever. */
  const [draft, setDraft] = useState<{ text: string; base: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const running = useRef(false);
  const dirty = draft !== null && draft.text.trim() !== saved.trim();
  useUnsavedGuard(dirty, saving);
  const clear = useCallback(() => setDraft(null), []);

  /** `true` quando não resta nada por salvar. */
  const save = async (): Promise<boolean> => {
    if (!activity || !draft || !dirty) return true;
    if (running.current) return false;
    running.current = true;
    setSaving(true);
    const key = activityKey(activity.id);
    const text = draft.text.trim();
    const id = toast.loading('Salvando observações…');
    try {
      if (draft.base !== saved) throw new ApiError(409, 'VERSION_CONFLICT', '');
      const updated = await api.put<ActivityDetail>(
        `/activities/${activity.id}`,
        { description: text || null },
        { query: { scope: 'this' }, headers: { 'If-Match': String(activity.version) } },
      );
      client.setQueryData(key, updated);
      setDraft(null);
      toast.success('Atividade atualizada.', { id });
      void refresh('activities');
      return true;
    } catch (error) {
      if (!(error instanceof ApiError) || error.code !== 'VERSION_CONFLICT') {
        toastRefusal(toast, error, activity, id);
        return false;
      }
      toast.dismiss(id);
      const [discard] = await Promise.all([confirmConflict(), client.refetchQueries({ queryKey: key })]);
      const current = client.getQueryData<ActivityDetail>(key)?.description ?? '';
      setDraft(discard ? null : { text: draft.text, base: current });
      return false;
    } finally {
      running.current = false;
      setSaving(false);
    }
  };

  return {
    value: draft?.text ?? saved,
    change: (text: string) => setDraft((current) => ({ text, base: current?.base ?? saved })),
    dirty,
    saving,
    save,
    clear,
  };
}

/** Observações: campo sempre aberto para quem edita; para os outros, só o texto, quando há. */
export function ActivityNotes({
  notes,
  canEdit,
  signature,
}: {
  notes: ReturnType<typeof useNotes>;
  canEdit: boolean;
  /** Quem alterou por último e quando. */
  signature: string;
}) {
  if (canEdit)
    return (
      <TextArea
        label="Observações"
        placeholder="Digite as observações"
        value={notes.value}
        onChangeText={notes.change}
        maxLength={MAX_NOTES}
        disabled={notes.saving}
        hint={notes.value && !notes.dirty ? signature : undefined}
      />
    );
  if (!notes.value) return null;
  return <TextBlock label="Observações" text={notes.value} signature={signature} />;
}

/** Texto já escrito num quadro cinza, com quem escreveu embaixo. */
export function TextBlock({ label, text, signature }: { label: string; text: string; signature: string }) {
  return (
    <View style={styles.block}>
      <Text variant="medium">{label}</Text>
      {!!text && <Text selectable>{text}</Text>}
      {!!signature && (
        <Text variant="small" tone="muted">
          {signature}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  block: {
    gap: space.xs,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.control,
    backgroundColor: colors.field,
  },
});
