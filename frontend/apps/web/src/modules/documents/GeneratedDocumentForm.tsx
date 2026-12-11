import { useEditorGuard } from '@/lib/useEditorGuard';
import { useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Autocomplete,
  Checkbox,
  EmptyState,
  Field,
  FormRow,
  FormStack,
  Modal,
  ModalActions,
  RadioGroup,
  Select,
  Spinner,
  TextInput,
  useToast,
} from '@orvya/ui';
import { generatedDocumentSchema, hasTitleVariables, type TemplateCustomVariable } from '@orvya/shared';
import { api } from '@/lib/api';
import { useFormErrors } from '@/lib/forms';
import { suggest } from '@/lib/lookups';
import type { QuickAddProps } from '@/app/quickAdd';
import { ErrorCard } from '@/components/ErrorCard';
import { FileTypeIcon } from '@/components/FileTypeIcon';
import { linkIds, useContextLinks } from '../billing/shared';
import type { DocumentItem, DocumentTemplate } from './types';

/** Fluxo da origem: modelo, vínculos opcionais, título e formato; variáveis próprias antes de gerar. */
export default function GeneratedDocumentForm({ context, onClose }: QuickAddProps) {
  const defaults = useContextLinks(context);
  const [link, setLink] = useState(defaults.link);
  const [person, setPerson] = useState(defaults.client);
  const [responsible, setResponsible] = useState<typeof defaults.responsible | null>(defaults.responsible);
  const [templateId, setTemplateId] = useState('');
  const [title, setTitle] = useState<string | null>(null);
  const [format, setFormat] = useState<'DOCX' | 'PDF'>('DOCX');
  const [variables, setVariables] = useState<TemplateCustomVariable[] | null>(null);
  const [customValues, setCustomValues] = useState<Record<string, string>>({});
  const [blankTemplate, setBlankTemplate] = useState(false);
  const { errors, validate, apiError } = useFormErrors();
  const qc = useQueryClient();
  const toast = useToast();
  // Aviso único da geração: o "processando" só abre depois da validação local.
  const toastId = useId();
  const templates = useQuery({
    queryKey: ['documents', 'templates'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<DocumentTemplate[]>('/document-templates', undefined, { signal }),
  });
  const capabilities = useQuery({
    queryKey: ['documents', 'capabilities'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<{ pdfAvailable: boolean }>('/document-templates/capabilities', undefined, { signal }),
  });
  const template = templates.data?.find((t) => t.id === templateId);
  const baseTitle = template?.fileName || template?.title || '';
  const fields = {
    templateId,
    ...linkIds(link),
    contactId: person?.id ?? null,
    responsibleId: responsible?.id ?? '',
    format,
    customValues,
    blankTemplate,
  };
  const preview = useQuery({
    queryKey: ['documents', 'generated-title', templateId, link?.id, person?.id, responsible?.id, baseTitle],
    queryFn: () =>
      api.post<{ title: string }>('/document-templates/generated-title', { ...fields, title: baseTitle }),
    enabled: !!template && title === null && hasTitleVariables(baseTitle) && !!responsible,
  });
  const effectiveTitle = title ?? preview.data?.title ?? baseTitle;
  const generate = useMutation({
    mutationFn: async (complete: boolean) => {
      const body = validate(generatedDocumentSchema, { ...fields, title: title ?? baseTitle });
      if (!body) return;
      if (!complete) {
        const current = await templates.refetch();
        if (current.error) throw current.error;
        const chosen = current.data?.find((t) => t.id === templateId);
        if (!chosen) {
          setTemplateId('');
          toast.error('Este modelo foi excluído. Escolha outro modelo.', { id: toastId });
          return;
        }
        const custom = chosen.customVariables ?? [];
        if (custom.length) {
          setVariables(custom);
          return;
        }
      }
      toast.loading('Gerando documento…', { id: toastId });
      const document = await api.post<DocumentItem>('/documents/generated', body);
      for (const key of ['documents', 'matters', 'contacts', 'consultations'])
        qc.invalidateQueries({ queryKey: [key] });
      context.onSaved?.(document);
      toast.loading('Documento salvo. Baixando o arquivo…', { id: toastId });
      try {
        await api.download(
          `/documents/${document.id}/download`,
          undefined,
          document.fileName || 'documento.docx',
        );
        toast.success('Documento gerado e salvo.', { id: toastId });
      } catch {
        toast.warning('O documento foi salvo, mas o download não foi concluído.', {
          id: toastId,
          description: 'Use Baixar na lista para tentar novamente.',
        });
      }
      editor.commit();
      onClose();
    },
    onError: (e) => apiError(e, toastId),
  });
  const editor = useEditorGuard(
    { link, person, responsible, templateId, title, format, customValues, blankTemplate },
    generate.isPending,
  );
  const close = () => editor.close(onClose);
  const pdfEnabled = !template?.storageKey || capabilities.data?.pdfAvailable;
  return (
    <Modal
      open
      size="wide"
      title={variables ? 'Completar o documento' : 'Gerar documento'}
      onClose={close}
      footer={
        variables ? (
          <ModalActions
            onCancel={() => setVariables(null)}
            cancelLabel="Voltar"
            cancelDisabled={generate.isPending}
            confirmLabel="Gerar documento"
            loading={generate.isPending}
            onConfirm={() => generate.mutate(true)}
          />
        ) : (
          <ModalActions
            onCancel={close}
            cancelDisabled={generate.isPending}
            confirmLabel="Gerar documento"
            loading={generate.isPending}
            disabled={!templates.data?.length || (format === 'PDF' && !pdfEnabled)}
            onConfirm={() => generate.mutate(false)}
          />
        )
      }
    >
      {variables ? (
        <>
          <p>Campos vazios ficam em branco no documento.</p>
          <FormStack>
            {variables.map((v, i) => (
              <Field key={v.name} label={v.label} htmlFor={`custom-${i}`}>
                <TextInput
                  id={`custom-${i}`}
                  value={Object.hasOwn(customValues, v.name) ? customValues[v.name] : ''}
                  maxLength={2000}
                  onChange={(e) => setCustomValues((current) => ({ ...current, [v.name]: e.target.value }))}
                />
              </Field>
            ))}
          </FormStack>
        </>
      ) : (
        <>
          {templates.isLoading ? (
            <Spinner />
          ) : templates.isError ? (
            <ErrorCard error={templates.error} onRetry={() => templates.refetch()} />
          ) : (
            <FormStack>
              {/* Na ordem de preenchimento: modelo e vínculos; depois o título (que sai das variáveis do modelo) e o formato. */}
              <FormRow>
                <Field label="Modelo" required error={errors.templateId} htmlFor="generated-template">
                  <Select
                    id="generated-template"
                    value={templateId}
                    placeholder="Escolha o modelo"
                    options={(templates.data ?? []).map((t) => ({ value: t.id, label: t.title }))}
                    onChange={(e) => {
                      setTemplateId(e.target.value);
                      setTitle(null);
                      setCustomValues({});
                      setFormat('DOCX');
                    }}
                  />
                </Field>
                <Field label="Processo ou atendimento" htmlFor="generated-link">
                  <Autocomplete
                    id="generated-link"
                    value={link}
                    onChange={setLink}
                    load={suggest('matter-or-consultation')}
                    placeholder="Selecione o processo ou atendimento"
                  />
                </Field>
                <Field label="Pessoa" htmlFor="generated-person">
                  <Autocomplete
                    id="generated-person"
                    value={person}
                    onChange={setPerson}
                    load={suggest('contact')}
                    placeholder="Selecione a pessoa"
                  />
                </Field>
                <Field
                  label="Responsável"
                  required
                  htmlFor="generated-responsible"
                  error={errors.responsibleId}
                >
                  <Autocomplete
                    id="generated-responsible"
                    value={responsible}
                    onChange={setResponsible}
                    load={suggest('user')}
                  />
                </Field>
                <Field label="Título" required htmlFor="generated-title" error={errors.title}>
                  <TextInput
                    id="generated-title"
                    value={effectiveTitle}
                    onChange={(e) => setTitle(e.target.value)}
                    maxLength={500}
                  />
                </Field>
                <Field
                  label="Formato"
                  required
                  hint={!pdfEnabled ? 'PDF indisponível no momento.' : undefined}
                >
                  <RadioGroup
                    name="generated-format"
                    value={format}
                    onChange={setFormat}
                    options={[
                      // Os mesmos ícones do Word e do PDF da lista de documentos.
                      {
                        value: 'DOCX',
                        label: 'Word (.docx)',
                        icon: <FileTypeIcon fileName="documento.docx" />,
                        iconOnly: true,
                      },
                      {
                        value: 'PDF',
                        label: 'PDF',
                        icon: <FileTypeIcon fileName="documento.pdf" />,
                        iconOnly: true,
                        disabled: !pdfEnabled,
                      },
                    ]}
                  />
                </Field>
              </FormRow>
              {/* Sem a marca, o documento só é gerado limpo: sem campos, variáveis ou pendências. */}
              <Checkbox
                label="Modelo em branco (gerar com campos a preencher)"
                checked={blankTemplate}
                onCheckedChange={(v) => setBlankTemplate(v === true)}
              />
              {!templates.data?.length && (
                <EmptyState
                  compact
                  illustration="documents"
                  title="Nenhum modelo cadastrado"
                  action={
                    <Link
                      to="/app/documents/templates"
                      onClick={onClose}
                      className="text-primary no-underline hover:underline"
                    >
                      Cadastrar modelos
                    </Link>
                  }
                />
              )}
              {preview.isError && (
                <ErrorCard
                  title="Não foi possível atualizar o título."
                  error={preview.error}
                  onRetry={() => void preview.refetch()}
                />
              )}
            </FormStack>
          )}
        </>
      )}
    </Modal>
  );
}
