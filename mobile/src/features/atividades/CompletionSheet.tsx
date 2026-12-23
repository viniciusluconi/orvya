import { randomUUID } from 'expo-crypto';
import { useRef, useState } from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { AddFileButton, PickedFiles } from '@/components/Attachments';
import { Button } from '@/components/Button';
import { TextArea } from '@/components/Field';
import { Sheet } from '@/components/Sheet';
import { Banner } from '@/components/States';
import { confirmDiscard } from '@/lib/dialogs';
import { errorMessage } from '@/lib/errors';
import type { PickedFile } from '@/lib/files';
import { haptics } from '@/lib/haptics';
import { space } from '@/theme';
import { closeActivity } from './queries';
import { nounOf } from './rules';
import type { Activity, ActivityDetail } from './types';

const MAX_RESULT = 5000;

/** "Concluir prazo" e "Cancelar prazo": o resultado (ou o motivo) e os documentos, tudo opcional. */
export function CompletionSheet({
  open,
  mode,
  activity,
  onClose,
  onDone,
}: {
  open: boolean;
  mode: 'complete' | 'cancel';
  activity: Pick<Activity, 'id' | 'type' | 'title'>;
  onClose: () => void;
  onDone: (detail: ActivityDetail) => void;
}) {
  const [result, setResult] = useState('');
  const [files, setFiles] = useState<PickedFile[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  /** Mesma chave enquanto se repete o mesmo envio; outros arquivos, outra chave. */
  const intent = useRef({ files: '', key: '' });
  const canceling = mode === 'cancel';
  const title = `${canceling ? 'Cancelar' : 'Concluir'} ${nounOf(activity.type)}`;

  const dismiss = async () => {
    if ((result.trim() || files.length > 0) && !(await confirmDiscard())) return;
    onClose();
  };

  const submit = async () => {
    const chosen = files.map((file) => file.uri).join('\n');
    if (intent.current.files !== chosen || !intent.current.key)
      intent.current = { files: chosen, key: randomUUID() };
    setSaving(true);
    setError('');
    try {
      onDone(await closeActivity(activity.id, mode, { result, files, key: intent.current.key }));
    } catch (failure) {
      haptics.error();
      setError(errorMessage(failure));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={() => void dismiss()}
      title={title}
      description={activity.title}
      locked={saving}
      footer={
        <>
          {canceling && (
            <Button
              title="Voltar"
              variant="neutral"
              size="lg"
              style={styles.fill}
              disabled={saving}
              onPress={() => void dismiss()}
            />
          )}
          <Button
            title={canceling ? title : 'Concluir'}
            variant={canceling ? 'danger' : 'primary'}
            size="lg"
            style={styles.fill}
            loading={saving}
            haptic
            onPress={() => void submit()}
          />
        </>
      }
    >
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        {!!error && (
          <Banner tone="danger">
            {`${error} ${canceling ? 'O motivo' : 'O resultado'} e os documentos foram mantidos. Se a conexão caiu, confira a atividade antes de tentar de novo.`}
          </Banner>
        )}
        <TextArea
          label={canceling ? 'Motivo' : 'Resultado'}
          hint={
            result.length > MAX_RESULT * 0.9
              ? `Opcional. ${result.length.toLocaleString('pt-BR')} de ${MAX_RESULT.toLocaleString('pt-BR')} caracteres.`
              : 'Opcional.'
          }
          placeholder={canceling ? 'Descreva o motivo do cancelamento' : 'Descreva o resultado da atividade'}
          value={result}
          onChangeText={setResult}
          maxLength={MAX_RESULT}
          autoFocus
          disabled={saving}
        />
        <PickedFiles
          files={files}
          disabled={saving}
          onRemove={(file) => setFiles(files.filter((other) => other !== file))}
        />
        <AddFileButton
          label="Adicionar arquivos"
          current={files}
          disabled={saving}
          onPick={(picked) => setFiles([...files, ...picked])}
        />
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { gap: space.lg, paddingHorizontal: space.lg, paddingBottom: space.sm },
});
