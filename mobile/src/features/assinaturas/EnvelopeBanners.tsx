import { View } from 'react-native';
import { ProgressBar } from '@/components/Card';
import { useToday } from '@/components/Calendar';
import { Banner } from '@/components/States';
import { Text } from '@/components/Text';
import { usePerms } from '@/lib/auth';
import { dateTime, plural } from '@/lib/format';
import { colors, space } from '@/theme';
import { expiresSoon, inProgress, signatureCount, waitingText } from './labels';
import { withoutProvider } from './service';
import type { EnvelopeDetail } from './types';
import type { EnvelopeActions } from './useEnvelopeActions';

/** Situação do envelope em palavras: o andamento, o fim ou o que impede de seguir. */
export function EnvelopeBanners({
  envelope,
  actions,
  connected,
}: {
  envelope: EnvelopeDetail;
  actions: EnvelopeActions;
  connected: boolean;
}) {
  const perms = usePerms();
  const canDelete = actions.canDelete(envelope);
  const remove = () => void actions.remove(envelope);
  return (
    <>
      {envelope.deletedAt && (
        <Banner tone="gray" title="Envelope excluído do Orvya">
          {`Excluído em ${dateTime(envelope.deletedAt)}${
            envelope.deletedBy?.name ? ` por ${envelope.deletedBy.name}` : ''
          }. Fica nos Excluídos até ser restaurado.`}
        </Banner>
      )}
      {envelope.stale && (
        <Banner
          tone="warning"
          title="Mostrando a última versão sincronizada"
          action={envelope.missing && canDelete ? { label: 'Excluir do Orvya', onPress: remove } : undefined}
        >
          {[
            envelope.missing
              ? 'O envelope não está mais disponível no serviço de assinaturas.'
              : connected
                ? (withoutProvider(envelope.staleReason) ?? 'O serviço de assinaturas não respondeu.')
                : 'As assinaturas estão pausadas.',
            envelope.lastSyncedAt ? `Sincronizado em ${dateTime(envelope.lastSyncedAt)}.` : '',
          ]
            .filter(Boolean)
            .join(' ')}
        </Banner>
      )}
      <StatusBanner
        envelope={envelope}
        connected={connected}
        writable={connected && !perms.readOnly}
        onDelete={canDelete ? remove : undefined}
      />
    </>
  );
}

function StatusBanner({
  envelope,
  connected,
  writable,
  onDelete,
}: {
  envelope: EnvelopeDetail;
  connected: boolean;
  /** Enviar e anular estão à mão: só então o texto manda usá-los. */
  writable: boolean;
  onDelete?: () => void;
}) {
  if (inProgress(envelope.status)) return <Progress envelope={envelope} />;
  switch (envelope.status) {
    case 'completed':
      return (
        <Banner tone="success" title="Assinado por todos">
          {`${
            envelope.completedAt
              ? `Concluído em ${dateTime(envelope.completedAt)}.`
              : 'Todos os destinatários concluíram.'
          } ${
            connected
              ? 'O documento assinado e as provas estão em Documentos.'
              : envelope.signedDocument
                ? 'A cópia assinada continua em Documentos.'
                : 'Os documentos voltam a abrir quando as assinaturas forem reativadas.'
          }`}
        </Banner>
      );
    case 'expired':
      return (
        <Banner tone="warning" title="Envelope expirado">
          {`${
            envelope.expiresAt
              ? `Venceu em ${dateTime(envelope.expiresAt)} sem todas as assinaturas.`
              : 'Venceu sem todas as assinaturas.'
          } Para enviar de novo, copie o envelope pelo computador.`}
        </Banner>
      );
    case 'voided':
      return (
        <Banner tone="warning" title="Envelope anulado">
          {`${
            envelope.voidReason
              ? `Motivo: ${envelope.voidReason.replace(/[.\s]+$/, '')}.`
              : 'Os links de assinatura deixaram de funcionar.'
          } Para enviar de novo, copie o envelope pelo computador.`}
        </Banner>
      );
    case 'declined': {
      const refusal = envelope.recipients.find((recipient) => recipient.status === 'declined');
      return (
        <Banner tone="danger" title="Envelope recusado">
          {refusal
            ? `${refusal.name} recusou${refusal.declineReason ? `: ${refusal.declineReason}` : '.'}`
            : 'Um destinatário recusou e o envelope foi encerrado.'}
        </Banner>
      );
    }
    case 'correct':
      return (
        <Banner tone="warning" title="Envelope em correção">
          {`O envelope está em correção, e ninguém assina até ela terminar.${
            writable && !envelope.deletedAt ? ' Para desistir do envio, use Anular, em Mais ações.' : ''
          }`}
        </Banner>
      );
    default:
      return envelope.deletedAt ? null : (
        <Banner
          title="Rascunho"
          action={
            onDelete && !envelope.missing ? { label: 'Excluir rascunho', onPress: onDelete } : undefined
          }
        >
          {`Ainda não saiu para ninguém.${writable ? ' Use Enviar para mandá-lo aos destinatários.' : ''}`}
        </Banner>
      );
  }
}

/** Quem está na vez e quantos já assinaram, em amarelo quando o prazo está no fim. */
function Progress({ envelope }: { envelope: EnvelopeDetail }) {
  const soon = expiresSoon(envelope, useToday());
  const { done, total } = signatureCount(envelope.recipients);
  return (
    <Banner tone={soon ? 'warning' : 'info'} title={waitingText(envelope)}>
      <View style={{ gap: space.xs }}>
        <Text>
          {`${plural(done, 'assinatura concluída', 'assinaturas concluídas')} de ${total}${
            soon && envelope.expiresAt ? ` · expira em ${dateTime(envelope.expiresAt)}` : ''
          }`}
        </Text>
        <ProgressBar value={envelope.progress / 100} color={soon ? colors.attention : undefined} />
      </View>
    </Banner>
  );
}
