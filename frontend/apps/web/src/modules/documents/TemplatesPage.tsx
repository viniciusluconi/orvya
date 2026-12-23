import { BulkTable as Table } from '@/components/BulkTable';
import { useEditorGuard } from '@/lib/useEditorGuard';
import DocxTemplateEditor from './DocxTemplateEditor';
import { Card, FormRow, FormStack, Section, COLUMN_WIDTH, ModalActions } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Icon,
  Button,
  copyText,
  EmptyState,
  Field,
  Modal,
  PageHeader,
  RichTextEditor,
  Spinner,
  TextInput,
  useConfirm,
  useToast,
  RowMenu,
} from '@orvya/ui';
import { documentTemplateSchema } from '@orvya/shared';
import { api, errorMessage } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { date } from '@/lib/format';
import { useFormErrors } from '@/lib/forms';
import type { DocumentTemplate, TemplateVariableGroup } from './types';
import { AdminTabs } from '@/modules/admin/AdminTabs';

import { AddButton } from '@/components/AddButton';
/** Insere `{{variavel}}` na posição do cursor do editor (ou copia para a área de transferência). */
async function insertVariable(key: string, toast: ReturnType<typeof useToast>) {
  const text = `{{${key}}}`;
  const active = document.activeElement as HTMLElement | null;
  if (active?.isContentEditable && document.execCommand('insertText', false, text)) return;
  await copyText(text, toast, `Variável ${text} copiada. Cole no texto do modelo.`);
}

