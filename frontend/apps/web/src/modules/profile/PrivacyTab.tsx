import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Card, Checkbox, Skeleton, useToast } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { api, errorMessage } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { siteUrl } from '@/lib/siteLinks';

interface Privacy {
  adMeasurementOptOut: boolean;
  since: string | null;
}

/**
 * Meu perfil › Privacidade: a oposição ao uso dos próprios dados na medição de anúncios. Com a marca, nenhum evento
 * de conversão com os seus dados (ou do escritório que você cadastrou) vai para Google, Meta ou Microsoft.
 */
export default function PrivacyTab() {
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['me', 'privacy'],
    queryFn: ({ signal }) => api.get<Privacy>('/me/privacy', undefined, { signal }),
  });
  const save = useMutation({
    mutationFn: (optOut: boolean) => api.put<Privacy>('/me/privacy', { adMeasurementOptOut: optOut }),
    onMutate: () => toast.loading('Salvando sua escolha…'),
    onSuccess: (data, _v, id) => {
      qc.setQueryData(['me', 'privacy'], data);
      toast.success(
        data.adMeasurementOptOut ? 'Seus dados não serão usados na medição de anúncios.' : 'Escolha salva.',
        { id },
      );
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  return (
    <Card title="Medição de anúncios">
      <div className="flex flex-col gap-3 text-sm">
        <p className="m-0 text-muted-foreground">
          O Orvya mede, sem cookie e sem pixel, quais campanhas trazem escritórios: guarda a origem do link
          pelo qual você chegou e, quando a medição estiver ligada, informa às plataformas de anúncio (Google,
          Meta e Microsoft) eventos como o cadastro e o pagamento, com o e-mail e o celular transformados em
          código irreversível. Veja a{' '}
          <a href={siteUrl('/privacidade')} target="_blank" rel="noreferrer">
            Política de Privacidade
          </a>
          .
        </p>
        {q.isError ? (
          <ErrorCard error={q.error} onRetry={() => q.refetch()} />
        ) : !q.data ? (
          <Skeleton count={1} />
        ) : (
          <>
            <Checkbox
              label="Não usar meus dados na medição de anúncios"
              checked={q.data.adMeasurementOptOut}
              disabled={save.isPending}
              onCheckedChange={(checked) => save.mutate(checked === true)}
            />
            {q.data.adMeasurementOptOut && q.data.since && (
              <p className="m-0 text-muted-foreground">
                Escolha registrada em {dateTime(q.data.since)}. Vale para os envios a partir de agora.
              </p>
            )}
          </>
        )}
      </div>
    </Card>
  );
}
