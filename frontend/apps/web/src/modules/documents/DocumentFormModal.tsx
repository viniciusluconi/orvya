import type React from 'react';
import { FormErrorSummary, ModalActions } from '@orvya/ui';
import { useEditorGuard } from '@/lib/useEditorGuard';
import GeneratedDocumentForm from './GeneratedDocumentForm';
import { ErrorCard } from '@/components/ErrorCard';
import { useEffect, useId, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Icon,
  Button,
  Field,
  FileDrop,
  Modal,
  RichTextEditor,
  Select,
  Spinner,
  Textarea,
  TextInput,
  useToast,
  type AcOption,
} from '@orvya/ui';
import {
  DOCUMENT_DESCRIPTION_MAX,
  documentFileFieldsSchema,
  documentFromTemplateSchema,
  documentLinkSchema,
  documentUpdateSchema,
  UPLOAD_LIMITS,
  UPLOAD_MAX_FILE_BYTES,
} from '@orvya/shared';
import type { QuickAddProps } from '@/app/quickAdd';
import { api } from '@/lib/api';
import { useMembers } from '@/lib/lookups';
import { LinkFields, linkIds, linkOption, useContextLinks } from '../billing/shared';
import { changedFields, useFormErrors } from '@/lib/forms';
import type { DocumentItem, DocumentTemplate } from './types';

const TITLES = {
  DOCUMENT_FILE: ['Adicionar documento', 'Editar documento'],
  DOCUMENT_LINK: ['Adicionar link', 'Editar link'],
  DOCUMENT_STANDARD: ['Adicionar documento padrão', 'Editar documento padrão'],
} as const;

