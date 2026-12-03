import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { BackLink, Badge, Button, EmptyState, Icon, PageHeader, Skeleton, Table } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { api } from '@/lib/api';
import { useMe } from '@/lib/auth';
import NotFoundPage from '@/pages/NotFoundPage';
import { supportInboxesPath, supportPath, whatsappPath } from '../../../paths';
import { useSaPerms } from '../../../ui';
import { channelIcon } from '../ConversationList';
import type { SupportInboxSummary } from '../types';

/**
 * Super Admin › Atendimento › Caixas de entrada (como as do Chatwoot): a do WhatsApp da plataforma e as de website, cada
 * uma com um widget que pode ir para vários sites e apps. As conversas de todas caem na mesma lista do Atendimento.
 */
export default function InboxesRoute() {
  const me = useMe();
  const { canClients } = useSaPerms();
  if (me.features?.support !== true || !canClients) return <NotFoundPage />;
  return <InboxesPage />;
}

function InboxesPage() {
  const perms = useSaPerms();
  const navigate = useNavigate();
  const list = useQuery({
    queryKey: ['sa', 'support', 'inboxes'],
    queryFn: ({ signal }) => api.get<{ inboxes: SupportInboxSummary[] }>('/superadmin/support/inboxes', undefined, { signal }),
  });
  const rows = list.data?.inboxes ?? [];
  const open = (i: SupportInboxSummary) => (i.channel === 'WHATSAPP' ? navigate(whatsappPath()) : perms.canWrite && navigate(supportInboxesPath(i.id)));

  return (
    <>
      <PageHeader
        title="Caixas de entrada"
        subtitle="O WhatsApp e os widgets de site e app. As conversas de todas as caixas ficam juntas no Atendimento."
        back={<BackLink to={supportPath()} label="Atendimento" />}
        actions={perms.canWrite && <Button icon={<Icon name="plus" />} onClick={() => navigate(supportInboxesPath('new'))}>Nova caixa de website</Button>}
      />
      {list.isLoading && <Skeleton height={44} count={4} />}
      {list.isError && <ErrorCard title="Não foi possível carregar as caixas de entrada." error={list.error} onRetry={() => void list.refetch()} />}
      {list.data && (rows.length ? (
        <Table
          rows={rows}
          rowKey={(i) => i.id}
          onRowClick={open}
          columns={[
            {
              key: 'name',
              header: 'Caixa',
              render: (i) => (
                <span className="inline-flex items-center gap-2">
                  <span className="flex size-8 items-center justify-center rounded-md bg-muted" style={i.color ? { backgroundColor: i.color, color: 'white' } : undefined}><Icon name={channelIcon(i.channel)} size="sm" aria-hidden /></span>
                  <span className="font-medium">{i.name}</span>
                </span>
              ),
            },
            { key: 'channel', header: 'Canal', render: (i) => (i.channel === 'WHATSAPP' ? 'WhatsApp' : 'Website (widget)') },
            { key: 'open', header: 'Conversas abertas', align: 'right', render: (i) => (i.openConversations ?? 0).toLocaleString('pt-BR') },
            { key: 'captain', header: 'Captain', render: (i) => (i.captainAssistantId ? <Badge tone="info">Ligado</Badge> : <span className="text-muted-foreground">—</span>) },
            { key: 'state', header: 'Situação', render: (i) => (i.enabled ? <Badge tone="success">Ligada</Badge> : <Badge>Desligada</Badge>) },
          ]}
        />
      ) : <EmptyState title="Nenhuma caixa de entrada" />)}
    </>
  );
}
