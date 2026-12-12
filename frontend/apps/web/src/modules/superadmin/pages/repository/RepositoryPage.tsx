import { useQuery } from '@tanstack/react-query';
import { Icon, PageHeader, Skeleton, Tabs } from '@orvya/ui';
import { api } from '@/lib/api';
import { useMe } from '@/lib/auth';
import NotFoundPage from '@/pages/NotFoundPage';
import { ErrorCard, useSaPerms } from '../../ui';
import { useUrlTab } from '../../kit';
import type { GitHubConfig } from '../integrations/types';
import { GitHubPanel } from '../integrations/GitHubPanel';
import { GitOperations } from './git';

const TABS = ['changes', 'github'] as const;
type Tab = (typeof TABS)[number];

/**
 * Repositório, em abas como Configurações: Alterações (estado, commit e envio) e Conexão com o GitHub (token, teste e
 * liga/desliga). As alterações no código local da instalação, com o commit e o envio ao GitHub, e a conexão com o
 * GitHub. Tudo aqui é ação explícita de quem tem escrita na área Operação. Só existe onde o servidor publica
 * `features.gitPanel` (desenvolvimento).
 */
export default function RepositoryPage() {
  return useMe().features?.gitPanel === true ? <RepositoryContent /> : <NotFoundPage />;
}

function RepositoryContent() {
  const perms = useSaPerms();
  const [tab, setTab] = useUrlTab<Tab>(TABS, 'changes');
  const q = useQuery({
    queryKey: ['sa', 'integrations', 'github'],
    queryFn: ({ signal }) => api.get<GitHubConfig>('/superadmin/integrations/github', undefined, { signal }),
  });
  return (
    <>
      <PageHeader title="Repositório" subtitle="Alterações no código, commit e envio ao GitHub." />
      <Tabs<Tab>
        ariaLabel="Seções do repositório"
        className="mb-5"
        value={tab}
        onChange={setTab}
        items={[
          {
            key: 'changes',
            label: 'Alterações',
            icon: <Icon name="code-merge" />,
            count: q.data?.repository?.pending || undefined,
          },
          { key: 'github', label: 'Conexão com o GitHub', icon: <Icon name="plug" /> },
        ]}
      />
      {q.isError ? (
        <ErrorCard error={q.error} onRetry={q.refetch} />
      ) : !q.data ? (
        <Skeleton count={6} height={22} />
      ) : tab === 'changes' ? (
        <GitOperations
          config={q.data}
          title="Alterações no código"
          summary
          canOperate={perms.canWrite && perms.canOperations}
        />
      ) : (
        <GitHubPanel config={q.data} />
      )}
    </>
  );
}
