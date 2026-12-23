import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { generatedDocumentSchema, hasTitleVariables } from '@orvya/shared';
import { Button } from '@/components/Button';
import { Field, RadioGroup, TextField } from '@/components/Field';
import { FormScreen, useForm } from '@/components/FormScreen';
import { SkeletonCards } from '@/components/Loading';
import { ScrollScreen } from '@/components/Screen';
import { SelectField } from '@/components/Select';
import { Banner, EmptyState, ErrorState } from '@/components/States';
import { Text } from '@/components/Text';
import { useToast } from '@/components/Toast';
import { api } from '@/lib/api';
import { errorMessage, unconfirmed } from '@/lib/errors';
import { openFile } from '@/lib/files';
import { goBack } from '@/lib/navigation';
import { useRefreshAreas } from '@/lib/refresh';
import { problemsOf } from '@/lib/validation';
import { CancelHeader } from './CancelHeader';
import { invalidLabels, LinkFields, useLinkDefaults } from './form';
import { documentFile, linkIds } from './rules';
import type { DocumentItem, DocumentTemplate } from './types';

/** O servidor pode levar dois minutos para converter o documento. */
const GENERATION_TIMEOUT = 180_000;
/** A folha termina de descer antes de o visualizador subir: o iPhone não mostra um por cima do outro em movimento. */
const SHEET_CLOSING = 650;

interface Values extends ReturnType<typeof useLinkDefaults> {
  templateId: string | null;
  /** Vazio enquanto segue o título do modelo. */
  title: string | null;
  format: 'DOCX' | 'PDF';
  customValues: Record<string, string>;
}

