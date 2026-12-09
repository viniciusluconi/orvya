import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ConfirmDialog, useToast } from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { useRefreshMe } from '@/lib/auth';
import { useSingleFlight } from '@/lib/useSingleFlight';

/**
 * Desiste da contratação aguardando pagamento: cancela a fatura em aberto e devolve o escritório à situação anterior
 * (teste ou plano atual), sem cancelar a conta.
 */
export function AbandonCheckoutModal({
  planName,
  switching = false,
  onClose,
  onDone,
}: {
  planName: string;
  /** Quando o objetivo é escolher outro plano ou ciclo, e não só desistir. */
  switching?: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const refreshMe = useRefreshMe();
  const singleFlight = useSingleFlight();
  const abandon = useMutation({
    mutationFn: () => api.del('/subscription/checkout'),
    onMutate: () => toast.loading('Cancelando a contratação pendente…'),
    onSuccess: (_r, _v, id) => {
      toast.success(
        switching ? 'Contratação anterior cancelada. Escolha o novo plano.' : 'Contratação cancelada.',
        { id },
      );
      void qc.invalidateQueries({ queryKey: ['subscription'] });
      void refreshMe();
      onDone();
    },
    onError: (e, _v, id) => {
      toast.error(errorMessage(e), { id });
      void qc.invalidateQueries({ queryKey: ['subscription'] });
    },
  });
  // A confirmação única do design system (a mesma do useConfirm), aberta durante o cancelamento, que segue no botão.
  return (
    <ConfirmDialog
      open
      title={switching ? 'Trocar a contratação em aberto?' : 'Desistir da contratação?'}
      message={
        <p className="m-0">
          A contratação do plano <strong>{planName}</strong> e a fatura em aberto serão canceladas. O
          escritório volta à situação anterior ao checkout (período de teste ou plano atual), sem perder
          dados.
        </p>
      }
      warning="Se você já pagou, não desista: aguarde alguns instantes para a confirmação do provedor."
      cancelLabel="Manter contratação"
      confirmLabel={switching ? 'Cancelar e escolher outro' : 'Desistir da contratação'}
      danger={!switching}
      loading={abandon.isPending}
      onCancel={onClose}
      onConfirm={() => {
        void singleFlight(() => abandon.mutateAsync().catch(() => undefined));
      }}
    />
  );
}
