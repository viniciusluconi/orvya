import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, EmptyState, Field, Icon, Modal, RichTextEditor, Skeleton, Switch, TabPanel, Tabs, TextInput, useToast } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { api, errorMessage } from '@/lib/api';
import { LIBRARY_KEY, useLibrary, type Library, type Signature, type Template } from './mailShared';

type Tab = 'signatures' | 'templates';
const newId = (p: string) => `${p}-${Math.random().toString(36).slice(2, 10)}`;

/** Assinaturas e modelos de e-mail da equipe: lista à esquerda e edição à direita, salvos juntos. */
export function LibraryManager({ onClose, initialTab = 'signatures' }: { onClose: () => void; initialTab?: Tab }) {
  const toast = useToast();
  const qc = useQueryClient();
  const q = useLibrary();
  const [tab, setTab] = useState<Tab>(initialTab);
  const [draft, setDraft] = useState<Library | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  useEffect(() => { if (q.data && !draft) setDraft(structuredClone(q.data)); }, [q.data]);
  const save = useMutation({
    mutationFn: (lib: Library) => api.put<Library>('/superadmin/email/library', lib),
    onMutate: () => toast.loading('Salvando…'),
    onSuccess: (lib, _v, id) => { qc.setQueryData(LIBRARY_KEY, lib); toast.success('Assinaturas e modelos salvos.', { id }); onClose(); },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const items: (Signature | Template)[] = draft ? (tab === 'signatures' ? draft.signatures : draft.templates) : [];
  const current = items.find((i) => i.id === selected) ?? items[0] ?? null;
  const patch = (changes: Partial<Signature & Template>) => {
    if (!draft || !current) return;
    if (tab === 'signatures') {
      setDraft({ ...draft, signatures: draft.signatures.map((s) => (s.id === current.id ? { ...s, ...changes } : changes.default ? { ...s, default: false } : s)) });
    } else {
      setDraft({ ...draft, templates: draft.templates.map((t) => (t.id === current.id ? { ...t, ...changes } : t)) });
    }
  };
  const add = () => {
    if (!draft) return;
    if (tab === 'signatures') {
      const s: Signature = { id: newId('sig'), name: 'Nova assinatura', html: '<p>Atenciosamente,</p><p><strong>Seu nome</strong><br>Orvya</p>', default: draft.signatures.length === 0 };
      setDraft({ ...draft, signatures: [...draft.signatures, s] });
      setSelected(s.id);
    } else {
      const t: Template = { id: newId('tpl'), name: 'Novo modelo', subject: '', html: '<p>Olá, {{nome}}.</p><p></p>' };
      setDraft({ ...draft, templates: [...draft.templates, t] });
      setSelected(t.id);
    }
  };
  const remove = () => {
    if (!draft || !current) return;
    setDraft(tab === 'signatures' ? { ...draft, signatures: draft.signatures.filter((s) => s.id !== current.id) } : { ...draft, templates: draft.templates.filter((t) => t.id !== current.id) });
    setSelected(null);
  };

  return (
    <Modal
      open
      size="wide"
      onClose={onClose}
      title="Assinaturas e modelos"
      description="Compartilhados por toda a equipe que usa a caixa de e-mail."
      footer={<>
        <Button variant="cancel" onClick={onClose}>Cancelar</Button>
        <Button loading={save.isPending} disabled={!draft} onClick={() => draft && save.mutate(draft)}>Salvar</Button>
      </>}
    >
      {!draft ? <Skeleton count={6} height={24} /> : (
        <div className="flex flex-col gap-4">
          <Tabs<Tab> idPrefix="mail-library" ariaLabel="Assinaturas e modelos" value={tab} onChange={(t) => { setTab(t); setSelected(null); }}
            items={[{ key: 'signatures', label: `Assinaturas (${draft.signatures.length})` }, { key: 'templates', label: `Modelos (${draft.templates.length})` }]} />
          <TabPanel idPrefix="mail-library" value={tab}>
            <div className="grid gap-4 md:grid-cols-[220px_minmax(0,1fr)]">
              <div className="flex flex-col gap-2">
                <ul className="m-0 flex list-none flex-col gap-1 p-0">
                  {items.map((i) => (
                    <li key={i.id}>
                      <button type="button" onClick={() => setSelected(i.id)} className={cn('flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm hover:bg-action-hover', current?.id === i.id ? 'bg-muted font-medium' : 'text-muted-foreground')}>
                        <Icon name={tab === 'signatures' ? 'signature' : 'file-alt'} size="xs" aria-hidden />
                        <span className="min-w-0 flex-1 truncate">{i.name || 'Sem nome'}</span>
                        {'default' in i && i.default && <Badge tone="info">Padrão</Badge>}
                      </button>
                    </li>
                  ))}
                </ul>
                <Button size="sm" variant="outline" onClick={add}>{tab === 'signatures' ? 'Nova assinatura' : 'Novo modelo'}</Button>
              </div>
              {!current ? <EmptyState compact title={tab === 'signatures' ? 'Nenhuma assinatura' : 'Nenhum modelo'} description="Crie a primeira pelo botão ao lado." /> : (
                <div key={current.id} className="flex min-w-0 flex-col gap-4">
                  <Field label="Nome" htmlFor="lib-name"><TextInput id="lib-name" value={current.name} maxLength={80} onChange={(e) => patch({ name: e.target.value })} /></Field>
                  {tab === 'templates' && <Field label="Assunto" htmlFor="lib-subject" hint="Use {{nome}} para o primeiro nome de quem recebe."><TextInput id="lib-subject" value={(current as Template).subject} maxLength={250} onChange={(e) => patch({ subject: e.target.value })} /></Field>}
                  <Field label={tab === 'signatures' ? 'Assinatura' : 'Texto'}><RichTextEditor value={current.html} onChange={(html) => patch({ html })} ariaLabel={tab === 'signatures' ? 'Assinatura' : 'Texto do modelo'} /></Field>
                  <div className="flex flex-wrap items-center gap-3">
                    {tab === 'signatures' && <Switch checked={(current as Signature).default} onChange={(on) => patch({ default: on })} label="Usar por padrão nos e-mails novos" />}
                    <Button size="sm" variant="ghost" className="ml-auto text-destructive" onClick={remove}>Excluir</Button>
                  </div>
                </div>
              )}
            </div>
          </TabPanel>
        </div>
      )}
    </Modal>
  );
}
