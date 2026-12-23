import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { LookupField, type LookupItem } from '@/components/Select';
import { Sheet } from '@/components/Sheet';
import { suggest } from '@/features/comum/lookups';
import { space } from '@/theme';

/** Apenso: escolhe o outro processo. `child` traz outro para este; `parent` leva este para outro. */
export function AttachSheet({
  open,
  as,
  matterId,
  onClose,
  onAttach,
}: {
  open: boolean;
  as: 'child' | 'parent';
  matterId: string;
  onClose: () => void;
  /** Devolve se o apenso foi gravado. */
  onAttach: (otherId: string) => Promise<boolean>;
}) {
  const [target, setTarget] = useState<LookupItem | null>(null);
  const [saving, setSaving] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setTarget(null);
  }
  const source = suggest('matter');
  const save = async () => {
    if (!target) return;
    setSaving(true);
    const saved = await onAttach(target.id);
    setSaving(false);
    if (saved) onClose();
  };
  return (
    <Sheet
      open={open}
      onClose={onClose}
      locked={saving}
      title={as === 'child' ? 'Apensar outro processo a este' : 'Apensar este processo a outro'}
      footer={
        <Button
          title="Apensar"
          size="lg"
          style={styles.fill}
          disabled={!target}
          loading={saving}
          onPress={() => void save()}
        />
      }
    >
      <View style={styles.body}>
        <LookupField
          label={as === 'child' ? 'Processo a ser apensado' : 'Processo principal'}
          required
          placeholder="Digite o título ou número do processo"
          value={target}
          onChange={setTarget}
          queryKey={[...source.queryKey, 'exceto', matterId]}
          load={async (term, signal) =>
            (await source.load(term, signal)).filter((matter) => matter.id !== matterId)
          }
        />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  body: { paddingHorizontal: space.lg, paddingBottom: space.md },
});
