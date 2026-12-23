import { useEditorGuard } from '@/lib/useEditorGuard';
import { useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Autocomplete,
  Banner,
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
import { api, ApiError } from '@/lib/api';
import { plural } from '@/lib/format';
import { useFormErrors } from '@/lib/forms';
import { suggest } from '@/lib/lookups';
import type { QuickAddProps } from '@/app/quickAdd';
import { ErrorCard } from '@/components/ErrorCard';
import { FileTypeIcon } from '@/components/FileTypeIcon';
import { linkIds, useContextLinks } from '../billing/shared';
import type { DocumentItem, DocumentTemplate, MissingVariable } from './types';

/** Fluxo da origem: modelo, vínculos opcionais, título e formato; campos sem dado e variáveis próprias antes de gerar. */
export default function GeneratedDocumentForm({ context, onClose }: QuickAddProps) {
  const defaults = useContextLinks(context);
  const [link, setLink] = useState(defaults.link);
  const [person, setPerson] = useState(defaults.client);
  const [responsible, setResponsible] = useState<typeof defaults.responsible | null>(defaults.responsible);
  const [templateId, setTemplateId] = useState('');
  const [title, setTitle] = useState<string | null>(null);
  const [format, setFormat] = useState<'DOCX' | 'PDF'>('DOCX');
  const [variables, setVariables] = useState<TemplateCustomVariable[] | null>(null);
  const [missing, setMissing] = useState<MissingVariable[]>([]);
  const [customValues, setCustomValues] = useState<Record<string, string>>({});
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
        // O campo sem dado some no arquivo: a pessoa vê quais são antes de salvar.
        const blank = await api
          .post<{ missing: MissingVariable[] }>('/document-templates/generated-missing', body)
          .catch((e: unknown) => {
            // A tela pode entrar no ar antes da API: sem esta rota (404), gera como antes, sem a conferência.
            if (e instanceof ApiError && e.status === 404) return { missing: [] };
            throw e;
          });
        if (custom.length || blank.missing.length) {
          setMissing(blank.missing);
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
    { link, person, responsible, templateId, title, format, customValues },
    generate.isPending,
  );
  const close = () => editor.close(onClose);
  const pdfEnabled = !template?.storageKey || capabilities.data?.pdfAvailable;
  return (
    <Modal
      open
      size="wide"
      title={
        !variables ? 'Gerar documento' : variables.length ? 'Completar o documento' : 'Conferir o documento'
      }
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
          {missing.length > 0 && (
            <Banner
              tone="warning"
              title={`${plural(missing.length, 'campo do modelo está sem dados e vai', 'campos do modelo estão sem dados e vão')} sair em branco`}
              className={variables.length ? 'mb-4' : undefined}
            >
              <ul className="m-0 list-disc pl-4">
                {[...new Set(missing.map((m) => m.group))].map((group) => (
                  <li key={group}>
                    {`${group}: ${missing
                      .filter((m) => m.group === group)
                      .map((m) => m.label)
                      .join(', ')}`}
                  </li>
                ))}
              </ul>
              <p className="mt-2 mb-0">
                Para preenchê-los, volte e escolha a pessoa ou o processo, ou complete o cadastro.
              </p>
            </Banner>
          )}
          {variables.length > 0 && <p>Campos vazios ficam em branco no documento.</p>}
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
