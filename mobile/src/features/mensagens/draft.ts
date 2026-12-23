import type { MessageChannel, MessageContext, MessageTemplate } from './types';

/** Último modelo posto no texto, para saber se ele ainda pode ser refeito quando o processo muda. */
interface Filled {
  /** Processo com que os dados foram preenchidos. */
  matterId: string | null;
  /** O que o modelo gerou; `null` no texto quando ele entrou depois de algo já escrito. */
  subject: string | null;
  body: string | null;
}

export interface MessageDraft {
  /** `null` até a pessoa escolher: vale o canal que o contato tem. */
  channel: MessageChannel | null;
  contactId: string | null;
  /** `null` até a pessoa escolher: vale o primeiro endereço que recebe. */
  to: string | null;
  matterId: string | null;
  templateId: string | null;
  subject: string;
  body: string;
  filled: Filled | null;
}

/** Sem e-mail no cadastro e com celular, a conversa começa pelo WhatsApp. */
export const channelFor = (context: MessageContext | undefined): MessageChannel =>
  context && !context.emails.length && context.phones.length ? 'WHATSAPP' : 'EMAIL';

/** Primeiro endereço que recebe: e-mail sem bloqueio, ou o número marcado como WhatsApp antes dos demais. */
export function addressFor(channel: MessageChannel, context: MessageContext | undefined): string | null {
  if (!context) return null;
  if (channel === 'EMAIL') return context.emails.find((email) => !email.blocked)?.address ?? null;
  const phone = context.phones.find(({ type }) => type === 'WHATSAPP') ?? context.phones[0];
  return phone?.number ?? null;
}

/**
 * Texto depois de escolher um modelo já preenchido pelo servidor. O modelo troca o texto todo (e o assunto, quando tem
 * um); a resposta rápida entra no fim do que já foi escrito.
 */
export function applyTemplate(
  draft: MessageDraft,
  template: MessageTemplate,
  answer: { subject: string | null; body: string },
): Partial<MessageDraft> {
  const written = draft.body.trimEnd();
  const append = template.kind === 'QUICK' && !!written;
  return {
    subject: answer.subject || draft.subject,
    body: append ? `${written}\n\n${answer.body}` : answer.body,
    filled: {
      matterId: draft.matterId,
      subject: answer.subject || null,
      body: append ? null : answer.body,
    },
  };
}

/** O texto e o assunto ainda são os do modelo, sem edição: dá para refazer com outro processo. */
export const untouched = ({ filled, subject, body }: MessageDraft) =>
  !!filled && filled.body === body && (filled.subject === null || filled.subject === subject);

/** O texto traz dados de um processo que não é mais o escolhido. */
export const filledForAnother = ({ filled, matterId, body }: MessageDraft) =>
  !!filled && filled.matterId !== matterId && !!body.trim();
