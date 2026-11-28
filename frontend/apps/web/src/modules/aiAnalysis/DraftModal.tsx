import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Banner, Button, Checkbox, Field, Modal, RichTextView, Select, Skeleton, Textarea, useToast } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { api, ApiError, errorMessage } from '@/lib/api';
import type { DocumentItem, DocumentTemplate } from '@/modules/documents/types';
import { AiBlocked, AiDisclaimer, AiFailed, AiFeedback, AiList, AiNotes, AiPending, CaseLawFlags } from './AiParts';
import { aiReadable, DRAFT_TYPES, type DraftAiResult, isPending, useAiAnalysis, useRequestAiAnalysis, useSaveDraftDocument } from './api';

const MAX_DOCS = 5;

interface DraftForm {
  type: string;
  instructions: string;
  documentIds: string[];
  templateId: string;
}

const EMPTY: DraftForm = { type: '', instructions: '', documentIds: [], templateId: '' };

/**
 * Minuta com IA a partir do processo (fase 2): tipo de documento, orientações do advogado, até 5 documentos do processo
 * e, se quiser, um modelo do escritório. A minuta sai com marcadores [preencher], [inserir precedente] e
 * [conferir dispositivo] no lugar do que a IA não pode afirmar, e só vira documento do processo quando a pessoa salva.
 * Com `initial` (a minuta de resposta pedida na página da publicação), abre direto no formulário, já preenchido.
 */