/** "Gerar documento": um modelo do escritório preenchido com os dados dos vínculos, em Word ou PDF. */
export function GenerateForm() {
  const toast = useToast();
  const refresh = useRefreshAreas();
  const defaults = useLinkDefaults();
  const form = useForm<Values>({
    templateId: null,
    title: null,
    format: 'DOCX',
    customValues: {},
    ...defaults,
  });
  const { values, errors, submitting } = form;
  /** Segunda etapa: as variáveis que só este modelo pergunta. */
  const [completing, setCompleting] = useState<DocumentTemplate['customVariables'] | null>(null);

  // Fora da área `documents`: gravar um documento não relê os modelos, que trazem o texto inteiro de cada um.
  const templates = useQuery({
    queryKey: ['lookups', 'document-templates'],
    queryFn: ({ signal }) => api.get<DocumentTemplate[]>('/document-templates', undefined, { signal }),
    staleTime: 5 * 60_000,
  });
  const capabilities = useQuery({
    queryKey: ['lookups', 'document-capabilities'],
    queryFn: ({ signal }) =>
      api.get<{ pdfAvailable: boolean }>('/document-templates/capabilities', undefined, { signal }),
  });
  const template = templates.data?.find((item) => item.id === values.templateId);
  const baseTitle = template?.fileName || template?.title || '';
  const pdfAvailable = !template?.storageKey || capabilities.data?.pdfAvailable === true;

  const bodyWith = (title: string) => ({
    templateId: values.templateId ?? '',
    title,
    ...linkIds(values.link),
    contactId: values.contact?.id ?? null,
    responsibleId: values.responsibleId ?? '',
    format: values.format,
    customValues: values.customValues,
  });

  // O título do modelo pode ter variáveis (nome da pessoa, número do processo): o servidor o devolve preenchido.
  const variable = !!template && values.title === null && hasTitleVariables(baseTitle);
  const preview = useQuery({
    queryKey: [
      'lookups',
      'document-title',
      values.templateId,
      values.link?.id,
      values.contact?.id,
      values.responsibleId,
      baseTitle,
    ],
    queryFn: ({ signal }) =>
      api.post<{ title: string }>('/document-templates/generated-title', bodyWith(baseTitle), { signal }),
    enabled: variable && !!values.responsibleId,
  });
  const title = values.title ?? (variable ? (preview.data?.title ?? '') : baseTitle);

  const generate = async () => {
    try {
      const document = await api.post<DocumentItem>(
        '/documents/generated',
        generatedDocumentSchema.parse(bodyWith(values.title ?? baseTitle)),
        { timeout: GENERATION_TIMEOUT },
      );
      return () => {
        goBack();
        void show(document);
      };
    } catch (error) {
      throw unconfirmed(error);
    } finally {
      // Também na falha: sem resposta, o documento pode ter sido gerado, e a lista mostra.
      void refresh('documents');
    }
  };

  const show = async (document: DocumentItem) => {
    const id = toast.loading('Documento salvo. Baixando o arquivo…');
    try {
      await new Promise((resolve) => setTimeout(resolve, SHEET_CLOSING));
      await openFile(documentFile(document));
      toast.success('Documento gerado e salvo.', { id });
    } catch {
      toast.warning('O documento foi salvo, mas o download não foi concluído.', {
        id,
        description: 'Ele está na lista de documentos.',
        action: { label: 'Abrir', onPress: () => void show(document) },
      });
    }
  };

  const submit = () =>
    form.submit(
      () => problemsOf(generatedDocumentSchema.safeParse(bodyWith(values.title ?? baseTitle))),
      async () => {
        if (completing) return generate();
        // Relê os modelos: o escolhido pode ter sido excluído ou ganhado variáveis no computador.
        const current = await templates.refetch({ throwOnError: true });
        const chosen = current.data?.find((item) => item.id === values.templateId);
        if (!chosen) {
          form.set({ templateId: null });
          toast.error('Este modelo foi excluído. Escolha outro modelo.');
          return false;
        }
        if (chosen.customVariables.length) {
          setCompleting(chosen.customVariables);
          return false;
        }
        return generate();
      },
    );

  if (!templates.data?.length)
    return (
      <ScrollScreen>
        <CancelHeader title="Gerar documento" label="Fechar" />
        {templates.data ? (
          <EmptyState
            illustration="documents"
            title="Nenhum modelo cadastrado"
            description="O administrador do escritório cadastra os modelos pelo computador."
          />
        ) : templates.error ? (
          <ErrorState error={templates.error} onRetry={() => void templates.refetch()} />
        ) : (
          <SkeletonCards />
        )}
      </ScrollScreen>
    );

  if (completing)
    return (
      <FormScreen
        key="variaveis"
        title="Completar o documento"
        submitLabel="Gerar documento"
        submitting={submitting}
        dirty={form.dirty}
        invalid={invalidLabels(errors)}
        onSubmit={submit}
        secondary={
          <Button
            title="Voltar"
            variant="neutral"
            size="lg"
            disabled={submitting}
            onPress={() => setCompleting(null)}
          />
        }
      >
        <Text tone="muted">Campos vazios ficam em branco no documento.</Text>
        {completing.map(({ name, label }) => (
          <TextField
            key={name}
            label={label}
            value={values.customValues[name] ?? ''}
            onChangeText={(text) => form.set({ customValues: { ...values.customValues, [name]: text } })}
            maxLength={2000}
            disabled={submitting}
          />
        ))}
      </FormScreen>
    );

  return (
    <FormScreen
      key="modelo"
      title="Gerar documento"
      submitLabel="Gerar documento"
      submitting={submitting}
      dirty={form.dirty}
      disabled={values.format === 'PDF' && !pdfAvailable}
      invalid={invalidLabels(errors)}
      onSubmit={submit}
    >
      <SelectField
        label="Modelo"
        required
        value={values.templateId}
        onChange={(templateId) => form.set({ templateId, title: null, customValues: {}, format: 'DOCX' })}
        options={templates.data.map((item) => ({ value: item.id, label: item.title }))}
        placeholder="Escolha o modelo"
        error={errors.templateId}
        disabled={submitting}
      />
      <LinkFields
        form={form}
        linkPlaceholder="Selecione o processo ou atendimento"
        contactPlaceholder="Selecione a pessoa"
      />
      <TextField
        label="Título"
        required
        value={title}
        onChangeText={(text) => form.set({ title: text })}
        maxLength={500}
        placeholder={variable && preview.isFetching ? 'Preparando o título…' : undefined}
        error={errors.title}
        disabled={submitting}
      />
      {preview.isError && variable && (
        <Banner
          tone="danger"
          title="Não foi possível atualizar o título."
          action={{ label: 'Tentar novamente', onPress: () => void preview.refetch() }}
        >
          {errorMessage(preview.error)}
        </Banner>
      )}
      <Field
        label="Formato"
        required
        hint={template && !pdfAvailable ? 'PDF indisponível no momento.' : undefined}
      >
        <RadioGroup
          inline
          value={values.format}
          onChange={(format) => form.set({ format })}
          options={[
            { value: 'DOCX', label: 'Word' },
            { value: 'PDF', label: 'PDF', disabled: !pdfAvailable },
          ]}
          disabled={submitting}
        />
      </Field>
    </FormScreen>
  );
}
