import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Disclosure, Field, FormModal, RadioGroup, Select, Textarea, useToast } from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { date } from '@/lib/format';

export function CancelSubscriptionModal({
  endpoint,
  name,
  periodEnd,
  onClose,
  onDone,
}: {
  endpoint: string;
  name: string;
  periodEnd?: string | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const toast = useToast();
  const [when, setWhen] = useState<'PERIOD_END' | 'NOW'>(periodEnd ? 'PERIOD_END' : 'NOW');
  const [reason, setReason] = useState('Solicitação do cliente');
  const [detail, setDetail] = useState('');
  const save = useMutation({
    mutationFn: () =>
      api.post<{
        subscription?: { cancelAt: string | null; status: string };
        cancelAt?: string | null;
        status?: string;
      }>(endpoint, { when, reason: `${reason}${detail.trim() ? `: ${detail.trim()}` : ''}`.slice(0, 500) }),
    onMutate: () =>
      toast.loading(when === 'PERIOD_END' ? 'Agendando cancelamento…' : 'Cancelando assinatura…'),
    onSuccess: (result, _v, id) => {
      const s = result.subscription ?? result;
      toast.success(
        s.cancelAt && s.status !== 'CANCELED'
          ? `Cancelamento agendado para ${date(s.cancelAt)}.`
          : 'Assinatura cancelada.',
        { id },
      );
      onDone();
      onClose();
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  return (
    <FormModal
      open
      title="Cancelar assinatura"
      danger
      confirmLabel={when === 'PERIOD_END' ? 'Agendar cancelamento' : 'Cancelar agora'}
      onClose={onClose}
      onConfirm={() => save.mutate()}
      loading={save.isPending}
    >
      <p>
        Escritório <strong>{name}</strong>.
      </p>
      <Field label="Quando">
        <RadioGroup
          vertical
          value={when}
          onChange={setWhen}
          options={[
            {
              value: 'PERIOD_END',
              label: `Na próxima renovação${periodEnd ? ` (${date(periodEnd)})` : ''}`,
              disabled: !periodEnd,
            },
            { value: 'NOW', label: 'Agora' },
          ]}
        />
      </Field>
      <p>
        {when === 'PERIOD_END'
          ? 'A renovação será cancelada nessa data. O acesso contratado continua até lá; o agendamento pode ser desfeito pela assinatura.'
          : 'A assinatura e o acesso de uso serão encerrados agora. Os dados ficam preservados para consulta, conforme as regras de acesso.'}{' '}
        {when === 'PERIOD_END'
          ? 'Cobranças anteriores à data do cancelamento são mantidas; cobranças de renovação a partir dessa data serão canceladas.'
          : 'As cobranças em aberto serão canceladas. Pagamentos já realizados ficam no histórico; esta ação não solicita estorno.'}
      </p>
      <Field label="Motivo">
        <Select
          aria-label="Motivo do cancelamento"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          options={['Solicitação do cliente', 'Encerramento do contrato', 'Outro motivo'].map((value) => ({
            value,
            label: value,
          }))}
        />
      </Field>
      <Disclosure keepMounted title="Detalhar motivo (opcional)">
        <Field label="Detalhes">
          <Textarea
            aria-label="Detalhes do cancelamento"
            value={detail}
            onChange={(e) => setDetail(e.target.value)}
            maxLength={400}
          />
        </Field>
      </Disclosure>
    </FormModal>
  );
}
