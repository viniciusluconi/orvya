import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Checkbox, Icon, Modal, Skeleton, useToast, type IconName } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { api, errorMessage } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { siteUrl } from '@/lib/siteLinks';

interface Privacy {
  adMeasurementOptOut: boolean;
  since: string | null;
}

/** Tópicos do "Como funciona" da medição de anúncios, um por ideia, cada um com o seu ícone. */
const HOW_IT_WORKS: { icon: IconName; title: string; text: string }[] = [
  {
    icon: 'link',
    title: 'Sem cookie e sem pixel',
    text: 'O Orvya guarda só a origem do link pelo qual você chegou, para saber quais campanhas trazem escritórios.',
  },
  {
    icon: 'paper-plane',
    title: 'O que é informado',
    text: 'Com a medição ligada, eventos como o cadastro e o pagamento são informados ao Google, à Meta e à Microsoft.',
  },
  {
    icon: 'shield-check',
    title: 'Seus dados protegidos',
    text: 'Antes do envio, o e-mail e o celular são transformados em código irreversível.',
  },
  {
    icon: 'check-circle',
    title: 'Você decide',
    text: 'Com a opção marcada, nenhum evento com os seus dados, ou do escritório que você cadastrou, é enviado.',
  },
];

/**
 * Meu perfil › Privacidade: a oposição ao uso dos próprios dados na medição de anúncios. Com a marca, nenhum evento
 * de conversão com os seus dados (ou do escritório que você cadastrou) vai para Google, Meta ou Microsoft. Desde
 * 12/12/2026, no mesmo padrão das outras abas: blocos lado a lado, ícone no título e a explicação num modal aberto
 * pelo "Como funciona", na linha do título.
 */
export default function PrivacyTab() {
  const toast = useToast();
  const qc = useQueryClient();
  const [about, setAbout] = useState(false);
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
    <div className="grid gap-6 md:grid-cols-2">
      <Card
        title="Medição de anúncios"
        icon={<Icon name="chart-line" />}
        meta="Escolha se os seus dados entram na medição das campanhas do Orvya."
        action={
          <Button variant="link" size="sm" onClick={() => setAbout(true)}>
            Como funciona
          </Button>
        }
        className="h-full"
      >
        {q.isError ? (
          <ErrorCard error={q.error} onRetry={() => q.refetch()} />
        ) : !q.data ? (
          <Skeleton count={1} />
        ) : (
          <div className="flex flex-col gap-2 text-sm">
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
          </div>
        )}
      </Card>
      <Card
        title="Política de Privacidade"
        icon={<Icon name="file-alt" />}
        meta="Como o Orvya coleta, usa e protege os seus dados."
        className="h-full"
      >
        <div>
          <Button
            variant="outline"
            onClick={() => window.open(siteUrl('/privacidade'), '_blank', 'noopener,noreferrer')}
          >
            Ler a Política de Privacidade
          </Button>
        </div>
      </Card>
      <Modal
        open={about}
        onClose={() => setAbout(false)}
        size="narrow"
        title="Medição de anúncios"
        description="Como o Orvya mede as campanhas e o que acontece com os seus dados."
        footer={<Button onClick={() => setAbout(false)}>Entendi</Button>}
      >
        <ul className="m-0 flex list-none flex-col gap-4 p-0">
          {HOW_IT_WORKS.map((item) => (
            <li key={item.title} className="flex gap-3">
              <span
                aria-hidden
                className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary"
              >
                <Icon name={item.icon} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium text-foreground">{item.title}</div>
                <div className="text-sm text-muted-foreground">{item.text}</div>
              </div>
            </li>
          ))}
        </ul>
      </Modal>
    </div>
  );
}
