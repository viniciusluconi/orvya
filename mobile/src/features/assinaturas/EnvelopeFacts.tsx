import { Badge } from '@/components/Badge';
import { Card, Details, type Detail } from '@/components/Card';
import { dateTime, plural } from '@/lib/format';
import { signatureCount, stamp } from './labels';
import type { EnvelopeDetail, Proof } from './types';

const days = (count: number | null) => (count === null ? '— dias' : plural(count, 'dia', 'dias'));

/** Carimbo do tempo e selo, com a data em que saíram. */
function ProofBadge({ proof }: { proof: Proof | null }) {
  if (!proof) return <Badge>Não emitido</Badge>;
  if (proof.issued) return <Badge tone="success">{stamp(proof.issuedAt) || 'Emitido'}</Badge>;
  return proof.status === 'failed' ? (
    <Badge tone="danger">Falhou</Badge>
  ) : (
    <Badge tone="warning">Pendente</Badge>
  );
}

/** Dados do envio: quem mandou, as datas e as regras de assinatura. */
export function EnvelopeFacts({ envelope }: { envelope: EnvelopeDetail }) {
  const { sender, createdBy, reminders, expiration, proofs } = envelope;
  const completed = envelope.status === 'completed';
  const { done, total } = signatureCount(envelope.recipients);
  const when = (label: string, value: string | null, always = false): Detail => ({
    label,
    value: value && dateTime(value),
    hidden: !value && !always,
  });
  return (
    <Card compact>
      <Details
        items={[
          { label: 'Assunto', value: envelope.subject },
          { label: 'Remetente', value: [sender.name, sender.email].filter(Boolean).join(' · ') },
          {
            label: 'Origem',
            value:
              envelope.origin === 'ORVYA'
                ? `${envelope.sentAt ? 'Enviado pelo' : 'Criado no'} Orvya${createdBy?.name ? ` por ${createdBy.name}` : ''}`
                : 'Importado de outra origem',
          },
          when('Criado em', envelope.createdAt, true),
          when('Enviado em', envelope.sentAt, true),
          when('Última alteração', envelope.updatedAt),
          when('Concluído em', envelope.completedAt),
          when('Anulado em', envelope.voidedAt),
          when('Recusado em', envelope.declinedAt),
          when('Expira em', envelope.expiresAt),
          { label: 'Assinaturas', value: `${done} de ${total}`, hidden: !total },
          {
            label: 'Ordem de assinatura',
            value: envelope.signingOrder
              ? `Sim${completed ? '' : ` (na vez: ordem ${envelope.currentRoutingOrder})`}`
              : 'Não',
          },
          {
            label: 'Lembretes',
            value: reminders.enabled
              ? `A partir de ${days(reminders.delayDays)}, a cada ${days(reminders.frequencyDays)}`
              : 'Desligados',
          },
          {
            label: 'Validade',
            value: expiration.enabled
              ? `${days(expiration.afterDays)} (aviso ${days(expiration.warnDays)} antes)`
              : 'Sem validade',
          },
          { label: 'Motivo da anulação', value: envelope.voidReason, hidden: !envelope.voidReason },
          { label: 'Mensagem', value: envelope.message, hidden: !envelope.message },
          {
            label: 'Carimbo do tempo',
            value: <ProofBadge proof={proofs.timestamp} />,
            hidden: !completed,
          },
          { label: 'Selo ICP-Brasil', value: <ProofBadge proof={proofs.seal} />, hidden: !completed },
        ]}
      />
    </Card>
  );
}
