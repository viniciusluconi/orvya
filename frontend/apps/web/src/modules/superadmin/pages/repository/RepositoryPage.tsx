import { useQuery } from '@tanstack/react-query';
import { PageHeader, Skeleton } from '@orvya/ui';
import { api } from '@/lib/api';
import { useMe } from '@/lib/auth';
import NotFoundPage from '@/pages/NotFoundPage';
import { ErrorCard, useSaPerms } from '../../ui';
import type { GitHubConfig } from '../integrations/types';
import { GitHubPanel } from '../integrations/GitHubPanel';
import { GitOperations } from './git';

/**
 * Repositório: as alterações no código local da instalação, com o commit e o envio ao GitHub, e a conexão com o
 * GitHub. Tudo aqui é ação explícita de quem tem escrita na área Operação. Só existe onde o servidor publica
 * `features.gitPanel` (desenvolvimento).
 */
export default function RepositoryPage() {
  return useMe().features?.gitPanel === true ? <RepositoryContent /> : <NotFoundPage />;
}

function RepositoryContent() {
  const perms = useSaPerms();
  const q = useQuery({
    queryKey: ['sa', 'integrations', 'github'],
    queryFn: ({ signal }) => api.get<GitHubConfig>('/superadmin/integrations/github', undefined, { signal }),
  });
  return (
    <>
      <PageHeader title="Repositório" subtitle="Alterações no código, commit e envio ao GitHub." />
      {q.isError ? <ErrorCard error={q.error} onRetry={q.refetch} />
        : !q.data ? <Skeleton count={6} height={22} />
          : (
            <div className="space-y-6">
              <GitOperations config={q.data} title="Alterações no código" summary canOperate={perms.canWrite && perms.canOperations} />
              <GitHubPanel config={q.data} />
            </div>
          )}
    </>
  );
}
