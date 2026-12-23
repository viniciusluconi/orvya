import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Checkbox, Field, FormModal, Select, TextInput, Textarea, useToast } from '@orvya/ui';
import { SUSPEND_REASON_LABEL } from '@orvya/shared';
import { api, errorMessage } from '@/lib/api';
import { plural } from '@/lib/format';

export interface BulkResult {
  ok: number;
  failed: number;
  results: { id: string; ok: boolean; error?: string; name?: string }[];
}

/** Resume o resultado de uma ação em lote num aviso: quantos deram certo e o primeiro motivo de falha. */
export function useBulkAction(path: string, onDone: () => void) {
  const toast = useToast();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) => api.post<BulkResult>(path, body),
    onMutate: () => toast.loading('Aplicando aos itens selecionados…'),
    onSuccess: (r, _body, id) => {
      const failure = r.results.find((item) => !item.ok);
      if (!r.failed) toast.success(`${r.ok} item(ns) atualizado(s).`, { id });
      else if (!r.ok)
        toast.error(
          `Nenhum item foi alterado. ${failure?.name ? `${failure.name}: ` : ''}${failure?.error ?? ''}`,
          { id },
        );
      else
        toast.warning(
          `${r.ok} atualizado(s) e ${r.failed} com falha. ${failure?.name ? `${failure.name}: ` : ''}${failure?.error ?? ''}`,
          { id },
        );
      void qc.invalidateQueries({ queryKey: ['sa'] });
      onDone();
    },
    onError: (e, _body, id) => toast.error(errorMessage(e), { id }),
  });
}

export type OfficeBulk = 'suspend' | 'reactivate' | 'trial-extension' | 'revoke-sessions';

const TITLES: Record<OfficeBulk, string> = {
  suspend: 'Suspender escritórios',
  reactivate: 'Reativar escritórios',
  'trial-extension': 'Estender teste grátis',
  'revoke-sessions': 'Encerrar sessões',
};

/** Confirmação das ações em lote de escritórios, com os mesmos campos da ação individual. */
export function OfficeBulkModal({
  action,
  ids,
  onClose,
  onDone,
}: {
  action: OfficeBulk;
  ids: string[];
  onClose: () => void;
  onDone: () => void;
}) {
  const [reason, setReason] = useState('OTHER');
  const [detail, setDetail] = useState('');
  const [notify, setNotify] = useState(true);
  const [days, setDays] = useState('7');
  const m = useBulkAction('/superadmin/tenants/bulk', () => {
    onDone();
    onClose();
  });
  const body = (): Record<string, unknown> => {
    if (action === 'suspend') return { action, ids, reason, detail: detail || undefined, notify };
    if (action === 'trial-extension') return { action, ids, days: Number(days), reason: detail || undefined };
    return { action, ids };
  };
  return (
    <FormModal
      open
      onClose={onClose}
      title={TITLES[action]}
      danger={action === 'suspend' || action === 'revoke-sessions'}
      confirmLabel={`${TITLES[action].split(' ')[0]} ${plural(ids.length, 'escritório', 'escritórios')}`}
      loading={m.isPending}
      disabled={action === 'trial-extension' && !(Number(days) >= 1 && Number(days) <= 90)}
      onConfirm={() => m.mutate(body())}
    >
      <p className="m-0">
        {action === 'suspend' &&
          'Os escritórios selecionados ficam em modo somente leitura para os administradores; os demais membros perdem o acesso.'}
        {action === 'reactivate' &&
          'Os escritórios selecionados voltam à situação de antes da suspensão: quem estava em teste grátis volta ao teste, com o prazo que tinha. Os cancelados recebem uma nova fatura, e os que não têm dados de cobrança aparecem como falha no resultado.'}
        {action === 'trial-extension' &&
          'Vale para escritórios em teste grátis, em andamento ou já encerrado (o encerrado volta a usar a partir de hoje); os demais aparecem como falha no resultado.'}
        {action === 'revoke-sessions' &&
          'Todas as pessoas dos escritórios selecionados precisarão entrar novamente.'}
      </p>
      {action === 'suspend' && (
        <>
          <Field label="Motivo" required htmlFor="bulk-reason">
            <Select
              id="bulk-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              options={Object.entries(SUSPEND_REASON_LABEL).map(([value, label]) => ({ value, label }))}
            />
          </Field>
          <Field label="Detalhes (opcional)" htmlFor="bulk-detail">
            <Textarea
              id="bulk-detail"
              rows={2}
              maxLength={1000}
              value={detail}
              onChange={(e) => setDetail(e.target.value)}
            />
          </Field>
          <Checkbox
            label="Avisar os administradores por e-mail"
            checked={notify}
            onCheckedChange={(checked) => setNotify(checked === true)}
          />
        </>
      )}
      {action === 'trial-extension' && (
        <>
          <Field label="Dias a acrescentar" required htmlFor="bulk-days" hint="De 1 a 90 dias.">
            <TextInput
              id="bulk-days"
              type="number"
              min={1}
              max={90}
              value={days}
              onChange={(e) => setDays(e.target.value)}
            />
          </Field>
          <Field label="Motivo (opcional)" htmlFor="bulk-detail">
            <Textarea
              id="bulk-detail"
              rows={2}
              maxLength={500}
              value={detail}
              onChange={(e) => setDetail(e.target.value)}
            />
          </Field>
        </>
      )}
    </FormModal>
  );
}

export type UserBulk = 'revoke-sessions' | 'unlock' | 'password-reset';

/** Confirmação das ações em lote de usuários. */
export function UserBulkModal({
  action,
  ids,
  onClose,
  onDone,
}: {
  action: UserBulk;
  ids: string[];
  onClose: () => void;
  onDone: () => void;
}) {
  const m = useBulkAction('/superadmin/users/bulk', () => {
    onDone();
    onClose();
  });
  const copy: Record<UserBulk, [string, string, string]> = {
    'revoke-sessions': [
      'Encerrar sessões',
      'As pessoas selecionadas precisarão entrar novamente em todos os dispositivos.',
      'Encerrar sessões',
    ],
    unlock: [
      'Desbloquear acesso',
      'Remove o bloqueio temporário por tentativas de login das pessoas selecionadas.',
      'Desbloquear',
    ],
    'password-reset': [
      'Enviar redefinição de senha',
      'Cada pessoa selecionada recebe por e-mail um link para definir uma nova senha.',
      'Enviar links',
    ],
  };
  const [title, text, label] = copy[action];
  return (
    <FormModal
      open
      onClose={onClose}
      title={title}
      danger={action === 'revoke-sessions'}
      confirmLabel={`${label} (${ids.length})`}
      loading={m.isPending}
      onConfirm={() => m.mutate({ action, ids })}
    >
      <p className="m-0">{text}</p>
    </FormModal>
  );
}
