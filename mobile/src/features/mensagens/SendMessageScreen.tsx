import { useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { TextArea, TextField } from '@/components/Field';
import { FormScreen, useForm, type FormScrollRef } from '@/components/FormScreen';
import { SelectField } from '@/components/Select';
import { Banner, ErrorState } from '@/components/States';
import { Segmented } from '@/components/Tabs';
import { Text } from '@/components/Text';
import { useToast } from '@/components/Toast';
import { useRecordContext } from '@/features/comum/context';
import { ReadOnlyForm } from '@/features/contatos/ReadOnlyForm';
import { api } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { ApiError, isOffline } from '@/lib/errors';
import { dateTime } from '@/lib/format';
import { useRefreshAreas } from '@/lib/refresh';
import {
  addressFor,
  applyTemplate,
  channelFor,
  filledForAnother,
  untouched,
  type MessageDraft,
} from './draft';
import { useMatterRecipients, useMessageContext, useMessages, useMessageTemplates } from './queries';
import { MAX_BODY, MAX_SUBJECT, type ContactMessage, type MessageTemplate } from './types';
import { openConversation } from './whatsapp';

const LABELS: Record<string, string> = {
  contactId: 'Contato',
  to: 'Para',
  matterId: 'Processo',
  templateId: 'Modelo',
  subject: 'Assunto',
  body: 'Mensagem',
};

const BLOCKED = { OPT_OUT: 'descadastrado', SUPPRESSED: 'não recebe' } as const;

/** O pedido saiu e a resposta não chegou (internet, ou o servidor caiu no meio): a mensagem pode ter sido enviada. */
const lostAnswer = (error: unknown) => isOffline(error) || (error instanceof ApiError && error.status >= 500);

/**
 * "Enviar mensagem": e-mail, que sai pelo Orvya em nome do escritório, ou WhatsApp, que abre a conversa com o texto
 * pronto. Um contato por vez; tudo fica no histórico dele e do processo.
 */
export function SendMessageScreen() {
  const { readOnly } = usePerms();
  return readOnly ? <ReadOnlyForm title="Enviar mensagem" submitLabel="Enviar" /> : <MessageForm />;
}

function MessageForm() {
  const { contact, matter } = useRecordContext();
  // `canal` e `para` já vêm escolhidos quando a pessoa partiu de um atalho ou de um dos telefones da ficha.
  const { canal, para } = useLocalSearchParams<{ canal?: string; para?: string }>();
  const toast = useToast();
  const perms = usePerms();
  const refresh = useRefreshAreas();
  const form = useForm<MessageDraft>({
    channel: canal === 'whatsapp' ? 'WHATSAPP' : canal === 'email' ? 'EMAIL' : null,
    contactId: contact?.id ?? null,
    to: para ?? null,
    matterId: matter?.id ?? null,
    templateId: null,
    subject: '',
    body: '',
    filled: null,
  });
  const { values, set, errors } = form;

  // No processo, a pessoa escolhe entre as partes; a primeira já vem escolhida.
  const recipients = useMatterRecipients(contact ? undefined : matter?.id);
  const contactId = values.contactId ?? recipients.data?.[0]?.id ?? null;
  const context = useMessageContext(contactId, matter?.id);
  const templates = useMessageTemplates().data ?? [];
  const channel = values.channel ?? channelFor(context.data);
  const email = channel === 'EMAIL';
  const to = values.to ?? addressFor(channel, context.data);
  const matters = matter ? [] : (context.data?.matters ?? []);

  const [filling, setFilling] = useState(false);
  const [reactivating, setReactivating] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const scroll: FormScrollRef = useRef(null);

  /** Preenche o modelo com os dados do cliente e do processo. Até a resposta, os campos que ela usa ficam travados. */
  const fill = async (template: MessageTemplate, draft: MessageDraft) => {
    setFilling(true);
    try {
      const answer = await api.post<{ subject: string | null; body: string }>('/messages/render', {
        contactId,
        matterId: draft.matterId,
        subject: template.subject,
        body: template.body,
      });
      set(applyTemplate(draft, template, answer));
    } catch (error) {
      toast.error(error);
    } finally {
      setFilling(false);
    }
  };

  const chooseTemplate = (templateId: string | null) => {
    set({ templateId });
    const template = templates.find(({ id }) => id === templateId);
    if (template) void fill(template, { ...values, templateId });
  };

  const chooseMatter = (matterId: string | null) => {
    set({ matterId });
    const template = templates.find(({ id }) => id === values.templateId);
    if (template?.kind === 'TEMPLATE' && untouched(values)) void fill(template, { ...values, matterId });
  };

  /** O texto do modelo já veio com os dados do contato anterior: outro contato começa do zero. */
  const chooseContact = (next: string | null) =>
    set({ contactId: next, to: null, templateId: null, subject: '', body: '', filled: null });

  const reactivate = async () => {
    setReactivating(true);
    try {
      await api.post('/messages/opt-in', { contactId });
      await refresh('messages', 'contacts');
      toast.success('O cliente volta a receber e-mails do escritório.');
    } catch (error) {
      toast.error(error);
    } finally {
      setReactivating(false);
    }
  };

  const validate = () => {
    const found: Record<string, string> = {};
    if (!to) found.to = email ? 'Escolha o e-mail' : 'Escolha o telefone';
    if (email && !values.subject.trim()) found.subject = 'Obrigatório';
    if (!values.body.trim()) found.body = 'Obrigatório';
    else if (values.body.trim().length > MAX_BODY[channel])
      found.body = `Máximo de ${MAX_BODY[channel]} caracteres`;
    return found;
  };

  const send = async () => {
    const { matterId, templateId, subject, body } = values;
    const message = { contactId, matterId, templateId, to, body };
    const id = toast.loading(email ? 'Enviando e-mail…' : 'Abrindo o WhatsApp…');
    setUnconfirmed(false);
    try {
      // O histórico se atualiza por trás: esperar por ele deixaria "Enviando…" na tela com a mensagem já enviada.
      if (email) {
        await api.post<ContactMessage>('/messages/email', { ...message, subject });
        void refresh('messages');
        toast.success('E-mail enviado.', { id });
      } else {
        const { url } = await api.post<{ message: ContactMessage; url: string }>(
          '/messages/whatsapp',
          message,
        );
        void refresh('messages');
        toast.success('Mensagem registrada no histórico.', { id });
        await openConversation(url);
      }
    } catch (error) {
      // O histórico e os bloqueios podem ter mudado: é neles que a pessoa confere o que houve.
      void refresh('messages');
      toast.dismiss(id);
      if (!lostAnswer(error)) throw error;
      setUnconfirmed(true);
      scroll.current?.scrollTo({ y: 0, animated: true });
      throw new ApiError(0, 'UNCONFIRMED', 'Não recebemos a confirmação do envio. Confira antes de repetir.');
    }
  };

  const noAddress = context.data && !(email ? context.data.emails : context.data.phones).length;
  const allBlocked =
    email && !!context.data?.emails.length && context.data.emails.every((item) => item.blocked);
  const failed = [recipients, context].find((query) => query.error && !query.data);
  const left = MAX_BODY[channel] - values.body.length;

  return (
    <FormScreen
      title="Enviar mensagem"
      submitLabel={email ? 'Enviar e-mail' : 'Abrir no WhatsApp'}
      onSubmit={() => form.submit(validate, send)}
      submitting={form.submitting}
      dirty={!!(values.subject.trim() || values.body.trim())}
      disabled={!context.data || noAddress || allBlocked || filling}
      invalid={Object.keys(errors).map((field) => LABELS[field] ?? field)}
      scrollRef={scroll}
    >
      {failed ? (
        <ErrorState error={failed.error} onRetry={() => void failed.refetch()} />
      ) : (
        <>
          {unconfirmed && contactId && <Unconfirmed contactId={contactId} />}
          <Segmented
            accessibilityLabel="Canal"
            items={[
              { value: 'EMAIL', label: 'E-mail' },
              { value: 'WHATSAPP', label: 'WhatsApp' },
            ]}
            value={channel}
            onChange={(next) => {
              set({ channel: next, to: null });
              form.setErrors({});
            }}
          />
          {!contact && (
            <SelectField
              label="Contato"
              required
              error={errors.contactId}
              value={contactId}
              onChange={chooseContact}
              options={(recipients.data ?? []).map((item) => ({ value: item.id, label: item.label }))}
              placeholder={recipients.isLoading ? 'Carregando…' : 'Escolha'}
              disabled={!recipients.data || filling}
            />
          )}
          {email && !!context.data?.optOutAt && (
            <Banner
              tone="warning"
              title="O cliente pediu para não receber e-mails do escritório."
              action={
                perms.can('admin.access')
                  ? { label: 'Reativar', loading: reactivating, onPress: () => void reactivate() }
                  : undefined
              }
            >
              Reative só a pedido dele. Use o WhatsApp ou o telefone.
            </Banner>
          )}
          {noAddress && (
            <Banner>
              {email
                ? 'O contato não tem e-mail no cadastro.'
                : 'O contato não tem celular com DDD no cadastro.'}
            </Banner>
          )}
          <SelectField
            label="Para"
            required
            error={errors.to}
            value={to}
            onChange={(next) => set({ to: next })}
            options={
              email
                ? (context.data?.emails ?? []).map(({ address, blocked }) => ({
                    value: address,
                    label: blocked ? `${address} (${BLOCKED[blocked]})` : address,
                    disabled: !!blocked,
                  }))
                : (context.data?.phones ?? []).map(({ number }) => ({ value: number, label: number }))
            }
            placeholder={context.isLoading ? 'Carregando…' : 'Escolha'}
            disabled={!context.data || noAddress}
          />
          {matters.length > 0 && (
            <SelectField
              label="Processo"
              error={errors.matterId}
              hint="A mensagem fica também no histórico do processo."
              value={values.matterId}
              onChange={chooseMatter}
              disabled={filling}
              clearLabel="Nenhum"
              options={matters.map(({ id, title, cnjNumber }) => ({
                value: id,
                label: title,
                description: cnjNumber ?? undefined,
              }))}
            />
          )}
          {templates.length > 0 && (
            <SelectField
              label="Modelo"
              error={errors.templateId}
              hint="Os dados do cliente e do processo entram no texto ao escolher um modelo."
              value={values.templateId}
              onChange={chooseTemplate}
              clearLabel="Nenhum"
              disabled={filling || !contactId}
              options={templates.map(({ id, kind, name }) => ({
                value: id,
                label: kind === 'QUICK' ? `Resposta rápida: ${name}` : name,
              }))}
            />
          )}
          {filledForAnother(values) && (
            <Banner tone="warning">
              O texto foi personalizado com outro processo. Confira os dados antes de enviar.
            </Banner>
          )}
          {email && (
            <TextField
              label="Assunto"
              required
              error={errors.subject}
              value={values.subject}
              onChangeText={(subject) => set({ subject })}
              maxLength={MAX_SUBJECT}
              disabled={filling}
            />
          )}
          <TextArea
            label="Mensagem"
            required
            error={errors.body}
            hint={
              left < 0
                ? `Passou ${-left} do máximo de ${MAX_BODY[channel]} caracteres`
                : `${left} ${left === 1 ? 'caractere restante' : 'caracteres restantes'}`
            }
            value={values.body}
            onChangeText={(body) => set({ body })}
            // Um texto escrito para o e-mail pode passar do limite do WhatsApp: ainda dá para apagar, mas não para somar.
            maxLength={Math.max(MAX_BODY[channel], values.body.length)}
            disabled={filling}
          />
          <Text variant="small" tone="muted">
            {`Mensagem individual, só para este contato. Fica no histórico do contato${values.matterId ? ' e do processo' : ''}.`}
          </Text>
        </>
      )}
    </FormScreen>
  );
}

/** O histórico diz se a mensagem saiu, sem a pessoa fechar a folha e perder o que escreveu. */
function Unconfirmed({ contactId }: { contactId: string }) {
  const {
    items: [last],
    query,
  } = useMessages({ contactId });
  const known = query.isSuccess && !query.isFetching;
  return (
    <Banner
      tone="warning"
      title="Não recebemos a confirmação do envio"
      action={{ label: 'Conferir de novo', loading: query.isFetching, onPress: () => void query.refetch() }}
    >
      {!known
        ? 'Antes de enviar de novo, confira nas mensagens do contato se esta já aparece.'
        : last
          ? `A última mensagem registrada para este contato é “${last.subject ?? last.body.trim().slice(0, 80)}”, de ${dateTime(last.createdAt)}. Se for esta, não envie de novo.`
          : 'Até agora, nenhuma mensagem foi registrada para este contato.'}
    </Banner>
  );
}
