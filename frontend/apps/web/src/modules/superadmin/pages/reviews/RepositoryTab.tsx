import { useQuery } from '@tanstack/react-query';
import { Skeleton } from '@orvya/ui';
import { api } from '@/lib/api';
import { ErrorCard, useSaPerms } from '../../ui';
import type { GitHubConfig } from '../integrations/types';
import { GitHubPanel } from '../integrations/GitHubPanel';
import { GitOperations } from './git';

/**
 * Repositório: as alterações que as revisões deixaram no código local, com o commit e o envio ao GitHub. As revisões
 * nunca commitam nem enviam nada; tudo aqui é ação explícita de quem tem escrita na área Operação.
 */
export function RepositoryTab() {
  const perms = useSaPerms();
  const q = useQuery({
    queryKey: ['sa', 'integrations', 'github'],
    queryFn: ({ signal }) => api.get<GitHubConfig>('/superadmin/integrations/github', undefined, { signal }),
  });
  if (q.isError) return <ErrorCard error={q.error} onRetry={q.refetch} />;
  if (!q.data) return <Skeleton count={6} height={22} />;
  return (
    <div className="space-y-6">
      <GitOperations config={q.data} title="Alterações no código" summary canOperate={perms.canWrite && perms.canOperations} />
      <GitHubPanel config={q.data} />
    </div>
  );
}
