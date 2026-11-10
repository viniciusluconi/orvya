import { ExpandableSearch } from '@orvya/ui';
import { useRequestIntent } from '@/lib/useRequestIntent';
import { useSingleFlight } from '@/lib/useSingleFlight';
import { Controller } from 'react-hook-form';
import { useEditorGuard } from '@/lib/useEditorGuard';
import { useEffect, useId, useState, type ReactNode } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { runBulkItems } from '@/lib/bulkSelection';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm, useFieldArray } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  Button,
  Banner,
  Checkbox,
  Field,
  FileDrop,
  Icon,
  IconButton,
  Modal,
  Select,
  Spinner,
  Textarea,
  TextInput,
  useToast,
} from '@orvya/ui';
import {
  signatureUpdateSchema,
  SIGNATURE_MAX_BYTES,
  SIGNATURE_MAX_DOCUMENTS,
  SIGNATURE_MAX_SIGNERS,
  SIGNATURE_DEFAULT_EXPIRES_DAYS,
  UPLOAD_MAX_TOTAL_BYTES,
} from '@orvya/shared';
import { api, errorMessage } from '@/lib/api';
import { applyApiErrors, onInvalid } from '@/lib/forms';
import { useMe, usePerms } from '@/lib/auth';
import { ErrorCard } from '@/components/ErrorCard';
import type { SemanticIconName } from '@orvya/ui/icons';
import { cn } from '@orvya/ui/lib/utils';
import { FileTypeIcon } from '@/components/FileTypeIcon';
import { DocumentPickerModal, isSignable } from './DocumentPickerModal';
import type { Envelope } from './types';
import type { DocumentItem } from '../documents/types';
import type { ContactListItem, ContactsPage } from '../contacts/types';

type Input = z.input<typeof signatureUpdateSchema>;
type Output = z.output<typeof signatureUpdateSchema>;
type SignerDraft = Input['signers'][number];
const newSigner = (o: Partial<SignerDraft> = {}): SignerDraft => ({
  name: '',
  email: '',
  cpf: '',
  delivery: 'LINK' as const,
  requireEmailCode: false,
  requireIdPhotos: true,
  group: 1,
  ...o,
});
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const looksLikeEmail = (v: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.trim());
/** Documento do envelope: arquivo do computador ou documento do Orvya, na ordem em que será lido. */
type Source = { key: string; file: File } | { key: string; documentId: string; doc?: DocumentItem };
const fileSource = (file: File): Source => ({ key: `${file.name}:${file.size}:${file.lastModified}`, file });

/**
 * Novo envio para assinatura no layout do ODSign (`pages/envelopes/Composer.tsx`): etapas no topo
 * (Documentos, Signatários, Revisar e enviar), um cartão por seção, Configurações recolhidas, o
 * resumo "Revise seu envio" e a barra fixa com a contagem e as ações. "Salvar e enviar" salva, envia
 * e abre a tela com o link de cada signatário para copiar.
 */
const documentIdsOf = (value: unknown): string[] => Array.isArray(value)
  ? [...new Set(value.filter((id): id is string => typeof id === 'string' && !!id))] : [];

export default function EnvelopeForm() {
  const { id } = useParams();
  const location = useLocation();
  const source = new URLSearchParams(location.search).get('documentId');
  // O bloqueio de navegação confirma a saída; o editor não transfere signatários entre alvos.
  return <EnvelopeEditor key={JSON.stringify(id ? ['edit', id] : ['new', source, documentIdsOf(location.state?.documentIds)])} />;
}

