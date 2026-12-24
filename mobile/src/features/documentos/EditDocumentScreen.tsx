import { useQuery } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { documentUpdateSchema } from '@orvya/shared';
import { AddFileButton, PickedFiles } from '@/components/Attachments';
import { Button } from '@/components/Button';
import { Field } from '@/components/Field';
import { FormScreen, useForm } from '@/components/FormScreen';
import { SkeletonCards } from '@/components/Loading';
import { MenuGroup, SwitchRow } from '@/components/Row';
import { ScrollScreen } from '@/components/Screen';
import { ErrorState } from '@/components/States';
import { useToast } from '@/components/Toast';
import { api } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { openFile, shareFile, type PickedFile } from '@/lib/files';
import { goBack } from '@/lib/navigation';
import { useRefreshAreas } from '@/lib/refresh';
import { problemsOf } from '@/lib/validation';
import { space } from '@/theme';
import { CancelHeader } from './CancelHeader';
import { DocumentView } from './DocumentView';
import { DescriptionField, invalidLabels, LinkFields } from './form';
import { UrlField } from './LinkForm';
import { OpenCard } from './OpenCard';
import { linkIds, linkOf } from './rules';
import type { DocumentItem } from './types';
import { checkFiles, documentForm } from './uploads';
import { useDocumentActions } from './useDocumentActions';

/** "Editar documento": descrição, vínculos, responsável, arquivo e se o cliente o vê. */
export function EditDocumentScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const perms = usePerms();
  const query = useQuery({
    queryKey: ['documents', 'edit', id],
    queryFn: ({ signal }) => api.get<DocumentItem>(`/documents/${id}`, undefined, { signal }),
    // O formulário abre com o que está no servidor agora: a última gravação vence, sem aviso de conflito.
    staleTime: 0,
    gcTime: 0,
  });
  const document = query.data;

  if (document?.canEdit && !perms.readOnly) return <EditForm opened={document} />;
  // Quem só consulta vê o documento em blocos; antes de saber, a folha é a do formulário, branca.
  return (
    <ScrollScreen grouped={!!document}>
      <CancelHeader title={document ? 'Documento' : 'Editar documento'} label="Fechar" />
      {document ? (
        <DocumentView document={document} />
      ) : query.error ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <SkeletonCards />
      )}
    </ScrollScreen>
  );
}

