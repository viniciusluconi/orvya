import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Card, DescriptionList, Disclosure, Skeleton } from '@orvya/ui';
import { api } from '@/lib/api';
import { date } from '@/lib/format';
import { ErrorCard, useSaPerms } from '../../ui';

const COURT_STATUS: Record<string, string> = { WORKING: 'Funcionando', UNSTABLE: 'Precisa de atenção', ERROR: 'Precisa de atenção', DISABLED: 'Desativado', UNVERIFIED: 'Não verificado' };

/** Resumo das consultas judiciais e índices, sem credenciais. */
export function AvailabilitySummary() {
  const perms = useSaPerms();
  const courts = useQuery({ queryKey: ['sa', 'integration-availability'], queryFn: () => api.get<{ sources: { name: string; status: string }[]; courts: { name: string; status: string; message?: string }[] }>('/superadmin/api-buscas/availability') });
  const indices = useQuery({ queryKey: ['sa', 'indices-availability'], queryFn: () => api.get<{ label: string; coveredThrough: string | null }[]>('/superadmin/calculation-indices/availability') });
  return (
    <div className="stack">
      <Card title="Consultas judiciais" meta="Disponibilidade por fonte e tribunal; nenhuma credencial é mostrada neste resumo.">
        {courts.isError ? <ErrorCard error={courts.error} onRetry={courts.refetch} /> : !courts.data ? <Skeleton count={4} /> : (
          <div className="stack-sm">
            <DescriptionList items={courts.data.sources.map((s): [string, string] => [s.name, s.status])} />
            <Disclosure title="Disponibilidade dos tribunais">
              <DescriptionList items={courts.data.courts.map((c): [string, string] => [c.name, `${COURT_STATUS[c.status] ?? 'Não verificado'}${c.message ? ` — ${c.message}` : ''}`])} />
            </Disclosure>
          </div>
        )}
        {perms.canOperations && <Link to="/superadmin/integrations/courts">Configuração técnica das consultas</Link>}
      </Card>
      <Card title="Índices dos cálculos">
        {indices.isError ? <ErrorCard error={indices.error} onRetry={indices.refetch} /> : !indices.data ? <Skeleton /> : (
          <Disclosure title={`${indices.data.length} índices disponíveis — ver cobertura`}>
            <DescriptionList items={indices.data.map((i): [string, string] => [i.label, i.coveredThrough ? `Cobertura até ${date(i.coveredThrough)}` : 'Atualização pendente'])} />
          </Disclosure>
        )}
        {perms.canOperations && <Link to="/superadmin/integrations/indices">Configurar índices</Link>}
      </Card>
    </div>
  );
}
