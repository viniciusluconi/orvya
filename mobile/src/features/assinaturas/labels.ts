import type { BadgeTone } from '@/components/Badge';
import type { IconName } from '@/components/Icon';
import { addDaysIso, date, splitDateTime, time } from '@/lib/format';
import type {
  AuthMethod,
  Channel,
  EnvelopeDetail,
  EnvelopeItem,
  EnvelopeRecipient,
  EnvelopeStatus,
  Situation,
} from './types';

/** Rótulos e regras dos envelopes, iguais aos do web (apps/web/src/modules/odsign). */

export const STATUS: Record<EnvelopeStatus, { label: string; tone: BadgeTone }> = {
  created: { label: 'Rascunho', tone: 'neutral' },
  sent: { label: 'Em curso', tone: 'info' },
  delivered: { label: 'Em curso', tone: 'info' },
  correct: { label: 'A corrigir', tone: 'warning' },
  completed: { label: 'Concluído', tone: 'success' },
  declined: { label: 'Recusado', tone: 'danger' },
  voided: { label: 'Anulado', tone: 'neutral' },
  expired: { label: 'Expirado', tone: 'warning' },
};

export const SITUATIONS: { value: Situation; label: string }[] = [
  { value: 'progress', label: 'Em curso' },
  { value: 'expiring', label: 'Expiram em breve' },
  { value: 'completed', label: 'Concluídos' },
  { value: 'drafts', label: 'Rascunhos' },
  { value: 'closed', label: 'Recusados, anulados ou expirados' },
  { value: 'deleted', label: 'Excluídos' },
];

export const VOID_REASONS = [
  'Uma ou mais partes recusaram os termos',
  'É necessário atualizar e reenviar o documento',
] as const;
export const VOID_REASON_MAX = 200;

export const CHANNEL: Record<Channel, { label: string; icon: IconName }> = {
  email: { label: 'E-mail', icon: 'envelope' },
  whatsapp: { label: 'WhatsApp', icon: 'whatsapp' },
  sms: { label: 'SMS', icon: 'sms' },
};

export const AUTH: Record<AuthMethod, { label: string; icon: IconName }> = {
  link: { label: 'Link pessoal', icon: 'link' },
  signature: { label: 'Assinatura na tela', icon: 'signature' },
  email: { label: 'Código por e-mail', icon: 'envelope-circle-check' },
  sms: { label: 'Código por SMS', icon: 'sms' },
  whatsapp: { label: 'Código pelo WhatsApp', icon: 'whatsapp' },
  document: { label: 'Documento pessoal', icon: 'id-card' },
  selfie: { label: 'Selfie com documento', icon: 'camera' },
};

export const inProgress = (status: EnvelopeStatus) => status === 'sent' || status === 'delivered';

/** Em curso ou a corrigir: dá para anular e, para sair do Orvya, precisa ser anulado antes. */
export const voidable = (status: EnvelopeStatus) => inProgress(status) || status === 'correct';

/** Quem está na vez. `me` é o remetente na conta do escritório, que nem sempre é quem está com o app na mão. */
export function waitingText({ waitingFor, senderName }: Pick<EnvelopeItem, 'waitingFor' | 'senderName'>) {
  if (waitingFor === 'me') return senderName ? `Aguardando ${senderName}` : 'Aguardando o remetente';
  return waitingFor ? `Aguardando ${waitingFor}` : 'Aguardando os destinatários';
}

/** "11/11/2026 | 15:10", como nos selos do web. */
export const stamp = (iso: string | null) => (iso ? `${date(iso)} | ${time(iso)}` : '');

/** Situação de um destinatário, com a data. */
export function recipientStatus(recipient: EnvelopeRecipient): { text: string; tone: BadgeTone } {
  const at = (iso: string | null) => (iso ? ` em ${stamp(iso)}` : '');
  switch (recipient.status) {
    case 'signed':
      return {
        text: `${recipient.type === 'viewer' ? 'Visualizado' : 'Assinado'}${at(recipient.signedAt)}`,
        tone: 'success',
      };
    case 'completed':
      return { text: `Cópia entregue${at(recipient.signedAt)}`, tone: 'success' };
    case 'declined':
      return { text: `Recusou${at(recipient.declinedAt)}`, tone: 'danger' };
    case 'delivered':
      return { text: `Visualizou${at(recipient.deliveredAt)}`, tone: 'info' };
    case 'sent':
      return { text: `Enviado${at(recipient.sentAt)}`, tone: 'neutral' };
    default:
      return { text: recipient.statusLabel ?? 'Aguardando a vez', tone: 'neutral' };
  }
}

/** Quantos já assinaram. Quem só recebe cópia não conta. */
export function signatureCount(recipients: Pick<EnvelopeRecipient, 'type' | 'status'>[]) {
  const signers = recipients.filter((recipient) => recipient.type !== 'cc');
  return {
    total: signers.length,
    done: signers.filter(({ status }) => status === 'signed' || status === 'completed').length,
  };
}

/** Celular guardado só com algarismos: "+55 11 98765-4321". */
export function formatPhone(phone: string) {
  const digits = phone.replace(/\D+/g, '');
  if (digits.startsWith('55') && (digits.length === 12 || digits.length === 13)) {
    const local = digits.slice(4);
    return `+55 ${digits.slice(2, 4)} ${local.slice(0, -4)}-${local.slice(-4)}`;
  }
  return phone.startsWith('+') ? phone : `+${digits}`;
}

/** Perto do fim do prazo: três dias ou o aviso configurado no envelope. `today` é o dia no fuso do escritório. */
export const expiresSoon = (
  { expiresAt, expiration }: Pick<EnvelopeDetail, 'expiresAt' | 'expiration'>,
  today: string,
) => !!expiresAt && splitDateTime(expiresAt).date <= addDaysIso(today, Math.max(3, expiration.warnDays ?? 0));