export function DraftModal({ matterId, onClose, initial }: { matterId: string; onClose: () => void; initial?: Partial<DraftForm> }) {
  const toast = useToast();
  const q = useAiAnalysis<DraftAiResult>('DRAFT', matterId);
  const request = useRequestAiAnalysis<DraftAiResult>('DRAFT', matterId);
  const save = useSaveDraftDocument(matterId);
  const a = q.data?.analysis ?? null;
  const blocked = q.data?.blockedReason ?? null;
  const [form, setForm] = useState<DraftForm>(() => ({ ...EMPTY, ...initial }));
  const [editing, setEditing] = useState<boolean | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  // Abre na última minuta, se houver; senão (ou com `initial`), no formulário.
  useEffect(() => {
    if (editing === null && q.isSuccess) setEditing(!!initial || !q.data?.analysis);
  }, [q.isSuccess, q.data, editing, initial]);
  const docs = useQuery({
    queryKey: ['documents', 'matter', matterId, 'ai-draft'],
    queryFn: ({ signal }) => api.get<{ items: DocumentItem[] }>('/documents', { matterId, limit: 100 }, { signal }),
    enabled: editing === true,
  });
  const templates = useQuery({ queryKey: ['documents', 'templates'], queryFn: ({ signal }) => api.get<DocumentTemplate[]>('/document-templates', undefined, { signal }), enabled: editing === true });
  const readable = (docs.data?.items ?? []).filter(aiReadable);

  const generate = () => {
    if (!form.type) {
      setErrors({ 'options.type': 'Escolha o tipo de documento.' });
      return;
    }
    setErrors({});
    request.mutate(
      { refresh: true, options: { type: form.type, instructions: form.instructions, documentIds: form.documentIds, templateId: form.templateId || null } },
      {
        onSuccess: () => setEditing(false),
        onError: (e) => {
          if (e instanceof ApiError) setErrors(e.fieldErrors);
          toast.error(errorMessage(e));
        },
      },
    );
  };
  const again = () => {
    const o = (a?.options ?? {}) as Partial<DraftForm>;
    setForm({ type: String(o.type ?? ''), instructions: String(o.instructions ?? ''), documentIds: Array.isArray(o.documentIds) ? o.documentIds.map(String) : [], templateId: String(o.templateId ?? '') });
    setEditing(true);
  };
  const toggleDoc = (id: string, on: boolean) => setForm((f) => ({ ...f, documentIds: on ? [...f.documentIds, id].slice(0, MAX_DOCS) : f.documentIds.filter((x) => x !== id) }));

  let body;
  if (q.isLoading || editing === null) body = <Skeleton count={4} height={18} />;
  else if (q.isError) body = <ErrorCard error={q.error} onRetry={() => q.refetch()} title="Não foi possível carregar a minuta com IA." />;
  else if (blocked) body = <AiBlocked reason={blocked} />;
  else if (editing)
    body = (
      <div className="stack">
        <Field label="Tipo de documento" required htmlFor="ai-draft-type" error={errors['options.type']}>
          <Select id="ai-draft-type" placeholder="Escolha" value={form.type} options={DRAFT_TYPES} invalid={!!errors['options.type']} onChange={(e) => setForm({ ...form, type: e.target.value })} />
        </Field>
        <Field label="Orientações para a minuta" htmlFor="ai-draft-instructions" error={errors['options.instructions']} hint="Teses, pedidos, fatos a destacar, o que rebater.">
          <Textarea id="ai-draft-instructions" rows={6} maxLength={4000} value={form.instructions} onChange={(e) => setForm({ ...form, instructions: e.target.value })} />
        </Field>
        <Field label={`Documentos do processo para a IA ler (até ${MAX_DOCS})`} error={errors['options.documentIds']}>
          {docs.isLoading ? (
            <Skeleton count={2} height={18} />
          ) : readable.length ? (
            <div className="stack-sm">
              {readable.map((d) => (
                <Checkbox
                  key={d.id}
                  label={d.description}
                  checked={form.documentIds.includes(d.id)}
                  disabled={!form.documentIds.includes(d.id) && form.documentIds.length >= MAX_DOCS}
                  onCheckedChange={(v) => toggleDoc(d.id, v === true)}
                />
              ))}
            </div>
          ) : (
            <p className="m-0 text-sm text-muted-foreground">Nenhum documento em PDF, Word ou texto neste processo.</p>
          )}
        </Field>
        <Field label="Modelo do escritório" htmlFor="ai-draft-template" error={errors['options.templateId']} hint="A minuta segue a estrutura e o estilo dele.">
          <Select id="ai-draft-template" value={form.templateId} options={[{ value: '', label: 'Nenhum' }, ...(templates.data ?? []).map((t) => ({ value: t.id, label: t.title }))]} onChange={(e) => setForm({ ...form, templateId: e.target.value })} />
        </Field>
        <p className="m-0 text-sm text-muted-foreground">A IA não cita jurisprudência: deixa [inserir precedente] no lugar.</p>
      </div>
    );
  else if (!a) body = null;
  else if (isPending(a)) body = <AiPending label="Escrevendo a minuta com IA" />;
  else if (a.status === 'FAILED') body = <AiFailed analysis={a} onRetry={again} />;
  else if (a.result) {
    const r = a.result;
    body = (
      <div className="stack">
        {r.savedDocumentId && (
          <Banner tone="success" title="Minuta salva nos documentos do processo" action={<Button asChild variant="outline" size="sm"><Link to={`/app/matters/${matterId}?tab=documents`} onClick={onClose}>Abrir documentos</Link></Button>}>
            Edite e exporte em Word ou PDF pelo documento.
          </Banner>
        )}
        {r.remarks && <Banner tone="info" title="Observações para o advogado">{r.remarks}</Banner>}
        <div className="rounded-md border border-border p-4">
          <RichTextView html={r.html} />
        </div>
        <AiList title="Para completar ou conferir" items={r.pending} />
        <CaseLawFlags flags={r.flags} />
        <AiNotes notes={r.notes} />
        <AiDisclaimer analysis={a} />
      </div>
    );
  }

  const done = !editing && a?.status === 'DONE' && !!a.result;
  return (
    <Modal
      open
      onClose={onClose}
      title="Minuta com IA"
      description={done && a?.result ? a.result.title : 'A partir do processo, das suas orientações e dos documentos escolhidos.'}
      size="wide"
      headerActions={done && a ? <AiFeedback analysis={a} kind="DRAFT" subjectId={matterId} /> : undefined}
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-x-6 gap-y-2">
            {!editing && !blocked && a && !isPending(a) && <Button variant="ghost" onClick={again}>Nova minuta</Button>}
            {/* No formulário com uma minuta pronta (aberto já preenchido ou pela "Nova minuta"): volta para ela sem gerar outra. */}
            {editing && !blocked && a?.status === 'DONE' && a.result && <Button variant="ghost" onClick={() => setEditing(false)}>Ver a última minuta</Button>}
          </div>
          <div className="flex min-w-0 max-w-full flex-wrap gap-x-6 gap-y-2">
            <Button variant="outline" onClick={onClose}>Fechar</Button>
            {editing && !blocked && <Button loading={request.isPending} onClick={generate}>Gerar minuta</Button>}
            {done && a && !a.result?.savedDocumentId && (
              <Button className="max-w-full max-sm:h-auto max-sm:min-h-(--control-h-md) max-sm:py-2 max-sm:whitespace-normal" loading={save.isPending} onClick={() => save.mutate(a.id, { onSuccess: () => toast.success('Minuta salva nos documentos do processo.'), onError: (e) => toast.error(errorMessage(e)) })}>
                Salvar como documento do processo
              </Button>
            )}
          </div>
        </div>
      }
    >
      {body}
    </Modal>
  );
}