function TemplateEditor({ template, onClose }: { template: DocumentTemplate | null; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [title, setTitle] = useState(template?.title ?? '');
  const [html, setHtml] = useState(template?.contentHtml ?? '');
  const { errors, validate, apiError, clear } = useFormErrors();
  const vars = useQuery({
    queryKey: ['documents', 'template-variables'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<TemplateVariableGroup[]>('/document-templates/variables', undefined, { signal }),
    staleTime: Infinity,
  });
  // O "processando" só abre depois da validação local.
  const toastId = useId();
  const save = useMutation({
    mutationFn: async () => {
      const body = validate(documentTemplateSchema, { title, contentHtml: html });
      if (!body) return null;
      toast.loading('Salvando modelo…', { id: toastId });
      await (template
        ? api.put(`/document-templates/${template.id}`, body)
        : api.post('/document-templates', body));
      return true;
    },
    onSuccess: (r) => {
      if (!r) return;
      toast.success(template ? 'O modelo foi alterado.' : 'O modelo foi adicionado.', { id: toastId });
      qc.invalidateQueries({ queryKey: ['documents', 'templates'] });
      editor.commit();
      onClose();
    },
    onError: (e) => apiError(e, toastId),
  });
  const editor = useEditorGuard({ title, html }, save.isPending);
  const requestClose = () => editor.close(onClose);
  return (
    <Modal
      open
      onClose={requestClose}
      title={template ? 'Editar modelo de documento' : 'Adicionar modelo de documento'}
      size="full"
      footer={
        <ModalActions
          onCancel={requestClose}
          confirmLabel="Salvar"
          onConfirm={() => save.mutate()}
          loading={save.isPending}
        />
      }
    >
      <FormRow
        style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(0, 1fr) 260px',
          gap: 'var(--space-6)',
          alignItems: 'start',
        }}
      >
        <FormStack>
          <Field label="Título" required error={errors.title} htmlFor="tpl-title">
            <TextInput
              id="tpl-title"
              value={title}
              onChange={(e) => (clear('title'), setTitle(e.target.value))}
              placeholder="Ex.: Procuração PF"
              invalid={!!errors.title}
            />
          </Field>
          <Field label="Conteúdo" required error={errors.contentHtml}>
            <RichTextEditor
              value={html}
              onChange={(v) => (clear('contentHtml'), setHtml(v))}
              invalid={!!errors.contentHtml}
              ariaLabel="Conteúdo do modelo"
              placeholder="Escreva o modelo e insira as variáveis ao lado"
            />
          </Field>
        </FormStack>
        <aside aria-label="Variáveis">
          <Card title="Variáveis" icon={<Icon name="brackets-curly" />} compact className="overflow-y-auto">
            <p className="muted">Clique numa variável para inseri-la no ponto do cursor.</p>
            {vars.isLoading && <Spinner />}
            {(vars.data ?? []).map((g) => (
              <Section key={g.group} title={g.group}>
                {g.items.map((v) => (
                  <Button
                    key={v.key}
                    variant="link"
                    size="sm"
                    block
                    className="h-auto min-h-8 justify-start py-1 text-left whitespace-normal"
                    title={`{{${v.key}}}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => insertVariable(v.key, toast)}
                  >
                    {v.label}
                  </Button>
                ))}
              </Section>
            ))}
          </Card>
        </aside>
      </FormRow>
    </Modal>
  );
}

/** Modelos de documento (Admin › Modelos de documento): TÍTULO | AUTOR | DATA | ⋮. */
export default function TemplatesPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const perms = usePerms();
  const isAdmin = perms.can('admin.access');
  const [editing, setEditing] = useState<DocumentTemplate | null | undefined>(undefined);
  const list = useQuery({
    queryKey: ['documents', 'templates'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<DocumentTemplate[]>('/document-templates', undefined, { signal }),
  });
  const duplicate = useMutation({
    mutationFn: (id: string) => api.post(`/document-templates/${id}/duplicate`),
    onMutate: () => toast.loading('Duplicando modelo…'),
    onSuccess: (_r, _v, id) => {
      qc.invalidateQueries({ queryKey: ['documents', 'templates'] });
      toast.success('Modelo duplicado.', { id });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const move = async (id: string, direction: number) => {
    const ids = (list.data ?? []).map((t) => t.id);
    const index = ids.indexOf(id);
    const next = index + direction;
    if (next < 0 || next >= ids.length) return;
    [ids[index], ids[next]] = [ids[next], ids[index]];
    try {
      await api.post('/document-templates/order', { ids });
      qc.invalidateQueries({ queryKey: ['documents', 'templates'] });
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const remove = useMutation({
    mutationFn: (id: string) => api.del(`/document-templates/${id}`),
    onMutate: () => toast.loading('Excluindo modelo…'),
    onSuccess: (_r, _v, id) => {
      toast.success('O modelo foi excluído.', { id });
      qc.invalidateQueries({ queryKey: ['documents', 'templates'] });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  return (
    <>
      <AdminTabs active="templates" />
      {/* Nas abas de Configurações (administradores), a aba já nomeia a página: só o botão, à direita, como em Equipe.
          Quem chega por Documentos, sem as abas, vê o título. */}
      {isAdmin ? (
        <div className="mb-4 flex justify-end">
          <AddButton label="Adicionar modelo" onClick={() => setEditing(null)} />
        </div>
      ) : (
        <PageHeader title="Modelos de documento" />
      )}
      <Table
        onBulkComplete={() => qc.invalidateQueries({ queryKey: ['documents', 'templates'] })}
        bulkActions={
          isAdmin
            ? [
                {
                  label: 'Baixar modelos',
                  one: 'Baixar modelo',
                  run: (row) => api.download(`/document-templates/${row.id}/download`),
                },
                {
                  label: 'Duplicar modelos',
                  one: 'Duplicar modelo',
                  run: (row) => api.post(`/document-templates/${row.id}/duplicate`),
                },
                {
                  label: 'Excluir modelos',
                  one: 'Excluir modelo',
                  danger: true,
                  confirmation: 'Documentos já gerados não serão afetados.',
                  run: (row) => api.del(`/document-templates/${row.id}`),
                },
              ]
            : []
        }
        caption="Modelos de documento"
        rowKey={(t) => t.id}
        rows={list.data ?? []}
        loading={list.isLoading || list.isPlaceholderData}
        error={list.isError ? <ErrorCard error={list.error} onRetry={() => list.refetch()} /> : undefined}
        onRowClick={isAdmin ? (t) => setEditing(t) : undefined}
        columns={[
          { key: 'title', header: 'Título', render: (t) => <span className="font-medium">{t.title}</span> },
          { key: 'author', header: 'Autor', width: COLUMN_WIDTH.person, render: (t) => t.authorName ?? '—' },
          { key: 'date', header: 'Data', width: COLUMN_WIDTH.date, render: (t) => date(t.updatedAt) },
        ]}
        actions={
          isAdmin
            ? (t) => (
                <RowMenu
                  label="Mais ações"
                  items={[
                    { label: 'Editar', onClick: () => setEditing(t) },
                    {
                      label: 'Baixar modelo',
                      onClick: () =>
                        void toast
                          .promise(api.download(`/document-templates/${t.id}/download`), {
                            loading: 'Baixando modelo…',
                            success: 'Modelo baixado.',
                          })
                          .catch(() => undefined),
                    },
                    { label: 'Duplicar', onClick: () => duplicate.mutate(t.id) },
                    { label: 'Mover para cima', onClick: () => move(t.id, -1) },
                    { label: 'Mover para baixo', onClick: () => move(t.id, 1) },
                    {
                      label: 'Excluir',
                      danger: true,
                      onClick: async () =>
                        (await confirm({
                          title: `Excluir o modelo "${t.title}"?`,
                          message: 'Documentos já gerados não serão afetados.',
                          danger: true,
                          confirmLabel: 'Excluir',
                        })) && remove.mutate(t.id),
                    },
                  ]}
                />
              )
            : undefined
        }
        empty={
          <EmptyState
            compact
            illustration="documents"
            title="Nenhum modelo cadastrado"
            description="Crie modelos com variáveis para gerar documentos."
          />
        }
      />
      {editing !== undefined &&
        (editing && !editing.storageKey ? (
          <TemplateEditor template={editing} onClose={() => setEditing(undefined)} />
        ) : (
          <DocxTemplateEditor template={editing} onClose={() => setEditing(undefined)} />
        ))}
    </>
  );
}