/** Documento: arquivo (upload múltiplo), link ou documento padrão a partir de modelo (doc 01 §3.15). */
export default function DocumentFormModal(props: QuickAddProps) {
  if (props.kind === 'DOCUMENT_STANDARD' && !props.context.editId)
    return <GeneratedDocumentForm {...props} />;
  return <DocumentEditor {...props} />;
}
function DocumentEditor({ kind: rawKind, context, onClose }: QuickAddProps) {
  const toast = useToast();
  const qc = useQueryClient();
  const editId = context.editId;
  const defaults = useContextLinks(context);
  const { members } = useMembers();
  const [kind, setKind] = useState(rawKind as keyof typeof TITLES);
  const [link, setLink] = useState<AcOption | null>(defaults.link);
  const [client, setClient] = useState<AcOption | null>(defaults.client);
  const [responsible, setResponsible] = useState<AcOption | null>(defaults.responsible);
  const [files, setFiles] = useState<File[]>([]);
  const [description, setDescription] = useState('');
  const [url, setUrl] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [step, setStep] = useState<1 | 2>(1);
  const [html, setHtml] = useState('');
  const [savedId, setSavedId] = useState<string | null>(editId ?? null);
  // O documento como estava quando preencheu o formulário: a edição manda só o que difere dele.
  const opened = useRef<Partial<DocumentItem>>({});
  const { errors, setErrors, validate, apiError, clear } = useFormErrors();

  const templates = useQuery({
    queryKey: ['documents', 'templates'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<DocumentTemplate[]>('/document-templates', undefined, { signal }),
    enabled: kind === 'DOCUMENT_STANDARD' && !editId,
  });
  const existing = useQuery({
    queryKey: ['documents', 'edit', editId],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<DocumentItem>(`/documents/${editId}`, undefined, { signal }),
    enabled: !!editId,
  });

  useEffect(() => {
    const d = existing.data;
    if (!d || editor.dirty) return;
    editor.hydrate();
    opened.current = d;
    setKind(
      d.kind === 'FILE' || (d.kind === 'STANDARD' && d.fileName)
        ? 'DOCUMENT_FILE'
        : d.kind === 'LINK'
          ? 'DOCUMENT_LINK'
          : 'DOCUMENT_STANDARD',
    );
    setDescription(d.description);
    setUrl(d.url ?? '');
    setLink(linkOption(d));
    setClient(d.contact ? { id: d.contact.id, label: d.contact.name } : null);
    const m = members.find((x) => x.userId === d.responsibleId);
    setResponsible({ id: d.responsibleId, label: m?.name ?? '' });
    if (d.kind === 'STANDARD' && !d.fileName) {
      setHtml(d.contentHtml ?? '');
      setStep(2);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [existing.data]);

  // Aviso único das operações do modal: o "processando" só abre depois da validação local.
  const toastId = useId();
  const saving = (message: string) => toast.loading(message, { id: toastId });
  const links = () => ({
    ...linkIds(link),
    contactId: client?.id ?? null,
    responsibleId: responsible?.id ?? null,
  });
  const done = (msg: string, res: unknown) => {
    toast.success(msg, { id: toastId });
    qc.invalidateQueries({ queryKey: ['documents'] });
    qc.invalidateQueries({ queryKey: ['matters'] });
    qc.invalidateQueries({ queryKey: ['contacts'] });
    qc.invalidateQueries({ queryKey: ['consultations'] });
    context.onSaved?.(res);
  };
  const saveFile = useMutation({
    mutationFn: async () => {
      if (editId) {
        const body = validate(documentUpdateSchema, { description, ...links() });
        if (!body) return null;
        saving('Salvando documento…');
        if (files[0]) {
          const data = new FormData();
          data.append('file', files[0]);
          for (const [key, value] of Object.entries(changedFields(body, opened.current)))
            if (value !== undefined) data.append(key, value == null ? '' : String(value));
          return api.upload<DocumentItem>(`/documents/${editId}/file`, data);
        }
        return api.put<DocumentItem>(`/documents/${editId}`, changedFields(body, opened.current));
      }
      const body = validate(documentFileFieldsSchema, { description, ...links() });
      if (!files.length) setErrors((e) => ({ ...e, files: 'Selecione ao menos um arquivo' }));
      if (!body || !files.length) {
        if (body) toast.error('Revise os campos indicados');
        return null;
      }
      saving(files.length > 1 ? `Enviando ${files.length} documentos…` : 'Enviando documento…');
      const fd = new FormData();
      files.forEach((f) => fd.append('files', f));
      fd.append('description', body.description);
      for (const k of ['matterId', 'consultationId', 'contactId', 'responsibleId'] as const)
        if (body[k]) fd.append(k, body[k] as string);
      return api.upload<DocumentItem[]>('/documents', fd);
    },
    onSuccess: (res) => {
      if (!res) return;
      done(
        editId
          ? 'O documento foi alterado.'
          : Array.isArray(res) && res.length > 1
            ? `${res.length} documentos foram adicionados.`
            : 'O documento foi adicionado.',
        res,
      );
      editor.commit();
      onClose();
    },
    onError: (e) => apiError(e, toastId),
  });

  const saveLink = useMutation({
    mutationFn: async () => {
      const raw = { url, description, ...links() };
      if (editId) {
        const body = validate(documentUpdateSchema, raw);
        if (!body) return null;
        saving('Salvando link…');
        return api.put<DocumentItem>(`/documents/${editId}`, changedFields(body, opened.current));
      }
      const body = validate(documentLinkSchema, raw);
      if (!body) return null;
      saving('Salvando link…');
      return api.post<DocumentItem>('/documents/link', body);
    },
    onSuccess: (res) => {
      if (!res) return;
      done(editId ? 'O link foi alterado.' : 'O link foi adicionado.', res);
      editor.commit();
      onClose();
    },
    onError: (e) => apiError(e, toastId),
  });

  const render = useMutation({
    mutationFn: async () => {
      const errs: Record<string, string> = {};
      if (!templateId) errs.templateId = 'Obrigatório';
      if (!description.trim()) errs.title = 'Obrigatório';
      if (!client) errs.contactId = 'Obrigatório';
      if (!responsible) errs.responsibleId = 'Obrigatório';
      if (Object.keys(errs).length) {
        setErrors(errs);
        toast.error('Revise os campos indicados');
        return null;
      }
      saving('Preparando o documento a partir do modelo…');
      return api.post<{ contentHtml: string }>(`/document-templates/${templateId}/render`, {
        ...linkIds(link),
        clientId: client!.id,
      });
    },
    onSuccess: (r) => {
      if (!r) return;
      // Etapa intermediária: o conteúdo aparece no editor, sem aviso de conclusão.
      toast.dismiss(toastId);
      setErrors({});
      setHtml(r.contentHtml);
      setStep(2);
    },
    onError: (e) => apiError(e, toastId),
  });

  /** Salva o documento padrão (cria na primeira vez) e devolve o id. */
  const persistStandard = async (message: string): Promise<string | null> => {
    if (savedId) {
      const body = validate(documentUpdateSchema, { description, contentHtml: html, ...links() });
      if (!body) return null;
      saving(message);
      const changes = changedFields(body, opened.current);
      await api.put(`/documents/${savedId}`, changes);
      // A próxima gravação (baixar de novo, por exemplo) parte do que ficou salvo agora. Não da resposta: o que outra
      // pessoa mudou voltaria como alteração daqui.
      opened.current = { ...opened.current, ...changes } as Partial<DocumentItem>;
      return savedId;
    }
    const body = validate(documentFromTemplateSchema, {
      templateId,
      title: description,
      contentHtml: html,
      ...linkIds(link),
      clientId: client?.id ?? '',
      responsibleId: responsible?.id ?? null,
    });
    if (!body) return null;
    saving(message);
    const d = await api.post<DocumentItem>('/documents/from-template', body);
    opened.current = d;
    setSavedId(d.id);
    return d.id;
  };

  const saveStandard = useMutation({
    mutationFn: () => persistStandard('Salvando documento…'),
    onSuccess: (id) => {
      if (!id) return;
      done(editId ? 'O documento foi alterado.' : 'O documento foi salvo.', { id });
      editor.commit();
      onClose();
    },
    onError: (e) => apiError(e, toastId),
  });
  const download = useMutation({
    mutationFn: async (format: 'pdf' | 'docx') => {
      const id = await persistStandard(`Salvando documento e gerando ${format.toUpperCase()}…`);
      if (!id) return;
      qc.invalidateQueries({ queryKey: ['documents'] });
      await api.download(`/documents/${id}/export`, { format }, `${description || 'documento'}.${format}`);
      return true;
    },
    onSuccess: (downloaded) => {
      if (downloaded) toast.success('Documento salvo e download iniciado.', { id: toastId });
    },
    onError: (e) => apiError(e, toastId),
  });

  const editor = useEditorGuard(
    { kind, link, client, responsible, files, description, url, templateId, html },
    saveFile.isPending || saveLink.isPending || saveStandard.isPending || download.isPending,
  );
  const requestClose = () => editor.close(onClose);

  const title = TITLES[kind]?.[editId ? 1 : 0] ?? 'Documento';
  const descField = (label = 'Descrição') => (
    <Field
      label={label}
      required
      error={errors.description ?? errors.title}
      htmlFor="doc-desc"
      counter={{ value: description.length, max: DOCUMENT_DESCRIPTION_MAX }}
    >
      <Textarea
        id="doc-desc"
        rows={3}
        maxLength={DOCUMENT_DESCRIPTION_MAX}
        value={description}
        onChange={(e) => (clear('description'), clear('title'), setDescription(e.target.value))}
        placeholder="Ex.: Contrato de honorários assinado"
        invalid={!!(errors.description ?? errors.title)}
      />
    </Field>
  );
  const linkFields = (
    <div className="grid-2">
      <LinkFields
        clientLabel="Pessoa"
        clientRequired={false}
        link={link}
        onLink={setLink}
        client={client}
        onClient={(v) => (clear('contactId'), setClient(v))}
        responsible={responsible}
        onResponsible={setResponsible}
        errors={errors}
      />
    </div>
  );

  let body: React.JSX.Element;
  let footer: React.JSX.Element;
  if (editId && existing.isError)
    return (
      <Modal open onClose={requestClose} title="Editar documento">
        <FormErrorSummary errors={errors} />
        <ErrorCard error={existing.error} onRetry={() => existing.refetch()} />
      </Modal>
    );
  if (editId && existing.isLoading) {
    body = <Spinner />;
    footer = (
      <Button variant="cancel" onClick={requestClose}>
        Cancelar
      </Button>
    );
  } else if (kind === 'DOCUMENT_FILE') {
    body = (
      <div className="stack-sm">
        {!editId ? (
          <Field label="Arquivos" required error={errors.files}>
            <FileDrop
              files={files}
              onChange={(f) => (clear('files'), setFiles(f))}
              {...UPLOAD_LIMITS}
              label="Arraste os arquivos aqui ou clique para selecionar"
            />
          </Field>
        ) : (
          <Field label="Substituir arquivo">
            <p className="row [overflow-wrap:anywhere]" style={{ margin: 0 }}>
              <Icon name="file-alt" size="sm" /> {existing.data?.fileName}
            </p>
            <FileDrop
              files={files}
              multiple={false}
              maxSize={UPLOAD_MAX_FILE_BYTES}
              onChange={setFiles}
              label="Arraste o novo arquivo aqui ou clique para substituir"
            />
          </Field>
        )}
        {descField()}
        {linkFields}
      </div>
    );
    footer = (
      <ModalActions
        onCancel={requestClose}
        confirmLabel="Salvar"
        onConfirm={() => saveFile.mutate()}
        loading={saveFile.isPending}
      />
    );
  } else if (kind === 'DOCUMENT_LINK') {
    body = (
      <div className="stack-sm">
        <Field label="Link" required error={errors.url} htmlFor="doc-url">
          <TextInput
            id="doc-url"
            value={url}
            onChange={(e) => (clear('url'), setUrl(e.target.value))}
            placeholder="https://"
            invalid={!!errors.url}
          />
        </Field>
        {descField()}
        {linkFields}
      </div>
    );
    footer = (
      <ModalActions
        onCancel={requestClose}
        confirmLabel="Salvar"
        onConfirm={() => saveLink.mutate()}
        loading={saveLink.isPending}
      />
    );
  } else if (step === 1) {
    body = (
      <div className="stack-sm">
        <Field label="Modelo" required error={errors.templateId} htmlFor="doc-tpl">
          <Select
            id="doc-tpl"
            value={templateId}
            onChange={(e) => (clear('templateId'), setTemplateId(e.target.value))}
            placeholder={templates.isLoading ? 'Carregando…' : 'Selecione o modelo'}
            options={(templates.data ?? []).map((t) => ({ value: t.id, label: t.title }))}
            invalid={!!errors.templateId}
          />
        </Field>
        {linkFields}
        <Field label="Título" required error={errors.title ?? errors.description} htmlFor="doc-title">
          <TextInput
            id="doc-title"
            maxLength={DOCUMENT_DESCRIPTION_MAX}
            value={description}
            onChange={(e) => (clear('title'), setDescription(e.target.value))}
            placeholder="Ex.: Procuração — Maria Souza"
            invalid={!!(errors.title ?? errors.description)}
          />
        </Field>
      </div>
    );
    footer = (
      <ModalActions
        onCancel={requestClose}
        confirmLabel="Continuar"
        onConfirm={() => render.mutate()}
        loading={render.isPending}
      />
    );
  } else {
    body = (
      <div className="stack-sm">
        <Field label="Título" required error={errors.title ?? errors.description} htmlFor="doc-title2">
          <TextInput
            id="doc-title2"
            maxLength={DOCUMENT_DESCRIPTION_MAX}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            invalid={!!(errors.title ?? errors.description)}
          />
        </Field>
        <RichTextEditor value={html} onChange={setHtml} ariaLabel="Conteúdo do documento" />
        {editId && linkFields}
      </div>
    );
    // Salvar e baixar criam o documento na primeira vez: enquanto um deles roda, os demais esperam (sem segundo POST).
    const persisting = saveStandard.isPending || download.isPending;
    footer = (
      <>
        {!editId && !savedId && (
          <Button variant="outline" className="sm:mr-auto" disabled={persisting} onClick={() => setStep(1)}>
            Voltar
          </Button>
        )}
        <Button
          variant="outline"
          disabled={persisting}
          onClick={() => download.mutate('pdf')}
          loading={download.isPending && download.variables === 'pdf'}
        >
          Baixar PDF
        </Button>
        <Button
          variant="outline"
          disabled={persisting}
          onClick={() => download.mutate('docx')}
          loading={download.isPending && download.variables === 'docx'}
        >
          Baixar DOCX
        </Button>
        <Button variant="cancel" onClick={requestClose}>
          Cancelar
        </Button>
        <Button
          variant="default"
          disabled={persisting}
          onClick={() => saveStandard.mutate()}
          loading={saveStandard.isPending}
        >
          Salvar
        </Button>
      </>
    );
  }

  return (
    <Modal
      open
      onClose={requestClose}
      title={title}
      size={kind === 'DOCUMENT_STANDARD' && step === 2 ? 'xwide' : 'wide'}
      accent="var(--primary)"
      footer={footer}
    >
      <FormErrorSummary errors={errors} />
      {body}
    </Modal>
  );
}
