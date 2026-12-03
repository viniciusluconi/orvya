import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, EmptyState, Field, FormStack, Icon, Modal, SearchBox, Skeleton, Table, Tabs, TextInput, Textarea, useConfirm, useToast } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { api, errorMessage } from '@/lib/api';
import { useSaPerms } from '../../ui';
import type { AssistantSummary, CaptainDocumentRow, CaptainResponseRow } from './types';

const DOC_STATUS: Record<CaptainDocumentRow['status'], { label: string; tone: 'success' | 'warning' | 'danger' }> = {
  ready: { label: 'Pronto', tone: 'success' },
  processing: { label: 'Processando', tone: 'warning' },
  failed: { label: 'Falhou', tone: 'danger' },
};

/** Documentos do assistente (Captain › Documentos do Chatwoot): página por URL ou texto colado. */
export function DocumentsTab({ assistant }: { assistant: AssistantSummary }) {
  const { canWrite } = useSaPerms();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const key = ['sa', 'captain', 'documents', assistant.id];
  const docs = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api.get<{ documents: CaptainDocumentRow[] }>(`/superadmin/captain/assistants/${assistant.id}/documents`, undefined, { signal }),
    refetchInterval: (q) => (q.state.data?.documents.some((d) => d.status === 'processing') ? 4000 : false),
  });
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<'url' | 'text'>('url');
  const [form, setForm] = useState({ title: '', url: '', content: '' });
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    try {
      const data = await api.post<{ documents: CaptainDocumentRow[] }>(`/superadmin/captain/assistants/${assistant.id}/documents`, mode === 'url' ? { title: form.title || null, url: form.url } : { title: form.title || null, content: form.content });
      qc.setQueryData(key, data);
      void qc.invalidateQueries({ queryKey: ['sa', 'captain', 'assistants'] });
      setOpen(false);
      setForm({ title: '', url: '', content: '' });
      toast.success(mode === 'url' ? 'Documento adicionado. A página está sendo lida.' : 'Documento adicionado.');
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };
  const remove = async (d: CaptainDocumentRow) => {
    if (!(await confirm({ title: 'Excluir o documento?', message: `O Captain deixa de consultar “${d.title}”.`, confirmLabel: 'Excluir', danger: true }))) return;
    try {
      qc.setQueryData(key, await api.del<{ documents: CaptainDocumentRow[] }>(`/superadmin/captain/assistants/${assistant.id}/documents/${d.id}`));
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const rows = docs.data?.documents ?? [];
  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">Fontes que o Captain consulta antes de responder. Páginas são lidas pelo servidor; o texto colado vale como está.</p>
        {canWrite && <Button className="captain-button" icon={<Icon name="plus" />} onClick={() => setOpen(true)}>Novo documento</Button>}
      </div>
      {docs.isLoading && <Skeleton height={44} count={3} />}
      {docs.isError && <ErrorCard title="Não foi possível carregar os documentos." error={docs.error} onRetry={() => void docs.refetch()} />}
      {docs.data && (rows.length ? (
        <Table
          rows={rows}
          rowKey={(d) => d.id}
          columns={[
            { key: 'title', header: 'Documento', render: (d) => <span className="font-medium">{d.title}</span> },
            { key: 'source', header: 'Origem', render: (d) => <span className="text-muted-foreground">{d.sourceUrl ?? 'Texto'}</span> },
            { key: 'status', header: 'Situação', render: (d) => <Badge tone={DOC_STATUS[d.status].tone} title={d.error ?? undefined}>{DOC_STATUS[d.status].label}</Badge> },
            ...(canWrite ? [{ key: 'actions', header: '', align: 'right' as const, render: (d: CaptainDocumentRow) => <Button variant="ghost" size="sm" onClick={() => void remove(d)}>Excluir</Button> }] : []),
          ]}
        />
      ) : <EmptyState title="Nenhum documento" description="Adicione a central de ajuda, páginas de planos ou textos de referência." />)}
      <Modal open={open} onClose={() => setOpen(false)} title="Novo documento" footer={<><Button variant="cancel" onClick={() => setOpen(false)}>Cancelar</Button><Button className="captain-button" onClick={() => void save()} disabled={saving || (mode === 'url' ? !form.url.trim() : !form.content.trim())}>Adicionar</Button></>}>
        <Tabs items={[{ key: 'url', label: 'Página (URL)' }, { key: 'text', label: 'Texto' }]} value={mode} onChange={setMode} ariaLabel="Tipo do documento" className="mb-3" />
        <FormStack>
          <Field label="Título" htmlFor="doc-title" hint={mode === 'url' ? 'Opcional: sem título, vale o da página.' : undefined}>
            <TextInput id="doc-title" value={form.title} maxLength={200} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          </Field>
          {mode === 'url' ? (
            <Field label="Endereço" htmlFor="doc-url" required hint="Só https e endereços públicos.">
              <TextInput id="doc-url" type="url" placeholder="https://ajuda.orvya.net/artigo" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} />
            </Field>
          ) : (
            <Field label="Conteúdo" htmlFor="doc-content" required>
              <Textarea id="doc-content" rows={10} value={form.content} onChange={(e) => setForm({ ...form, content: e.target.value })} />
            </Field>
          )}
        </FormStack>
      </Modal>
    </>
  );
}

