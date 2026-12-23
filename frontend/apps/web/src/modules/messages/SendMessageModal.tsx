import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Banner,
  Button,
  Field,
  FormStack,
  Modal,
  ModalActions,
  Segmented,
  Select,
  Textarea,
  TextInput,
  useToast,
} from '@orvya/ui';
import { api, ApiError, errorMessage } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { useMessageContext, useMessageTemplates, type ContactMessage, type MessageChannel } from './api';

const MAX_BODY: Record<MessageChannel, number> = { EMAIL: 5000, WHATSAPP: 2000 };
const BLOCKED_LABEL = { OPT_OUT: 'descadastrado', SUPPRESSED: 'não recebe' } as const;

/**
 * "Enviar mensagem": e-mail (pelo Orvya, em nome do escritório) ou WhatsApp (abre a conversa com o texto pronto) para um
 * contato por vez, com os modelos e as respostas rápidas do escritório. Tudo fica no histórico do contato e do processo.
 */
export function SendMessageModal({
  contactId: fixedContact,
  contacts,
  matterId: fixedMatter,
  onClose,
}: {
  /** Contato da ficha; no processo, a pessoa escolhe entre as partes (`contacts`). */
  contactId?: string;
  contacts?: { id: string; name: string }[];
  matterId?: string;
  onClose: () => void;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const perms = usePerms();
  const [contactId, setContactId] = useState(fixedContact ?? contacts?.[0]?.id ?? '');
  const ctx = useMessageContext(contactId || null, fixedMatter);
  const currentContact = useRef(contactId);
  currentContact.current = contactId;
  const templates = useMessageTemplates();
  const [channel, setChannel] = useState<MessageChannel>('EMAIL');
  const [to, setTo] = useState('');
  const [matterId, setMatterId] = useState(fixedMatter ?? '');
  const currentMatter = useRef(matterId);
  currentMatter.current = matterId;
  /** Texto que o último modelo inteiro gerou (sem edição depois) e o processo com que o texto foi personalizado. */
  const lastRender = useRef<string | null>(null);
  const lastSubject = useRef<string | null>(null);
  const [personalizedFor, setPersonalizedFor] = useState<string | null>(null);
  const [templateId, setTemplateId] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [waLink, setWaLink] = useState<string | null>(null);

  const data = ctx.data;
  const emails = data?.emails ?? [];
  const phones = data?.phones ?? [];
  // Primeiro endereço que recebe; muda junto com o contato e o canal.
  useEffect(() => {
    if (!data) return;
    setTo(
      channel === 'EMAIL'
        ? (emails.find((e) => !e.blocked)?.address ?? '')
        : (phones.find((p) => p.type === 'WHATSAPP')?.number ?? phones[0]?.number ?? ''),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, channel]);

  const applyTemplate = useMutation({
    mutationFn: async ({ id, matter }: { id: string; matter: string; replace?: boolean }) => {
      const t = templates.data?.find((x) => x.id === id);
      if (!t) return null;
      const forContact = contactId;
      const r = await api.post<{ subject: string | null; body: string }>('/messages/render', {
        contactId: forContact,
        matterId: matter || null,
        subject: t.subject,
        body: t.body,
      });
      return { ...r, forContact };
    },
    onSuccess: (r, { id, matter, replace }) => {
      // Resposta de um contato ou processo que já foi trocado: descarta.
      if (!r || r.forContact !== currentContact.current || matter !== currentMatter.current) return;
      if (r.subject) setSubject(r.subject);
      lastSubject.current = r.subject || null;
      // Resposta rápida entra no fim do texto; o modelo (ou o mesmo modelo para outro processo) troca o texto todo.
      const t = templates.data?.find((x) => x.id === id);
      setBody((current) => {
        const quick = !replace && t?.kind === 'QUICK' && current.trim();
        const next = quick ? `${current.trimEnd()}\n\n${r.body}` : r.body;
        lastRender.current = quick ? null : next;
        return next;
      });
      setPersonalizedFor(matter);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const send = useMutation({
    mutationFn: async () => {
      const base = { contactId, matterId: matterId || null, templateId: templateId || null, to, body };
      if (channel === 'EMAIL') {
        await api.post<ContactMessage>('/messages/email', { ...base, subject });
        return null;
      }
      // A janela abre no clique (o navegador bloqueia a que abre depois da resposta) e recebe o endereço em seguida.
      const win = window.open('', '_blank');
      try {
        const r = await api.post<{ message: ContactMessage; url: string }>('/messages/whatsapp', base);
        if (win) {
          win.opener = null;
          win.location.href = r.url;
        }
        return win ? null : r.url;
      } catch (e) {
        win?.close();
        throw e;
      }
    },
    onMutate: () => toast.loading(channel === 'EMAIL' ? 'Enviando e-mail…' : 'Abrindo o WhatsApp…'),
    onSuccess: (link, _v, id) => {
      void qc.invalidateQueries({ queryKey: ['messages', 'list'] });
      toast.success(channel === 'EMAIL' ? 'E-mail enviado.' : 'Mensagem registrada no histórico.', { id });
      if (link) setWaLink(link);
      else onClose();
    },
    onError: (e, _v, id) => {
      if (e instanceof ApiError) setErrors(e.fieldErrors);
      toast.error(errorMessage(e), { id });
    },
  });

  const optIn = useMutation({
    mutationFn: () => api.post('/messages/opt-in', { contactId }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['messages', 'context'] });
      toast.success('O cliente volta a receber e-mails do escritório.');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const submit = () => {
    if (send.isPending) return;
    const next: Record<string, string> = {};
    if (!to) next.to = channel === 'EMAIL' ? 'Escolha o e-mail' : 'Escolha o telefone';
    if (channel === 'EMAIL' && !subject.trim()) next.subject = 'Obrigatório';
    if (!body.trim()) next.body = 'Obrigatório';
    setErrors(next);
    if (Object.keys(next).length === 0) send.mutate();
  };

  const max = MAX_BODY[channel];
  const blockedAll = channel === 'EMAIL' && data && emails.length > 0 && emails.every((e) => e.blocked);
  const noAddress = data && (channel === 'EMAIL' ? emails.length === 0 : phones.length === 0);

  if (waLink)
    return (
      <Modal open size="narrow" onClose={onClose} title="Abrir o WhatsApp">
        <p className="text-sm">A mensagem foi registrada. Abra a conversa para enviar.</p>
        <div className="mt-4">
          <Button onClick={() => window.open(waLink, '_blank', 'noopener')}>Abrir conversa</Button>
        </div>
      </Modal>
    );

  return (
    <Modal
      open
      onClose={onClose}
      title="Enviar mensagem"
      footer={
        <ModalActions
          onCancel={onClose}
          cancelDisabled={send.isPending}
          confirmLabel={channel === 'EMAIL' ? 'Enviar e-mail' : 'Abrir no WhatsApp'}
          onConfirm={submit}
          loading={send.isPending}
          disabled={!!noAddress || !!blockedAll || applyTemplate.isPending}
        />
      }
    >
      <FormStack>
        <Segmented<MessageChannel>
          ariaLabel="Canal"
          value={channel}
          onChange={(v) => {
            setChannel(v);
            setErrors({});
          }}
          options={[
            { value: 'EMAIL', label: 'E-mail' },
            { value: 'WHATSAPP', label: 'WhatsApp' },
          ]}
        />
        {contacts && !fixedContact && (
          <Field label="Contato" required htmlFor="msg-contact">
            <Select
              id="msg-contact"
              value={contactId}
              onChange={(e) => {
                // O texto do modelo já veio com os dados do contato anterior: outro contato começa do zero.
                setContactId(e.target.value);
                setTemplateId('');
                setSubject('');
                setBody('');
                setPersonalizedFor(null);
                lastRender.current = null;
                lastSubject.current = null;
                if (!fixedMatter) setMatterId('');
              }}
              options={contacts.map((c) => ({ value: c.id, label: c.name }))}
            />
          </Field>
        )}
        {channel === 'EMAIL' && data?.optOutAt && (
          <Banner
            tone="warning"
            title="O cliente pediu para não receber e-mails do escritório."
            action={
              perms.can('admin.access') ? (
                <Button size="sm" variant="outline" loading={optIn.isPending} onClick={() => optIn.mutate()}>
                  Reativar
                </Button>
              ) : undefined
            }
          >
            Reative só a pedido dele. Use o WhatsApp ou o telefone.
          </Banner>
        )}
        {noAddress && (
          <Banner tone="info">
            {channel === 'EMAIL'
              ? 'O contato não tem e-mail no cadastro.'
              : 'O contato não tem celular com DDD no cadastro.'}
          </Banner>
        )}
        <Field label="Para" required htmlFor="msg-to" error={errors.to}>
          <Select
            id="msg-to"
            value={to}
            invalid={!!errors.to}
            disabled={!data || !!noAddress}
            onChange={(e) => setTo(e.target.value)}
            placeholder={ctx.isLoading ? 'Carregando…' : 'Escolha'}
            options={
              channel === 'EMAIL'
                ? emails.map((e) => ({
                    value: e.address,
                    label: e.blocked ? `${e.address} (${BLOCKED_LABEL[e.blocked]})` : e.address,
                    disabled: !!e.blocked,
                  }))
                : phones.map((p) => ({ value: p.number, label: p.number }))
            }
          />
        </Field>
        {!fixedMatter && (data?.matters.length ?? 0) > 0 && (
          <Field
            label="Processo"
            htmlFor="msg-matter"
            hint={`A mensagem fica também no histórico do processo.${
              (data?.mattersTotal ?? 0) > (data?.matters.length ?? 0)
                ? ` A lista traz os ${data?.matters.length} processos atualizados por último, de ${data?.mattersTotal}; para outro, envie pela ficha do processo.`
                : ''
            }`}
          >
            <Select
              id="msg-matter"
              value={matterId}
              onChange={(e) => {
                setMatterId(e.target.value);
                // Texto e assunto só do modelo, sem edição: refaz com o processo escolhido. Texto ou assunto escrito, ou
                // com resposta rápida, fica como está, com o aviso para conferir.
                const t = templates.data?.find((x) => x.id === templateId);
                const untouched =
                  lastRender.current !== null &&
                  lastRender.current === body &&
                  (lastSubject.current === null || lastSubject.current === subject);
                if (t?.kind === 'TEMPLATE' && untouched)
                  applyTemplate.mutate({ id: templateId, matter: e.target.value, replace: true });
              }}
              placeholder="Nenhum"
              options={(data?.matters ?? []).map((m) => ({
                value: m.id,
                label: m.cnjNumber ? `${m.title} · ${m.cnjNumber}` : m.title,
              }))}
            />
          </Field>
        )}
        {(templates.data?.length ?? 0) > 0 && (
          <Field label="Modelo" htmlFor="msg-template">
            <Select
              id="msg-template"
              value={templateId}
              disabled={applyTemplate.isPending || !contactId}
              onChange={(e) => {
                setTemplateId(e.target.value);
                if (e.target.value) applyTemplate.mutate({ id: e.target.value, matter: matterId });
              }}
              placeholder="Nenhum"
              options={(templates.data ?? []).map((t) => ({
                value: t.id,
                label: t.kind === 'QUICK' ? `Resposta rápida: ${t.name}` : t.name,
              }))}
            />
          </Field>
        )}
        {personalizedFor !== null && personalizedFor !== matterId && body.trim() && (
          <Banner tone="warning">
            O texto foi personalizado com outro processo. Confira os dados antes de enviar.
          </Banner>
        )}
        {channel === 'EMAIL' && (
          <Field label="Assunto" required htmlFor="msg-subject" error={errors.subject}>
            <TextInput
              id="msg-subject"
              value={subject}
              maxLength={200}
              invalid={!!errors.subject}
              onChange={(e) => setSubject(e.target.value)}
            />
          </Field>
        )}
        <Field
          label="Mensagem"
          required
          htmlFor="msg-body"
          error={errors.body}
          counter={{ value: body.length, max }}
          hint="Variáveis como {{cliente.nome}} são trocadas no envio."
        >
          <Textarea
            id="msg-body"
            value={body}
            rows={8}
            maxLength={max}
            invalid={!!errors.body}
            onChange={(e) => setBody(e.target.value)}
          />
        </Field>
        <p className="text-xs text-muted-foreground">
          Mensagem individual, só para este contato. Fica no histórico do contato
          {matterId ? ' e do processo' : ''}.
        </p>
      </FormStack>
    </Modal>
  );
}
