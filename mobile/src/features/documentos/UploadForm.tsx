import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { documentFileFieldsSchema } from '@orvya/shared';
import { AddFileButton, AttachmentRow } from '@/components/Attachments';
import { Button } from '@/components/Button';
import { ProgressBar } from '@/components/Card';
import { Field } from '@/components/Field';
import { FormScreen, useForm, type FormScrollRef } from '@/components/FormScreen';
import { Icon } from '@/components/Icon';
import { useFill } from '@/components/Surface';
import { Text } from '@/components/Text';
import { useToast } from '@/components/Toast';
import { ApiError, errorMessage, unconfirmed } from '@/lib/errors';
import type { PickedFile } from '@/lib/files';
import { plural } from '@/lib/format';
import { useRefreshAreas } from '@/lib/refresh';
import { problemsOf } from '@/lib/validation';
import { colors, radius, space } from '@/theme';
import { DescriptionField, invalidLabels, LinkFields, useLinkDefaults } from './form';
import { linkIds } from './rules';
import { checkFiles, DOCUMENT_LIMITS, suggestedDescription, uploadDocuments } from './uploads';

interface Progress {
  sending: PickedFile;
  sent: PickedFile[];
}

/** "Enviar documento": um ou vários arquivos com a mesma descrição e os mesmos vínculos, um documento por arquivo. */
export function UploadForm({
  files: chosen,
  refused,
}: {
  /** Arquivos já escolhidos e conferidos na tela anterior. */
  files: PickedFile[];
  /** Motivo de cada arquivo que ficou de fora. */
  refused: string[];
}) {
  const toast = useToast();
  const refresh = useRefreshAreas();
  const defaults = useLinkDefaults();
  const form = useForm({ files: chosen, description: suggestedDescription(chosen), ...defaults });
  const { values, errors, submitting } = form;
  const [messages, setMessages] = useState(refused);
  const [progress, setProgress] = useState<Progress | null>(null);
  const upload = useRef<AbortController>(null);
  const scroll: FormScrollRef = useRef(null);

  const fields = () => ({
    description: values.description,
    ...linkIds(values.link),
    contactId: values.contact?.id,
    responsibleId: values.responsibleId,
  });

  const setFiles = (files: PickedFile[]) => {
    // A descrição sugerida acompanha os arquivos até a pessoa escrever a dela.
    const untouched = values.description === suggestedDescription(values.files);
    form.set({ files, ...(untouched ? { description: suggestedDescription(files) } : null) });
  };
  const add = (files: PickedFile[]) => {
    const result = checkFiles(files, { ...DOCUMENT_LIMITS, current: values.files });
    setMessages(result.messages);
    if (result.accepted.length) setFiles([...values.files, ...result.accepted]);
  };

  const validate = () => ({
    ...(values.files.length ? null : { files: 'Selecione ao menos um arquivo' }),
    ...problemsOf(documentFileFieldsSchema.safeParse(fields())),
  });

  /** Com parte deles enviada, os que faltam continuam no formulário para tentar de novo. */
  const send = async (): Promise<boolean> => {
    const { description, matterId, consultationId, contactId, responsibleId } =
      documentFileFieldsSchema.parse(fields());
    const total = values.files.length;
    const controller = new AbortController();
    upload.current = controller;
    setMessages([]);
    // O andamento fica junto dos arquivos, no topo; o botão de salvar, no fim.
    scroll.current?.scrollTo({ y: 0, animated: true });
    const result = await uploadDocuments(
      values.files,
      {
        description,
        matterId: matterId ?? undefined,
        consultationId: consultationId ?? undefined,
        contactId: contactId ?? undefined,
        responsibleId: responsibleId ?? undefined,
      },
      { signal: controller.signal, onSending: (sending, sent) => setProgress({ sending, sent }) },
    );
    setProgress(null);
    const sent = result.sent.length;
    // Sem resposta (internet ou cancelamento), o último arquivo pode ter entrado: a lista mostra.
    if (sent || !(result.error instanceof ApiError)) void refresh('documents');
    if (!result.left.length) {
      toast.success(total > 1 ? `${total} documentos foram adicionados.` : 'O documento foi adicionado.');
      return true;
    }
    // Nada entrou: a recusa segue o caminho comum, para o campo certo ou para um aviso.
    const error = unconfirmed(result.error);
    if (!sent && error) throw error;
    form.set({ files: result.left });
    const partial = `${sent} de ${total} documentos foram adicionados.`;
    if (error) toast.warning(partial, { description: errorMessage(error) });
    else toast.info('Envio cancelado.', { description: sent ? partial : undefined });
    return false;
  };

  return (
    <FormScreen
      title="Adicionar documento"
      onSubmit={() => form.submit(validate, send)}
      submitting={submitting}
      dirty={form.dirty || values.files.length > 0}
      invalid={invalidLabels(errors)}
      scrollRef={scroll}
    >
      <Field label="Arquivos" required error={errors.files}>
        {values.files.length > 0 && (
          <View style={styles.files}>
            {values.files.map((file) => (
              <FileRow
                key={file.uri}
                file={file}
                state={
                  !submitting || !progress
                    ? 'idle'
                    : progress.sent.includes(file)
                      ? 'sent'
                      : progress.sending === file
                        ? 'sending'
                        : 'waiting'
                }
                onRemove={() => setFiles(values.files.filter((other) => other !== file))}
              />
            ))}
          </View>
        )}
        {progress && submitting ? (
          <View style={styles.progress} accessibilityLiveRegion="polite">
            <View style={styles.progressText}>
              <Text tone="muted" style={styles.fill}>
                {values.files.length > 1
                  ? `Enviando ${progress.sent.length + 1} de ${values.files.length} documentos…`
                  : 'Enviando documento…'}
              </Text>
              <Button
                title="Cancelar envio"
                variant="neutral"
                size="sm"
                onPress={() => upload.current?.abort()}
              />
            </View>
            {values.files.length > 1 && <ProgressBar value={progress.sent.length / values.files.length} />}
          </View>
        ) : (
          <AddFileButton
            label={values.files.length ? 'Adicionar mais arquivos' : 'Escolher arquivos'}
            {...DOCUMENT_LIMITS}
            current={values.files}
            disabled={submitting}
            onPick={add}
          />
        )}
        {messages.map((message) => (
          <Text key={message} tone="danger">
            {message}
          </Text>
        ))}
      </Field>
      <DescriptionField
        value={values.description}
        onChange={(description) => form.set({ description })}
        error={errors.description}
        disabled={submitting}
      />
      {values.files.length > 1 && (
        <Text tone="muted" style={styles.note}>
          {`A descrição e os vínculos valem para os ${plural(values.files.length, 'arquivo', 'arquivos')}.`}
        </Text>
      )}
      <LinkFields form={form} />
    </FormScreen>
  );
}

/** Arquivo escolhido; durante o envio, mostra o que já entrou e o que está indo. */
function FileRow({
  file,
  state,
  onRemove,
}: {
  file: PickedFile;
  state: 'idle' | 'waiting' | 'sending' | 'sent';
  onRemove: () => void;
}) {
  const fill = useFill();
  return (
    <AttachmentRow
      name={file.name}
      size={file.size}
      mime={file.mime}
      loading={state === 'sending'}
      onRemove={state === 'idle' ? onRemove : undefined}
      trailing={
        state === 'sent' && (
          <Icon name="check-circle" color={colors.success} label="Enviado" style={styles.sent} />
        )
      }
      style={[styles.file, { backgroundColor: fill }]}
    />
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  files: { gap: space.sm },
  file: { paddingLeft: space.md, paddingRight: space.sm, borderRadius: radius.control },
  sent: { marginRight: space.sm },
  progress: { gap: space.xs },
  progressText: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  note: { marginTop: -space.md },
});
