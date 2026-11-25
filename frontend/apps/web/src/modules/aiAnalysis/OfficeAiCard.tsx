import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Card, Skeleton, Switch, useConfirm, useToast } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { api, errorMessage } from '@/lib/api';
import { useRefreshMe } from '@/lib/auth';
import { useAiAnalysisOffered } from './api';

interface OfficeAiSettings {
  offered: boolean;
  enabled: boolean;
  canManage: boolean;
}

/**
 * Configurações › Escritório › Análise com IA: o administrador liga ou desliga para o escritório. Só aparece quando o
 * Orvya oferece a análise a este escritório (`features.aiAnalysisSetup`).
 */
export function OfficeAiCard() {
  return useAiAnalysisOffered() ? <OfficeAiCardBody /> : null;
}

function OfficeAiCardBody() {
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const refreshMe = useRefreshMe();
  const q = useQuery({ queryKey: ['office', 'ai-analysis'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<OfficeAiSettings>('/office/ai-analysis', undefined, { signal }) });
  const save = useMutation({
    mutationFn: (enabled: boolean) => api.put<OfficeAiSettings>('/office/ai-analysis', { enabled }),
    onSuccess: (data) => {
      qc.setQueryData(['office', 'ai-analysis'], data);
      void refreshMe();
      toast.success(data.enabled ? 'Análise com IA ligada para o escritório.' : 'Análise com IA desligada para o escritório.');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const change = async (enabled: boolean) => {
    if (enabled) {
      const ok = await confirm({
        title: 'Ligar a análise com IA?',
        message:
          'A equipe passa a poder pedir à IA o resumo de publicações, de processos e de documentos e a explicação de andamentos para o cliente. Cada análise só roda quando alguém pede, os dados vão para o provedor de IA contratado pelo Orvya (Anthropic) e o resultado é sugestão: nada é criado ou enviado ao cliente sem revisão. Pela recomendação da OAB, informe os clientes sobre o uso de IA no escritório.',
        confirmLabel: 'Ligar',
      });
      if (!ok) return;
    }
    save.mutate(enabled);
  };

  const s = q.data;
  return (
    <Card title="Análise com IA">
      {q.isError ? (
        <ErrorCard error={q.error} onRetry={() => q.refetch()} />
      ) : !s ? (
        <Skeleton count={2} />
      ) : (
        <div className="stack-sm">
          <Switch checked={s.enabled} disabled={!s.canManage || save.isPending} onChange={(v) => void change(v)} label="Permitir a análise com IA no escritório" />
          <p className="m-0 text-sm text-muted-foreground">
            Resumo e prazo sugerido das publicações, resumo do processo, explicação de andamentos para o Portal do Cliente e leitura de documentos. A análise só roda a pedido, e o resultado precisa ser conferido antes de qualquer uso.
          </p>
          {!s.canManage && <p className="m-0 text-sm text-muted-foreground">Só um administrador do escritório pode mudar esta opção.</p>}
        </div>
      )}
    </Card>
  );
}
