import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Badge,
  Button,
  COLUMN_WIDTH,
  EmptyState,
  Field,
  FormStack,
  Icon,
  IconButton,
  Modal,
  ModalActions,
  Segmented,
  Table,
  Textarea,
  TextInput,
  useConfirm,
  useToast,
} from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { api, ApiError, errorMessage } from '@/lib/api';
import {
  messageTemplatesKey,
  useMessageTemplates,
  type MessageTemplate,
  type MessageTemplateKind,
} from './api';

const KIND_LABEL: Record<MessageTemplateKind, string> = { TEMPLATE: 'Modelo', QUICK: 'Resposta rápida' };

/** Configurações › Modelos de mensagem: textos prontos para "Enviar mensagem" no contato e no processo. */
export default function MessageTemplatesTab() {
  const templates = useMessageTemplates();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const [modal, setModal] = useState<MessageTemplate | 'new' | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => api.del(`/message-templates/${id}`),
    onMutate: () => toast.loading('Excluindo modelo…'),
    onSuccess: (_r, _v, id) => {
      void qc.invalidateQueries({ queryKey: messageTemplatesKey });
      toast.success('Modelo excluído.', { id });
    },
    onError: (error, _v, id) => toast.error(errorMessage(error), { id }),
  });
  return (
    <>
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          Textos prontos para e-mail e WhatsApp, com variáveis como {'{{cliente.nome}}'}. Envio sempre
          individual.
        </p>
        <Button icon={<Icon name="plus" />} onClick={() => setModal('new')}>
          Novo modelo
        </Button>
      </div>
      {templates.isError ? (
        <ErrorCard error={templates.error} onRetry={() => templates.refetch()} />
      ) : (
        <Table<MessageTemplate>
          caption="Modelos de mensagem"
          rows={templates.data ?? []}
          loading={templates.isLoading}
          rowKey={(t) => t.id}
          onRowClick={setModal}
          columns={[
            {
              key: 'name',
              header: 'Nome',
              width: COLUMN_WIDTH.secondary,
              render: (t) => <span className="font-medium">{t.name}</span>,
            },
            {
              key: 'kind',
              header: 'Tipo',
              render: (t) => (
                <Badge tone={t.kind === 'QUICK' ? 'info' : 'neutral'}>{KIND_LABEL[t.kind]}</Badge>
              ),
            },
            {
              key: 'body',
              header: 'Texto',
              width: COLUMN_WIDTH.primary,
              render: (t) => (
                <span className="line-clamp-2 text-muted-foreground">{t.subject ?? t.body}</span>
              ),
            },
          ]}
          actions={(t) => (
            <>
              <IconButton
                label={`Editar ${t.name}`}
                variant="ghost"
                size="icon-sm"
                onClick={() => setModal(t)}
              >
                <Icon name="edit" />
              </IconButton>
              <IconButton
                label={`Excluir ${t.name}`}
                variant="ghost"
                size="icon-sm"
                disabled={remove.isPending}
                onClick={async () => {
                  if (
                    await confirm({
                      title: 'Excluir modelo',
                      message: `Excluir “${t.name}”? As mensagens já enviadas continuam no histórico.`,
                      confirmLabel: 'Excluir',
                      danger: true,
                    })
                  )
                    remove.mutate(t.id);
                }}
              >
                <Icon name="trash-alt" />
              </IconButton>
            </>
          )}
          empty={
            <EmptyState
              compact
              illustration="settings"
              title="Nenhum modelo cadastrado"
              description="Crie modelos como Boas-vindas ou Documentos pendentes."
            />
          }
        />
      )}
      {modal && (
        <MessageTemplateModal template={modal === 'new' ? undefined : modal} onClose={() => setModal(null)} />
      )}
    </>
  );
}

function MessageTemplateModal({ template, onClose }: { template?: MessageTemplate; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [kind, setKind] = useState<MessageTemplateKind>(template?.kind ?? 'TEMPLATE');
  const [name, setName] = useState(template?.name ?? '');
  const [subject, setSubject] = useState(template?.subject ?? '');
  const [body, setBody] = useState(template?.body ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: () => {
      const payload = { kind, name, subject: kind === 'QUICK' ? null : subject || null, body };
      return template
        ? api.put<MessageTemplate>(`/message-templates/${template.id}`, payload)
        : api.post<MessageTemplate>('/message-templates', payload);
    },
    onMutate: () => toast.loading('Salvando modelo…'),
    onSuccess: (_r, _v, id) => {
      void qc.invalidateQueries({ queryKey: messageTemplatesKey });
      toast.success('Modelo salvo.', { id });
      onClose();
    },
    onError: (e, _v, id) => {
      if (e instanceof ApiError) setErrors(e.fieldErrors);
      toast.error(errorMessage(e), { id });
    },
  });
  const submit = () => {
    if (save.isPending) return;
    const next: Record<string, string> = {};
    if (!name.trim()) next.name = 'Obrigatório';
    if (!body.trim()) next.body = 'Obrigatório';
    setErrors(next);
    if (Object.keys(next).length === 0) save.mutate();
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={template ? 'Editar modelo' : 'Novo modelo'}
      footer={
        <ModalActions
          onCancel={onClose}
          cancelDisabled={save.isPending}
          confirmLabel="Salvar"
          onConfirm={submit}
          loading={save.isPending}
        />
      }
    >
      <FormStack>
        <Segmented<MessageTemplateKind>
          ariaLabel="Tipo"
          value={kind}
          onChange={setKind}
          options={[
            { value: 'TEMPLATE', label: 'Modelo' },
            { value: 'QUICK', label: 'Resposta rápida' },
          ]}
        />
        <Field label="Nome" required htmlFor="mt-name" error={errors.name}>
          <TextInput
            id="mt-name"
            value={name}
            maxLength={80}
            invalid={!!errors.name}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        {kind === 'TEMPLATE' && (
          <Field label="Assunto" htmlFor="mt-subject" error={errors.subject} hint="Usado no e-mail.">
            <TextInput
              id="mt-subject"
              value={subject}
              maxLength={200}
              onChange={(e) => setSubject(e.target.value)}
            />
          </Field>
        )}
        <Field
          label="Texto"
          required
          htmlFor="mt-body"
          error={errors.body}
          counter={{ value: body.length, max: 5000 }}
          hint="Variáveis: {{cliente.nome}}, {{processo.titulo}}, {{processo.numero}}, {{escritorio.nome}}, {{data.hoje}}."
        >
          <Textarea
            id="mt-body"
            value={body}
            rows={8}
            maxLength={5000}
            invalid={!!errors.body}
            onChange={(e) => setBody(e.target.value)}
          />
        </Field>
      </FormStack>
    </Modal>
  );
}