/** FAQs do assistente (aprovados e pendentes, como no Chatwoot): os pendentes vêm das conversas encerradas. */
export function FaqsTab({ assistant }: { assistant: AssistantSummary }) {
  const { canWrite } = useSaPerms();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const [status, setStatus] = useState<'approved' | 'pending'>(assistant.pendingResponses > 0 ? 'pending' : 'approved');
  const [q, setQ] = useState('');
  const key = ['sa', 'captain', 'responses', assistant.id, status, q];
  const list = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api.get<{ responses: CaptainResponseRow[] }>(`/superadmin/captain/assistants/${assistant.id}/responses`, { status, q: q || undefined }, { signal }),
  });
  const [editing, setEditing] = useState<Partial<CaptainResponseRow> | null>(null);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['sa', 'captain', 'responses', assistant.id] });
    void qc.invalidateQueries({ queryKey: ['sa', 'captain', 'assistants'] });
  };
  const save = async () => {
    if (!editing) return;
    try {
      if (editing.id) await api.put(`/superadmin/captain/assistants/${assistant.id}/responses/${editing.id}`, { question: editing.question, answer: editing.answer });
      else await api.post(`/superadmin/captain/assistants/${assistant.id}/responses`, { question: editing.question, answer: editing.answer });
      setEditing(null);
      refresh();
      toast.success('FAQ salvo.');
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const approve = async (r: CaptainResponseRow) => {
    try {
      await api.put(`/superadmin/captain/assistants/${assistant.id}/responses/${r.id}`, { status: 'approved' });
      refresh();
      toast.success('FAQ aprovado.');
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const remove = async (r: CaptainResponseRow) => {
    if (!(await confirm({ title: 'Excluir o FAQ?', message: r.question, confirmLabel: 'Excluir', danger: true }))) return;
    try {
      await api.del(`/superadmin/captain/assistants/${assistant.id}/responses/${r.id}`);
      refresh();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const rows = list.data?.responses ?? [];
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <Tabs items={[{ key: 'approved', label: `Aprovados (${assistant.responses})` }, { key: 'pending', label: `Pendentes (${assistant.pendingResponses})` }]} value={status} onChange={setStatus} ariaLabel="Situação dos FAQs" />
        <div className="flex items-center gap-2">
          <SearchBox value={q} onChange={setQ} inputLabel="Buscar nos FAQs" placeholder="Buscar nos FAQs" />
          {canWrite && <Button className="captain-button" icon={<Icon name="plus" />} onClick={() => setEditing({ question: '', answer: '' })}>Novo FAQ</Button>}
        </div>
      </div>
      {list.isLoading && <Skeleton height={56} count={3} />}
      {list.isError && <ErrorCard title="Não foi possível carregar os FAQs." error={list.error} onRetry={() => void list.refetch()} />}
      {list.data && (rows.length ? (
        <ul className="divide-y rounded-lg border">
          {rows.map((r) => (
            <li key={r.id} className="flex items-start justify-between gap-4 p-3">
              <div className="min-w-0">
                <p className="font-medium">{r.question}</p>
                <p className="mt-0.5 whitespace-pre-wrap text-sm text-muted-foreground">{r.answer}</p>
                {r.conversationId && <p className="mt-1 text-xs text-muted-foreground">Gerado de uma conversa encerrada</p>}
              </div>
              {canWrite && (
                <div className="flex shrink-0 gap-1">
                  {r.status === 'pending' && <Button className="captain-button" size="sm" onClick={() => void approve(r)}>Aprovar</Button>}
                  <Button variant="ghost" size="sm" onClick={() => setEditing(r)}>Editar</Button>
                  <Button variant="ghost" size="sm" onClick={() => void remove(r)}>Excluir</Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : <EmptyState title={status === 'pending' ? 'Nenhum FAQ pendente' : 'Nenhum FAQ'} description={status === 'pending' ? 'Ligue “Aprender com as conversas” no assistente para o Captain sugerir FAQs.' : undefined} />)}
      <Modal open={!!editing} onClose={() => setEditing(null)} title={editing?.id ? 'Editar FAQ' : 'Novo FAQ'} footer={<><Button variant="cancel" onClick={() => setEditing(null)}>Cancelar</Button><Button className="captain-button" onClick={() => void save()} disabled={!editing?.question?.trim() || !editing?.answer?.trim()}>Salvar</Button></>}>
        <FormStack>
          <Field label="Pergunta" htmlFor="faq-q" required><TextInput id="faq-q" maxLength={500} value={editing?.question ?? ''} onChange={(e) => setEditing((s) => ({ ...s, question: e.target.value }))} /></Field>
          <Field label="Resposta" htmlFor="faq-a" required><Textarea id="faq-a" rows={6} maxLength={4000} value={editing?.answer ?? ''} onChange={(e) => setEditing((s) => ({ ...s, answer: e.target.value }))} /></Field>
        </FormStack>
      </Modal>
    </>
  );
}
