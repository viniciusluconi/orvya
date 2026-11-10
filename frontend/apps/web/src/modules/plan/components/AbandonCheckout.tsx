import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button, Modal, useToast } from '@orvya/ui';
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
  return (
    <Modal
      open
      role="alertdialog"
      onClose={() => !abandon.isPending && onClose()}
      title={switching ? 'Trocar a contratação em aberto?' : 'Desistir da contratação?'}
      width={480}
      footer={
        <>
          <Button variant="outline" disabled={abandon.isPending} onClick={onClose}>
            Manter contratação
          </Button>
          <Button
            variant={switching ? 'default' : 'destructive'}
            loading={abandon.isPending}
            onClick={() => {
              void singleFlight(() => abandon.mutateAsync().catch(() => undefined));
            }}
          >
            {switching ? 'Cancelar e escolher outro' : 'Desistir da contratação'}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm leading-6">
        <p>
          A contratação do plano <strong>{planName}</strong> e a fatura em aberto serão canceladas. O escritório volta à
          situação anterior ao checkout (período de teste ou plano atual), sem perder dados.
        </p>
        <p className="text-muted-foreground">
          Se você já pagou, não desista: aguarde alguns instantes para a confirmação do provedor.
        </p>
      </div>
    </Modal>
  );
}