function EnvelopeEditor() {
  const location = useLocation();
  const [batchDocumentIds, setBatchDocumentIds] = useState<string[]>(() => {
    const ids: unknown = location.state?.documentIds;
    return documentIdsOf(ids);
  });
  const batchMode = batchDocumentIds.length > 0;
  const canJoin = batchDocumentIds.length > 1 && batchDocumentIds.length <= SIGNATURE_MAX_DOCUMENTS;
  const { id } = useParams(),
    [params] = useSearchParams(),
    navigate = useNavigate(),
    toast = useToast(),
    qc = useQueryClient(),
    perms = usePerms(),
    me = useMe();
  const [sources, setSources] = useState<Source[]>(() => {
    const documentId = params.get('documentId');
    return documentId ? [{ key: documentId, documentId }] : [];
  });
  const [together, setTogether] = useState(false);
  const form = useForm<Input, unknown, Output>({
    resolver: zodResolver(signatureUpdateSchema),
    defaultValues: {
      message: '',
      sequential: false,
      expiresInDays: SIGNATURE_DEFAULT_EXPIRES_DAYS,
      signers: [newSigner()],
    },
  });
  const {
    register,
    handleSubmit,
    control,
    reset,
    watch,
    setError,
    formState: { errors },
  } = form;
  const { fields, append, remove, update } = useFieldArray({ control, name: 'signers', keyName: 'key' });
  const detail = useQuery({
    queryKey: ['signatures', id],
    queryFn: ({ signal }: { signal: AbortSignal }) => api.get<Envelope>(`/signatures/${id}`, undefined, { signal }),
    enabled: !!id,
  });
  const [picking, setPicking] = useState(false),
    [contacts, setContacts] = useState(false),
    [search, setSearch] = useState('');
  useEffect(() => {
    if (detail.data && !editor.dirty) {
      const { title: _title, ...data } = detail.data;
      editor.hydrate();
      reset(data);
    }
  }, [detail.data, reset]);
  // O envio acontece logo após salvar; se falhar, o rascunho continua salvo e o erro é informado.
  const send = async (envelopeId: string) => {
    const current = await api.get<Envelope>(`/signatures/${envelopeId}`);
    if (['IN_PROGRESS', 'COMPLETED'].includes(current.status)) return null;
    if (current.status !== 'DRAFT') return new Error('O envelope foi encerrado. Confira sua situação antes de preparar outro envio.');
    return api.post(`/signatures/${envelopeId}/send`).then(() => null, (err: unknown) => err);
  };
  // Aviso único do envio (salvar → enviar; no lote, com o andamento real).
  const toastId = useId();
  const intent = useRequestIntent();
  const flight = useSingleFlight();
  const save = useMutation({
    mutationFn: async (data: Output) => {
      if (perms.readOnly) throw new Error('Escritório em modo somente leitura.');
      if (batchMode && !(canJoin && together)) {
        const sent: string[] = [], unsent: unknown[] = [];
        const result = await runBulkItems([...batchDocumentIds], async documentId => {
          const doc = await api.get<DocumentItem>(`/documents/${documentId}`);
          if (!isSignable(doc.fileName)) throw new Error('Somente documentos PDF ou DOCX podem ser enviados para assinatura.');
          const envelope = await api.post<Envelope>('/signatures', { ...data, documentId }, undefined, { headers: intent.headers({ ...data, documentId }) });
          const err = await send(envelope.id);
          if (err) unsent.push(err);
          else sent.push(envelope.id);
        }, (done, total) => { if (done < total) toast.loading(`Criando e enviando envelopes… ${done} de ${total}`, { id: toastId }); });
        return { bulk: true as const, total: result.succeeded.length + result.failed.length, sent, unsent, failed: result.failed };
      }
      let envelope: Envelope;
      const chosen: Source[] = batchMode ? batchDocumentIds.map((documentId) => ({ key: documentId, documentId })) : sources;
      const files = chosen.flatMap((s) => ('file' in s ? [s.file] : []));
      if (id) envelope = await api.put<Envelope>(`/signatures/${id}`, data);
      else if (files.length) {
        if (files.some((f) => f.size > SIGNATURE_MAX_BYTES)) throw new Error('O arquivo excede 25 MB.');
        const order = chosen.map((s) => ('file' in s ? { upload: files.indexOf(s.file) } : { documentId: s.documentId }));
        const fd = new FormData();
        files.forEach((f) => fd.append('files', f));
        fd.append('envelope', JSON.stringify({ ...data, sources: order }));
        envelope = await api.upload<Envelope>('/signatures/upload', fd, { headers: intent.headers({ data, sources: chosen.map((s) => s.key) }) });
      } else {
        if (!chosen.length) {
          setError('root', { message: 'Selecione um documento ou envie um arquivo.' });
          throw new Error('Selecione um documento ou envie um arquivo.');
        }
        const documentIds = chosen.flatMap((s) => ('documentId' in s ? [s.documentId] : []));
        envelope = await api.post<Envelope>('/signatures', { ...data, documentIds }, undefined, { headers: intent.headers({ ...data, documentIds }) });
      }
      toast.loading('Rascunho salvo. Enviando para assinatura…', { id: toastId });
      return { envelope, sendError: await send(envelope.id) };
    },
    onMutate: () => toast.loading(batchMode && !(canJoin && together) ? `Criando e enviando ${plural(batchDocumentIds.length, 'envelope', 'envelopes')}…` : 'Salvando o envelope…', { id: toastId }),
    onSuccess: (e) => {
      qc.invalidateQueries({ queryKey: ['signatures'] });
      if (e.bulk === true) {
        const sent = e.sent.length, unsent = e.unsent.length, failed = e.failed.length;
        const details = [
          unsent ? `${plural(unsent, 'rascunho criado, mas não enviado', 'rascunhos criados, mas não enviados')}: ${errorMessage(e.unsent[0])}` : '',
          failed ? `${failed === 1 ? '1 documento não pôde ser preparado' : `${failed} documentos não puderam ser preparados`}: ${errorMessage(e.failed[0].error)}` : '',
        ].filter(Boolean).join(' ');
        if (!unsent && !failed) toast.success(`${plural(sent, 'envelope enviado', 'envelopes enviados')} para assinatura com sucesso.`, { id: toastId });
        else if (!sent && !unsent) toast.error(failed === 1 ? 'O envelope não foi criado.' : `Nenhum dos ${failed} envelopes foi criado.`, { id: toastId, description: details });
        else toast.warning(`${sent} de ${e.total} envelopes enviados para assinatura.`, { id: toastId, description: details });
        if (failed) {
          editor.hydrate();
          setBatchDocumentIds(e.failed.map(item => item.id));
        } else { editor.commit(); navigate('/app/assinaturas'); }
        return;
      }
      editor.commit();
      if (e.sendError) {
        toast.warning('Rascunho salvo, mas não foi possível enviar.', { id: toastId, description: errorMessage(e.sendError) });
        navigate(`/app/assinaturas/${e.envelope.id}`);
        return;
      }
      toast.success('Documento enviado para assinatura.', { id: toastId });
      navigate(`/app/assinaturas/${e.envelope.id}/enviado`);
    },
    onError: (e) => {
      if (e instanceof Error && !(e as { status?: number }).status) toast.error(e.message, { id: toastId });
      else applyApiErrors(e, setError, toast, toastId);
    },
  });
  const editor = useEditorGuard({ values: watch(), sources, batchDocumentIds, together }, save.isPending, !id || !!detail.data);

  if (id && detail.isLoading) return <Spinner />;
  if (detail.isError) return <ErrorCard error={detail.error} onRetry={() => detail.refetch()} />;
  if (id && detail.data && (detail.data.status !== 'DRAFT' || !detail.data.canManage))
    return <Banner>Este envelope não pode ser editado.</Banner>;
  const sequential = watch('sequential');
  const signers = watch('signers') ?? [];
  const named = signers.filter((s) => s.name?.trim());
  const docCount = id ? detail.data?.documents?.length ?? 1 : batchMode ? batchDocumentIds.length : sources.length;
  const separate = batchMode && !(canJoin && together);
  const docsFull = sources.length >= SIGNATURE_MAX_DOCUMENTS;
  const pickedFiles = sources.flatMap((s) => ('file' in s ? [s.file] : []));
  const moveSource = (from: number, to: number) => setSources((current) => {
    const next = [...current];
    next.splice(to, 0, ...next.splice(from, 1));
    return next;
  });
  const expiresInDays = Number(watch('expiresInDays')) || SIGNATURE_DEFAULT_EXPIRES_DAYS;
  const ready = docCount > 0 && named.length > 0;
  const full = fields.length >= SIGNATURE_MAX_SIGNERS;
  // Um signatário novo ocupa a primeira linha vazia; sem linha vazia, entra no fim da lista.
  const addSigner = (s: SignerDraft) => {
    const empty = signers.findIndex((x) => !x.name?.trim() && !x.email?.trim());
    if (empty >= 0) update(empty, { ...signers[empty], ...s });
    else if (!full) append(s);
  };
  const addFromSearch = () => {
    const text = search.trim();
    if (!text) return;
    addSigner(newSigner(looksLikeEmail(text) ? { email: text, delivery: 'EMAIL' } : { name: text }));
    setSearch('');
  };
  const hasMe = signers.some((s) => s.email?.trim().toLowerCase() === me.user.email.toLowerCase());
  const step = !docCount ? 1 : !named.length ? 2 : 3;

  return (
    <div className="mx-auto w-full max-w-3xl">
      <form onSubmit={handleSubmit((v) => flight(() => save.mutateAsync(v)).catch(() => undefined), onInvalid(toast))} noValidate className="flex flex-col gap-5 pb-4"><fieldset disabled={save.isPending} className="contents" onDropCapture={event => { if (save.isPending) { event.preventDefault(); event.stopPropagation(); } }}>
        <header className="flex flex-col gap-2">
          <h1 className="m-0 text-2xl font-semibold text-foreground">
            {id ? 'Preparar envio' : batchMode ? 'Preparar documentos para assinatura' : 'Novo envio'}
          </h1>
          <p className="m-0 text-sm text-muted-foreground">Adicione os documentos e quem deve assinar. Depois de enviar, copie o link de cada signatário.</p>
          <nav aria-label="Etapas do envio" className="mt-1 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
            <Step n={1} href="#envelope-documents" done={docCount > 0} current={step === 1}>Documentos</Step>
            <Step n={2} href="#envelope-signers" done={docCount > 0 && named.length > 0} current={step === 2}>Signatários</Step>
            <Step n={3} href="#envelope-review" current={step === 3}>Revisar e enviar</Step>
          </nav>
        </header>

        {batchMode && (
          <Banner>
            <span className="flex flex-col gap-2">
              <span>
                {separate
                  ? `${batchDocumentIds.length} documento(s) selecionado(s). Será criado e enviado um envelope por documento, com os participantes e o prazo definidos abaixo.`
                  : `${batchDocumentIds.length} documentos selecionados. Quem assina lê as páginas em sequência e assina uma vez; cada documento gera a sua via assinada.`}
              </span>
              {canJoin && <Checkbox label="Reunir em uma única assinatura" checked={together} onCheckedChange={(checked) => setTogether(checked === true)} />}
            </span>
          </Banner>
        )}

        {!id && !batchMode && (
          <Section id="envelope-documents" title="Documentos" required>
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="text-muted-foreground">Até {SIGNATURE_MAX_DOCUMENTS} documentos PDF ou DOCX · 25 MB cada · 29 MB por envio</span>
              {!docsFull && (
                <Button variant="ghost" size="sm" icon={<Icon name="folder_open" size={16} />} onClick={() => setPicking(true)}>
                  Selecionar documento no Orvya
                </Button>
              )}
            </div>
            {sources.length > 0 && (
              <ol aria-label="Documentos do envelope" className="m-0 flex list-none flex-col gap-2 p-0">
                {sources.map((source, i) => (
                  <SourceRow
                    key={source.key}
                    source={source}
                    position={i}
                    count={sources.length}
                    onMove={(to) => moveSource(i, to)}
                    onRemove={() => setSources((current) => current.filter((s) => s.key !== source.key))}
                  />
                ))}
              </ol>
            )}
            {sources.length > 1 && (
              <p className="m-0 text-xs text-muted-foreground">
                Quem assina lê as páginas nesta ordem, em sequência, e assina uma vez. Cada documento gera a sua via assinada.
              </p>
            )}
            <Field error={errors.root?.message}>
              {!docsFull && (
                <FileDrop
                  files={pickedFiles}
                  hideList
                  accept=".pdf,.docx"
                  maxSize={SIGNATURE_MAX_BYTES}
                  maxFiles={SIGNATURE_MAX_DOCUMENTS - (sources.length - pickedFiles.length)}
                  maxTotalSize={UPLOAD_MAX_TOTAL_BYTES}
                  label="Arraste os arquivos para cá ou clique para selecionar"
                  onChange={(files) => setSources((current) => [...current, ...files.filter((f) => !pickedFiles.includes(f)).map(fileSource)])}
                />
              )}
            </Field>
            <DocumentPickerModal
              open={picking}
              onClose={() => setPicking(false)}
              onSelect={(doc) => {
                if (sources.some((s) => 'documentId' in s && s.documentId === doc.id)) toast.warning('Este documento já está no envelope.');
                else setSources((current) => [...current, { key: doc.id, documentId: doc.id, doc }]);
              }}
            />
          </Section>
        )}

        <Section id="envelope-signers" title="Signatários" required>
          <Field label="Adicionar signatário" htmlFor="signer-search">
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Icon name="person_add" size={16} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground" />
                <TextInput
                  id="signer-search"
                  className="pl-9"
                  placeholder="Nome, e-mail ou contato da agenda"
                  value={search}
                  disabled={full}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addFromSearch(); } }}
                />
              </div>
              <Button variant="outline" disabled={!search.trim() || full} onClick={addFromSearch}>Adicionar</Button>
            </div>
          </Field>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            {!hasMe && (
              <Button variant="link" size="sm" className="h-auto px-0" icon={<Icon name="person_check" size={16} />} disabled={full} onClick={() => addSigner(newSigner({ name: me.user.name, email: me.user.email, delivery: 'EMAIL', requireIdPhotos: false }))}>
                Adicionar eu mesmo
              </Button>
            )}
            <Button variant="link" size="sm" className="h-auto px-0" icon={<Icon name="menu_book" size={16} />} disabled={full} onClick={() => setContacts(true)}>
              Escolher da agenda
            </Button>
          </div>
          {fields.length > 1 && (
            <Controller control={control} name="sequential" render={({ field }) => (
              <Checkbox label={<span className="flex flex-col"><span>Definir ordem de assinatura</span><span className="text-xs text-muted-foreground">As pessoas assinam em grupos, na ordem escolhida.</span></span>} name={field.name} ref={field.ref} checked={!!field.value} onCheckedChange={(checked) => field.onChange(checked === true)} onBlur={field.onBlur} />
            )} />
          )}
          {sequential && <Banner>As assinaturas serão coletadas em grupos, na ordem definida. Cada grupo só é notificado após o anterior concluir.</Banner>}
          {typeof errors.signers?.message === 'string' && <Banner tone="danger">{errors.signers.message}</Banner>}
          <div className="flex flex-col gap-3">
            {fields.map((s, i) => {
              const v = signers[i] ?? s;
              return (
                <div key={s.key} className="rounded-lg border border-border bg-card p-4">
                  <div className="mb-3 flex min-h-8 items-center gap-2">
                    {sequential && (
                      <Select aria-label={`Grupo do signatário ${i + 1}`} className="w-28" {...register(`signers.${i}.group`, { valueAsNumber: true })}
                        options={Array.from({ length: Math.max(fields.length, Number(v.group) || 1) }, (_, g) => ({ value: String(g + 1), label: `Grupo ${g + 1}` }))} />
                    )}
                    <strong className="min-w-0 flex-1 truncate text-sm text-foreground">
                      {v.name?.trim() || `Signatário ${i + 1}`}
                      {v.email && v.email.toLowerCase() === me.user.email.toLowerCase() && ' (Você)'}
                    </strong>
                    {fields.length > 1 && (
                      <IconButton label={`Remover signatário ${i + 1}`} variant="ghost" size="icon-sm" onClick={() => remove(i)}>
                        <Icon name="delete" size={16} />
                      </IconButton>
                    )}
                  </div>
                  <div className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-12">
                    <Field label="Nome completo" required error={errors.signers?.[i]?.name?.message} className="sm:col-span-6">
                      <TextInput {...register(`signers.${i}.name`)} autoComplete="name" />
                    </Field>
                    <Field label="E-mail" error={errors.signers?.[i]?.email?.message} className="sm:col-span-6">
                      <TextInput type="email" {...register(`signers.${i}.email`)} />
                    </Field>
                    <Field label="CPF (opcional)" error={errors.signers?.[i]?.cpf?.message} className="sm:col-span-5">
                      <TextInput inputMode="numeric" {...register(`signers.${i}.cpf`)} />
                    </Field>
                    <Field label="Envio via" className="sm:col-span-7">
                      <Select
                        {...register(`signers.${i}.delivery`)}
                        options={[
                          { value: 'LINK', label: 'Link manual (copie o link após o envio)' },
                          { value: 'EMAIL', label: 'E-mail' },
                        ]}
                      />
                    </Field>
                    <div className="flex flex-col gap-2 sm:col-span-12">
                      <span className="text-xs font-normal text-muted-foreground">Autenticar usando</span>
                      <Controller control={control} name={`signers.${i}.requireEmailCode`} render={({ field }) => <Checkbox
                        label="Token por e-mail"
                        name={field.name} ref={field.ref} checked={!!field.value} onCheckedChange={(checked) => field.onChange(checked === true)} onBlur={field.onBlur}
                      />} />
                      <Controller control={control} name={`signers.${i}.requireIdPhotos`} render={({ field }) => <Checkbox
                        label="Foto do documento oficial (frente e verso)"
                        name={field.name} ref={field.ref} checked={!!field.value} onCheckedChange={(checked) => field.onChange(checked === true)} onBlur={field.onBlur}
                      />} />
                    </div>
                  </div>
                  {!docCount && (
                    <p className="mt-3 mb-0 flex items-center gap-1.5 text-sm font-normal text-muted-foreground">
                      <Icon name="info" size={16} /> Não há documentos para assinar
                    </p>
                  )}
                </div>
              );
            })}
          </div>
          <p className="m-0 text-xs text-muted-foreground">
            CPF, data de nascimento, assinatura manuscrita e geolocalização (quando autorizada) são registrados em todas as assinaturas. As fotos do documento entram como evidência, sem conferência da identidade.
          </p>
        </Section>

        <Section title="Mensagem" optional>
          <Field error={errors.message?.message}>
            <Textarea {...register('message')} rows={3} aria-label="Mensagem" placeholder="Escreva uma mensagem para os signatários" />
          </Field>
        </Section>

        <details className="group rounded-xl border border-border bg-card">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-4 text-base font-semibold text-foreground [&::-webkit-details-marker]:hidden">
            Configurações
            <Icon name="keyboard_arrow_down" size={20} />
          </summary>
          <div className="flex flex-col gap-4 border-t border-border px-5 py-4">
            <Field label="Data limite para assinatura (dias)" required error={errors.expiresInDays?.message} hint={`A coleta de assinaturas encerra em ${plural(expiresInDays, 'dia', 'dias')} após o envio.`} className="max-w-xs">
              <TextInput type="number" min={1} max={90} {...register('expiresInDays', { valueAsNumber: true })} />
            </Field>
            <p className="m-0 flex gap-1.5 text-sm text-muted-foreground">
              <Icon name="info" size={16} className="mt-0.5 shrink-0" /> Encerramento automático: o documento é finalizado e selado quando todos assinarem. Na data limite, os pendentes não podem mais assinar.
            </p>
          </div>
        </details>

        <Section id="envelope-review" title="Revise seu envio" badge={
          <span className={cn('inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-normal', ready ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300' : 'bg-muted text-muted-foreground')}>
            <Icon name={ready ? 'check_circle' : 'edit'} size={14} /> {ready ? 'Tudo pronto para continuar' : 'Em preparação'}
          </span>
        }>
          <p className="m-0 -mt-1 text-sm text-muted-foreground">Confira os destinatários, a forma de entrega e o prazo antes de continuar.</p>
          <dl className="m-0 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <ReviewItem label="Documentos">{plural(docCount, 'arquivo adicionado', 'arquivos adicionados')}</ReviewItem>
            <ReviewItem label="Quem assina">{plural(named.length, 'signatário', 'signatários')}</ReviewItem>
            <ReviewItem label="Data limite">{plural(expiresInDays, 'dia', 'dias')} após o envio</ReviewItem>
            <ReviewItem label="Ordem de assinatura">{sequential ? 'Em grupos, na ordem definida' : 'Todos podem assinar ao receber'}</ReviewItem>
          </dl>
          {named.length > 0 && (
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {named.map((s, i) => (
                <li key={i} className="flex items-start gap-2 text-sm">
                  <Icon name="person" size={18} className="mt-0.5 text-muted-foreground" />
                  <div className="flex min-w-0 flex-col">
                    <strong className="truncate text-foreground">{s.name}</strong>
                    <span className="truncate text-muted-foreground">{s.delivery === 'LINK' ? 'Link manual · você compartilha o acesso após o envio' : s.email || 'Confira o endereço de entrega'}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {named.some((s) => s.delivery === 'LINK') && (
            <div className="flex gap-2 rounded-md border border-border bg-muted/50 p-3 text-sm">
              <Icon name="link" size={18} className="mt-0.5 shrink-0 text-muted-foreground" />
              <div className="flex flex-col">
                <strong className="text-foreground">Há signatários com entrega por link manual</strong>
                <span className="text-muted-foreground">Após enviar, copie o link individual e compartilhe com a pessoa correspondente. Esses destinatários não recebem uma solicitação automática por e-mail.</span>
              </div>
            </div>
          )}
        </Section>

        <div className="sticky bottom-3 z-10 flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card px-4 py-3 shadow-none">
          <div className="flex min-w-0 flex-1 flex-col">
            <strong className="text-sm text-foreground">{plural(docCount, 'documento', 'documentos')} · {plural(named.length, 'signatário', 'signatários')}</strong>
            <span className="text-xs text-muted-foreground" role="status">{save.isPending ? 'Enviando…' : !docCount ? 'Adicione pelo menos um documento' : !named.length ? 'Adicione quem deve assinar' : 'Pronto para enviar'}</span>
          </div>
          <Button variant="ghost" onClick={() => navigate(id ? `/app/assinaturas/${id}` : '/app/assinaturas')}>
            Cancelar
          </Button>
          <Button type="submit" loading={save.isPending} disabled={perms.readOnly} iconRight={<Icon name="arrow_forward" size={16} />}>
            {separate ? 'Criar e enviar envelopes' : 'Salvar e enviar'}
          </Button>
        </div>
      </fieldset></form>
      <ContactPickerModal open={contacts} onClose={() => setContacts(false)} onSelect={(c) => {
        const email = c.emails[0]?.address ?? '';
        addSigner(newSigner({ name: c.name, email, cpf: c.documents.cpf ?? '', delivery: email ? 'EMAIL' : 'LINK' }));
        setContacts(false);
      }} />
    </div>
  );
}

/** Linha da lista de documentos: nome, ordem de leitura e remoção. */
function SourceRow({ source, position, count, onMove, onRemove }: { source: Source; position: number; count: number; onMove: (to: number) => void; onRemove: () => void }) {
  const documentId = 'documentId' in source ? source.documentId : '';
  const known = 'file' in source ? undefined : source.doc;
  const fetched = useQuery({
    queryKey: ['documents', documentId],
    queryFn: ({ signal }: { signal: AbortSignal }) => api.get<DocumentItem>(`/documents/${documentId}`, undefined, { signal }),
    enabled: !!documentId && !known,
  });
  const doc = known ?? fetched.data;
  const fileName = 'file' in source ? source.file.name : doc?.fileName ?? '';
  const name = 'file' in source ? source.file.name : doc ? doc.description || doc.fileName : 'Carregando documento…';
  if (fetched.isError) return <li><ErrorCard error={fetched.error} onRetry={() => fetched.refetch()} /></li>;
  return (
    <li className="flex items-center gap-3 rounded-md border border-border bg-muted/50 py-2 pr-2 pl-3">
      <FileTypeIcon fileName={fileName} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm text-foreground">{name}</span>
        {fileName && fileName !== name && <span className="truncate text-xs text-muted-foreground">{fileName}</span>}
      </span>
      {count > 1 && (
        <>
          <IconButton label={`Mover ${name} para cima`} variant="ghost" size="icon-sm" disabled={position === 0} onClick={() => onMove(position - 1)}>
            <Icon name="keyboard_arrow_up" size={16} />
          </IconButton>
          <IconButton label={`Mover ${name} para baixo`} variant="ghost" size="icon-sm" disabled={position === count - 1} onClick={() => onMove(position + 1)}>
            <Icon name="keyboard_arrow_down" size={16} />
          </IconButton>
        </>
      )}
      <IconButton label={`Remover ${name}`} variant="ghost" size="icon-sm" onClick={onRemove}>
        <Icon name="delete" size={16} />
      </IconButton>
    </li>
  );
}

function Step({ n, href, done, current, children }: { n: number; href: string; done?: boolean; current?: boolean; children: ReactNode }) {
  return (
    <a href={href} aria-current={current ? 'step' : undefined} className={cn('inline-flex items-center gap-1.5 no-underline', current ? 'font-normal text-primary-text' : done ? 'text-foreground' : 'text-muted-foreground')}>
      <span className={cn('inline-flex size-5 items-center justify-center rounded-full border text-[11px]', done ? 'border-primary bg-primary-action text-primary-foreground' : current ? 'border-primary text-primary-text' : 'border-border')}>
        {done ? <Icon name="check" size={12} /> : n}
      </span>
      {children}
    </a>
  );
}

function Section({ id, title, required, optional, badge, children }: { id?: string; title: string; required?: boolean; optional?: boolean; badge?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} className="flex scroll-mt-20 flex-col gap-4 rounded-xl border border-border bg-card p-5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="m-0 text-lg font-semibold text-foreground">
          {title}
          {required && <span className="text-destructive" aria-hidden>*</span>}
          {optional && <span className="ml-1 text-sm font-normal text-muted-foreground">(opcional)</span>}
        </h2>
        {badge}
      </div>
      {children}
    </section>
  );
}

function ReviewItem({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="rounded-md bg-muted/50 px-3 py-2">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="m-0 mt-0.5 text-sm text-foreground">{children}</dd>
    </div>
  );
}

/** Contatos da agenda do escritório (pessoas com nome; e-mail e CPF preenchem o signatário). */
function ContactPickerModal({ open, onClose, onSelect }: { open: boolean; onClose: () => void; onSelect: (c: ContactListItem) => void }) {
  const [q, setQ] = useState('');
  const list = useQuery({
    queryKey: ['contacts', 'signer-picker', q],
    queryFn: ({ signal }: { signal: AbortSignal }) => api.get<ContactsPage>('/contacts', { q: q.trim() || undefined, limit: 20 }, { signal }),
    enabled: open,
  });
  const icon: SemanticIconName = 'person';
  return (
    <Modal open={open} onClose={onClose} title="Escolher da agenda" width={560}>
      <div className="flex flex-col gap-3">
        <ExpandableSearch inputLabel="Buscar contato" value={q} onChange={(value) => setQ(value)} />
        {list.isError ? <ErrorCard error={list.error} onRetry={() => list.refetch()} /> : !list.data ? <Spinner /> : !list.data.items.length ? (
          <p className="m-0 text-sm text-muted-foreground">{q.trim() ? 'Nenhum contato encontrado.' : 'Sua agenda ainda não possui contatos.'}</p>
        ) : (
          <ul className="m-0 flex list-none flex-col divide-y divide-border p-0">
            {list.data.items.map((c) => (
              <li key={c.id} className="flex items-center gap-3 py-2">
                <Icon name={icon} size={18} className="text-muted-foreground" />
                <span className="flex min-w-0 flex-1 flex-col">
                  <strong className="truncate text-sm text-foreground">{c.name}</strong>
                  <span className="truncate text-xs text-muted-foreground">{c.emails[0]?.address ?? 'Sem e-mail'}</span>
                </span>
                <Button size="sm" variant="outline" onClick={() => onSelect(c)}>Selecionar</Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
}