function EditForm({ opened }: { opened: DocumentItem }) {
  // Uma atualização de fundo não mexe no que a pessoa está editando nem no que conta como alterado.
  const [document] = useState(opened);
  const perms = usePerms();
  const toast = useToast();
  const refresh = useRefreshAreas();
  const actions = useDocumentActions();
  const [removal, setRemoval] = useState<'no' | 'running' | 'done'>('no');
  const isLink = document.kind === 'LINK';
  /** Documento padrão escrito no Orvya: o texto dele se edita no computador. */
  const isText = document.kind === 'STANDARD' && !document.fileName;

  const form = useForm({
    description: document.description,
    url: document.url ?? '',
    link: linkOf(document),
    contact: document.contact && { id: document.contact.id, label: document.contact.name },
    responsibleId: document.responsibleId as string | null,
    shareWithClient: document.shareWithClient,
    file: null as PickedFile | null,
  });
  const { values, errors, submitting } = form;

  /** Só o que mudou: um vínculo antigo que o servidor não aceita mais não impede as outras alterações. */
  const changes = () => {
    const links = linkIds(values.link);
    const contactId = values.contact?.id ?? null;
    return {
      ...(values.description !== document.description ? { description: values.description } : null),
      ...(isLink && values.url !== document.url ? { url: values.url } : null),
      ...(links.matterId !== document.matterId || links.consultationId !== document.consultationId
        ? links
        : null),
      ...(contactId !== document.contactId ? { contactId } : null),
      ...(values.responsibleId !== document.responsibleId ? { responsibleId: values.responsibleId } : null),
      ...(values.shareWithClient !== document.shareWithClient
        ? { shareWithClient: values.shareWithClient }
        : null),
    };
  };

  const validate = () => {
    const problems = problemsOf(documentUpdateSchema.safeParse(changes()));
    if (!values.responsibleId) problems.responsibleId = 'Escolha o responsável';
    return problems;
  };

  const save = async () => {
    const { file } = values;
    const changed = changes();
    if (!file && !Object.keys(changed).length) return;
    const { shareWithClient, ...fields } = documentUpdateSchema.parse(changed);
    try {
      if (file) {
        const texts = fields as Record<string, string | null | undefined>;
        // A troca do arquivo não leva a visibilidade. Esconder vem antes dela: o cliente não vê o arquivo novo nem por um
        // instante, nem se o envio parar no meio. Mostrar fica para depois.
        const share = () => api.put(`/documents/${document.id}`, { shareWithClient });
        if (shareWithClient === false) await share();
        await api.upload(`/documents/${document.id}/file`, documentForm('file', file, texts), file.size);
        if (shareWithClient) await share();
      } else await api.put(`/documents/${document.id}`, { ...fields, shareWithClient });
    } finally {
      // Também na falha: uma das duas gravações pode ter valido, e a lista mostra.
      void refresh('documents');
    }
    toast.success(isLink ? 'O link foi alterado.' : 'O documento foi alterado.');
  };

  const remove = async () => {
    setRemoval('running');
    setRemoval((await actions.remove(document)) ? 'done' : 'no');
  };
  // Só volta depois de a folha saber que não há mais o que salvar: antes disso, ela perguntaria pelas alterações.
  useEffect(() => {
    if (removal === 'done') goBack();
  }, [removal]);

  return (
    <FormScreen
      title={isLink ? 'Editar link' : 'Editar documento'}
      submitting={submitting || removal === 'running'}
      dirty={form.dirty && removal !== 'done'}
      invalid={invalidLabels(errors)}
      onSubmit={() => form.submit(validate, save)}
    >
      {isLink ? (
        <UrlField
          value={values.url}
          onChange={(url) => form.set({ url })}
          error={errors.url}
          disabled={submitting}
          onOpen={() => void actions.open(document)}
        />
      ) : (
        !isText && (
          <Field label="Arquivo" error={errors.file}>
            <OpenCard
              document={document}
              actions={actions}
              note={values.file ? 'Sai quando você salvar' : undefined}
            />
            {values.file ? (
              <PickedFiles
                files={[values.file]}
                onRemove={() => form.set({ file: null })}
                disabled={submitting}
              />
            ) : (
              <AddFileButton
                label="Substituir arquivo"
                multiple={false}
                disabled={submitting}
                onPick={(files) => {
                  const { accepted, messages } = checkFiles(files);
                  if (accepted[0]) form.set({ file: accepted[0] });
                  if (messages.length) form.setErrors({ ...errors, file: messages.join(' ') });
                }}
              />
            )}
          </Field>
        )
      )}
      <DescriptionField
        label={isText ? 'Título' : 'Descrição'}
        value={values.description}
        onChange={(description) => form.set({ description })}
        error={errors.description}
        disabled={submitting}
      />
      {isText && (
        <Field label="Conteúdo do documento" hint="O texto deste documento é editado pelo computador.">
          <View style={styles.exports}>
            <Button
              title="Baixar em PDF"
              variant="neutral"
              icon="download"
              disabled={!!actions.busyId}
              onPress={() => void actions.download(document, openFile, 'pdf')}
            />
            <Button
              title="Baixar em Word"
              variant="neutral"
              icon="download"
              disabled={!!actions.busyId}
              onPress={() => void actions.download(document, shareFile, 'docx')}
            />
          </View>
        </Field>
      )}
      <LinkFields form={form} />
      {perms.feature('customerPortal') && (
        <MenuGroup>
          <SwitchRow
            label="Visível para o cliente"
            description="Aparece no Portal do Cliente, no processo ou na pessoa vinculada."
            value={values.shareWithClient}
            onChange={(shareWithClient) => form.set({ shareWithClient })}
            disabled={submitting}
            last
          />
        </MenuGroup>
      )}
      <Button
        title={isLink ? 'Excluir link' : 'Excluir documento'}
        variant="dangerSoft"
        size="lg"
        icon="trash-alt"
        disabled={submitting}
        loading={removal === 'running'}
        onPress={() => void remove()}
      />
    </FormScreen>
  );
}

const styles = StyleSheet.create({
  exports: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
});
