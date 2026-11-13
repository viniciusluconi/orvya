import { useQuery } from '@tanstack/react-query';
import { Skeleton } from '@orvya/ui';
import { api } from '@/lib/api';
import { ErrorCard, useSaPerms } from '../../ui';
import type { GitHubConfig } from '../integrations/types';
import { GitOperations } from './git';

/** Configuração do GitHub com o estado do repositório (o mesmo dado da integração), para a aba e o contador de alterações. */
export function useRepository(enabled = true) {
  return useQuery({ queryKey: ['sa', 'integrations', 'github'], queryFn: ({ signal }) => api.get<GitHubConfig>('/superadmin/integrations/github', undefined, { signal }), enabled });
}

/**
 * Repositório: as alterações que as revisões deixaram no código local, com o commit e o envio ao GitHub. As revisões
 * nunca commitam nem enviam nada; tudo aqui é ação explícita de quem tem escrita na área Operação.
 */
export function RepositoryTab() {
  const perms = useSaPerms();
  const q = useRepository();
  if (q.isError) return <ErrorCard error={q.error} onRetry={q.refetch} />;
  if (!q.data) return <Skeleton count={6} height={22} />;
  return <GitOperations config={q.data} title="Alterações no código" summary canOperate={perms.canWrite && perms.canOperations} />;
}
