import { useQuery } from '@tanstack/react-query';
import { Card, Skeleton } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { api } from '@/lib/api';
import { useAiAnalysisOffered } from './api';

interface OfficeAiSettings {
  offered: boolean;
  /** Provedores de IA que recebem os dados do escritório (Anthropic e, quando liberada, OpenAI). */
  providers?: string[];
}

/** "o provedor de IA contratado pelo Orvya (Anthropic)" ou, com mais de um, "os provedores … (Anthropic e OpenAI)". */
const providerText = (providers: string[] | undefined) => {
  const list = providers && providers.length > 0 ? providers : ['Anthropic'];
  if (list.length === 1) return `o provedor de IA contratado pelo Orvya (${list[0]})`;
  return `os provedores de IA contratados pelo Orvya (${list.slice(0, -1).join(', ')} e ${list[list.length - 1]})`;
};

/** Informa quem processa os pedidos de análise da equipe. */
export function OfficeAiCard() {
  const offered = useAiAnalysisOffered();
  const q = useQuery({ queryKey: ['office', 'ai-analysis'], enabled: offered, queryFn: ({ signal }) => api.get<OfficeAiSettings>('/office/ai-analysis', undefined, { signal }) });
  if (!offered) return null;
  return (
    <Card title="Análise com IA">
      {q.isError ? <ErrorCard error={q.error} onRetry={() => q.refetch()} /> : !q.data ? <Skeleton count={2} /> : (
        <p className="m-0 text-sm text-muted-foreground">
          Incluída no plano. Ao pedir uma análise, os dados são enviados para {providerText(q.data.providers)}. Confira o resultado antes de usá-lo.
        </p>
      )}
    </Card>
  );
}
