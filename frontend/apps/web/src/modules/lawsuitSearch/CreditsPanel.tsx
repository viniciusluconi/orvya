import { Link } from 'react-router-dom';
import { Badge, Card, ProgressBar, Skeleton } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { useMonitorCredits } from './api';

/** Vagas de monitoramento do escritório (CNJs distintos acompanhados). Pesquisar não consome vagas. */
export function CreditsPanel() {
  const q = useMonitorCredits();
  const credits = q.data;
  return (
    <aside aria-label="Vagas de monitoramento" className="min-w-0">
      <Card title="Vagas de monitoramento" compact>
        {q.isError ? (
          <ErrorCard error={q.error} onRetry={() => q.refetch()} />
        ) : q.isLoading || !credits ? (
          <Skeleton count={2} />
        ) : (
          <div className="flex flex-col gap-3 text-sm">
            {/* Só o saldo é anunciado ao mudar; o restante do cartão é lido na navegação normal. O título já diz que
                são vagas de monitoramento. */}
            <Badge asChild wrap tone="info" className="text-center">
              <strong role="status">
                {credits.remaining.toLocaleString('pt-BR')}{' '}
                {credits.remaining === 1 ? 'vaga livre' : 'vagas livres'}
              </strong>
            </Badge>
            <ProgressBar
              label="Vagas de monitoramento em uso"
              value={credits.limit ? (credits.active / credits.limit) * 100 : 100}
              tone={credits.remaining === 0 ? 'warning' : 'primary'}
            />
            <span className="text-muted-foreground">
              {credits.active.toLocaleString('pt-BR')} de {credits.limit.toLocaleString('pt-BR')} processos
              monitorados
              {credits.suspended ? `; ${credits.suspended.toLocaleString('pt-BR')} suspensos` : ''}. Pesquisar
              não consome vagas.
            </span>
            <Link to="/app/plan" className="inline-link w-fit">
              Ampliar vagas no plano
            </Link>
            {(credits.provider === 'mock' || credits.sandbox) && (
              <span className="text-muted-foreground">
                Ambiente de demonstração: os resultados são fictícios.
              </span>
            )}
          </div>
        )}
      </Card>
    </aside>
  );
}
