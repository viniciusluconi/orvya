import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Banner } from '@/components/States';
import { useToast } from '@/components/Toast';
import { usePushPermission } from '@/features/notificacoes/push';
import { api } from '@/lib/api';
import { SETTINGS, THIS_DEVICE } from '@/lib/device';

/** Avisos desligados, ou ainda não pedidos, neste aparelho. */
export function PhoneNotice() {
  const { status, request } = usePushPermission();
  if (status === 'denied')
    return (
      <Banner
        tone="warning"
        title={`As notificações estão desligadas no ${THIS_DEVICE}.`}
        action={{ label: SETTINGS.open, onPress: () => void request() }}
      >
        Sem isso, os avisos marcados para o celular não chegam aqui.
      </Banner>
    );
  if (status === 'undetermined')
    return (
      <Banner
        tone="info"
        title={`Receba os avisos no ${THIS_DEVICE}`}
        action={{ label: 'Ativar notificações', onPress: () => void request() }}
      >
        Prazos, publicações e andamentos chegam mesmo com o app fechado.
      </Banner>
    );
  return null;
}

type EmailStatus = { blocked: false } | { blocked: true; reason: 'HARD_BOUNCE' | 'SOFT_BOUNCE' | 'MANUAL' };

const KEY = ['me', 'email-status'];

/** Os e-mails do Orvya estão voltando: os envios param até a pessoa corrigir e liberar. */
export function EmailNotice() {
  const client = useQueryClient();
  const toast = useToast();
  const { data } = useQuery({
    queryKey: KEY,
    queryFn: ({ signal }) => api.get<EmailStatus>('/me/email-status', undefined, { signal }),
  });
  const release = useMutation({
    mutationFn: () => api.post<EmailStatus>('/me/email-status/release'),
    onSuccess: (status) => {
      client.setQueryData(KEY, status);
      toast.success('Pronto. Os próximos e-mails do Orvya voltam a ser enviados.');
    },
    onError: (error) => void toast.error(error),
  });
  if (!data?.blocked) return null;
  return (
    <Banner
      tone="danger"
      title="Os e-mails do Orvya para o seu endereço estão voltando"
      action={{
        label: 'Já corrigi, voltar a enviar',
        loading: release.isPending,
        onPress: () => release.mutate(),
      }}
    >
      {`O servidor do seu e-mail recusou as últimas mensagens${data.reason === 'SOFT_BOUNCE' ? ' (caixa cheia ou indisponível)' : ''}, e os avisos por e-mail foram pausados. Confira o endereço em Meu perfil ou libere o espaço da caixa e tente de novo.`}
    </Banner>
  );
}
