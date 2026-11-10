import type { ReactNode } from 'react';
import { cn } from '@orvya/ui/lib/utils';
import { Badge, type BadgeTone } from '@orvya/ui';
import { INVOICE_STATUS_LABEL, SUBSCRIPTION_STATUS_LABEL, TENANT_STATUS_LABEL } from '@orvya/shared';

const BADGE: Record<string, BadgeTone> = {
  TRIAL: 'info',
  PENDING_PAYMENT: 'warning',
  ACTIVE: 'success',
  PAST_DUE: 'caution',
  SUSPENDED: 'danger',
  CANCELED: 'danger',
  DELETED: 'neutral',
  // faturas
  PENDING: 'warning',
  AWAITING_RISK_ANALYSIS: 'warning',
  CONFIRMED: 'success',
  RECEIVED: 'success',
  RECEIVED_IN_CASH: 'success',
  OVERDUE: 'caution',
  REFUND_IN_PROGRESS: 'warning',
  REFUNDED: 'neutral',
  CHARGEBACK_REQUESTED: 'danger',
  CHARGEBACK_DISPUTE: 'danger',
  // webhooks / conciliação / exportações
  RECEIVED_EVT: 'info',
  PROCESSED: 'success',
  PROCESSING: 'info',
  IGNORED: 'neutral',
  IGNORED_STALE: 'neutral',
  FAILED: 'danger',
  OPEN: 'warning',
  AUTO_FIXED: 'success',
  APPLIED: 'success',
  RUNNING: 'info',
  DONE: 'success',
  QUEUED: 'info',
  INVITED: 'info',
  INACTIVE: 'danger',
  DISABLED: 'danger',
  ONLINE: 'success',
  OFFLINE: 'danger',
  UNKNOWN: 'warning',
  DONE_WITH_ERRORS: 'caution',
};

const GENERIC_LABEL: Record<string, string> = {
  PROCESSED: 'Processado',
  PROCESSING: 'Processando',
  IGNORED: 'Ignorado',
  IGNORED_STALE: 'Ignorado (fora de ordem)',
  FAILED: 'Falhou',
  OPEN: 'Aberta',
  AUTO_FIXED: 'Corrigida automaticamente',
  APPLIED: 'Aplicada',
  RUNNING: 'Em execução',
  DONE: 'Concluída',
  QUEUED: 'Na fila',
  INVITED: 'Convidado',
  INACTIVE: 'Inativo',
  DELETED: 'Excluído',
  CANCELED: 'Cancelado',
  DISABLED: 'Desativado',
  ONLINE: 'Online',
  OFFLINE: 'Offline',
  UNKNOWN: 'Aguardando verificação',
  DONE_WITH_ERRORS: 'Concluído com falhas',
};

/** Badge de status com as cores do painel (doc 05 §0.3). `kind` escolhe o dicionário de rótulos. */
export function StatusBadge({
  status,
  kind = 'tenant',
  label,
  strike,
}: {
  status: string;
  kind?: 'tenant' | 'subscription' | 'invoice' | 'webhook' | 'generic';
  label?: ReactNode;
  strike?: boolean;
}) {
  const key = kind === 'webhook' && status === 'RECEIVED' ? 'RECEIVED_EVT' : status;
  const tone = BADGE[key] ?? 'neutral';
  const dict: Record<string, string> =
    kind === 'tenant'
      ? { ...TENANT_STATUS_LABEL, ...GENERIC_LABEL, ACTIVE: 'Ativo' }
      : kind === 'subscription'
        ? SUBSCRIPTION_STATUS_LABEL
        : kind === 'invoice'
          ? INVOICE_STATUS_LABEL
          : { ...GENERIC_LABEL, RECEIVED: 'Recebido', ACTIVE: 'Ativo' };
  return (
    <Badge tone={tone} className={cn(strike && 'line-through')}>
      {label ?? dict[status] ?? status}
    </Badge>
  );
}
