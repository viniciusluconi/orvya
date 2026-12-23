import { useState } from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { Button } from '@/components/Button';
import { Field, RadioGroup, TextArea } from '@/components/Field';
import { Sheet } from '@/components/Sheet';
import { Text } from '@/components/Text';
import { haptics } from '@/lib/haptics';
import { space } from '@/theme';
import { VOID_REASON_MAX, VOID_REASONS } from './labels';
import type { EnvelopeItem } from './types';

const OPTIONS = [
  ...VOID_REASONS.map((reason) => ({ value: reason as string, label: reason as string })),
  { value: 'other', label: 'Outro motivo' },
];

/**
 * Motivo da anulação, que vai no aviso aos destinatários e não volta atrás. Com `remove`, o envelope em curso é anulado e
 * sai da lista para os Excluídos.
 */
export function VoidSheet({
  envelope,
  remove,
  onClose,
  onConfirm,
}: {
  envelope: Pick<EnvelopeItem, 'id' | 'subject'> | null;
  remove: boolean;
  onClose: () => void;
  /** Resolve `true` quando a anulação deu certo, e a folha fecha. */
  onConfirm: (reason: string) => Promise<boolean>;
}) {
  // O envelope continua na folha enquanto ela desce; cada abertura começa sem motivo escrito.
  const [shown, setShown] = useState(envelope);
  const [wasOpen, setWasOpen] = useState(false);
  const [choice, setChoice] = useState<string>(VOID_REASONS[0]);
  const [other, setOther] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  if (!!envelope !== wasOpen) {
    setWasOpen(!!envelope);
    if (envelope) {
      setShown(envelope);
      setChoice(VOID_REASONS[0]);
      setOther('');
      setError('');
    }
  }

  const submit = async () => {
    const reason = choice === 'other' ? other.trim() : choice;
    if (!reason) {
      setError('Descreva o motivo da anulação.');
      haptics.error();
      return;
    }
    setBusy(true);
    const done = await onConfirm(reason);
    setBusy(false);
    if (done) onClose();
  };

  const action = remove ? 'Anular e excluir' : 'Anular';
  return (
    <Sheet
      open={!!envelope}
      onClose={onClose}
      title={remove ? 'Anular e excluir envelope' : 'Anular envelope'}
      locked={busy}
      footer={
        <>
          <Button
            title="Cancelar"
            variant="neutral"
            size="lg"
            style={styles.fill}
            disabled={busy}
            onPress={onClose}
          />
          <Button
            title={action}
            variant="danger"
            size="lg"
            style={styles.fill}
            loading={busy}
            onPress={() => void submit()}
          />
        </>
      }
    >
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        <Text tone="muted">
          {remove
            ? `“${shown?.subject}” está em curso: para sair do Orvya, ele é anulado antes. Os links de assinatura deixam de funcionar e quem já recebeu o convite é avisado, com o motivo. A anulação não pode ser desfeita; o envelope vai para os Excluídos.`
            : `“${shown?.subject}” passa a Anulado e todos os links de assinatura deixam de funcionar. A anulação não pode ser desfeita: para enviar de novo, copie o envelope pelo computador.`}
        </Text>
        <Field label="Motivo da anulação" required>
          <RadioGroup
            value={choice}
            disabled={busy}
            onChange={(next) => {
              setChoice(next);
              setError('');
            }}
            options={OPTIONS}
          />
        </Field>
        {choice === 'other' && (
          <TextArea
            label="Descreva o motivo"
            required
            autoFocus
            value={other}
            maxLength={VOID_REASON_MAX}
            disabled={busy}
            onChangeText={(text) => {
              setOther(text);
              setError('');
            }}
            error={error}
            extra={
              <Text variant="small" tone="muted" style={styles.counter}>
                {`${other.length}/${VOID_REASON_MAX}`}
              </Text>
            }
          />
        )}
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  counter: { marginLeft: 'auto' },
  content: { gap: space.xl, paddingHorizontal: space.lg, paddingBottom: space.md },
});
