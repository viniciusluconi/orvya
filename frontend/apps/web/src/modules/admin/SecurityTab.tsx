import { Tooltip, COLUMN_WIDTH } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon, Badge, Button, Card, DescriptionList, EmptyState, Sub, Table, useConfirm, useToast } from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { dateTime, relative } from '@/lib/format';
import { describeUserAgent } from '@/modules/profile/ua';

interface OfficeSession {
  id: string;
  userId: string;
  userName: string;
  email: string;
  ip: string | null;
  userAgent: string | null;
  createdAt: string;
  lastSeenAt: string;
  current: boolean;
}

/** Admin › Segurança: política de sessão e sessões ativas dos membros (substitui o 2FA do original — fora do escopo). */
export default function SecurityTab() {
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['office', 'security', 'sessions'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<OfficeSession[]>('/office/security/sessions', undefined, { signal }) });
  const logoutAll = useMutation({
    mutationFn: () => api.post<{ revoked: number }>('/office/security/logout-all'),
    onMutate: () => toast.loading('Encerrando as sessões do escritório…'),
    onSuccess: (r, _v, id) => {
      toast.success(`${r.revoked} sessão(ões) encerrada(s). Os usuários precisarão entrar novamente.`, { id });
      qc.invalidateQueries({ queryKey: ['office', 'security'] });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const rows = q.data ?? [];
  const users = new Set(rows.map((r) => r.userId)).size;
  return (
    <>
      <Card title="Política de sessão">
        <DescriptionList
          upper
          items={[
            ['Expiração por inatividade', '12 horas'],
            ['Duração máxima', '24 horas (30 dias com "Manter conectado")'],
            ['Senha', 'Mínimo de 6 caracteres'],
            ['Bloqueio de acesso', 'Progressivo, após 5 tentativas inválidas'],
          ]}
        />
      </Card>
      <Card
        title="Sessões ativas no escritório"
        meta={q.data ? `${rows.length} sessão(ões) de ${users} usuário(s)` : undefined}
        action={
          <Button
            variant="destructive"
            size="sm"
            icon={<Icon name="sign-out" />}
            // A lista só mostra as sessões abertas neste escritório, mas a ação também encerra as dos membros paradas em
            // outro escritório (voltariam pela troca de escritório): não depende de haver outra sessão na lista.
            disabled={!q.data}
            loading={logoutAll.isPending}
            onClick={async () => {
              if (await confirm({ title: 'Encerrar todas as sessões', message: 'Todos os usuários do escritório (exceto você nesta sessão) serão desconectados e precisarão entrar novamente.', confirmLabel: 'Encerrar todas', danger: true }))
                logoutAll.mutate();
            }}
          >
            Encerrar todas as sessões
          </Button>
        }
      >
        <Table<OfficeSession>
          caption="Sessões ativas"
          rows={rows}
          loading={q.isLoading} error={q.isError ? <ErrorCard error={q.error} onRetry={() => q.refetch()} /> : undefined}
          rowKey={(r) => r.id}
          columns={[
            { key: 'user', header: 'Usuário', width: COLUMN_WIDTH.primary, render: (r) => <div><div><span className="font-semibold">{r.userName}</span> {r.current && <Badge tone="success">Você</Badge>}</div><Sub>{r.email}</Sub></div> },
            { key: 'device', header: 'Dispositivo', render: (r) => describeUserAgent(r.userAgent) },
            { key: 'ip', header: 'IP', width: COLUMN_WIDTH.code, render: (r) => r.ip ?? '—' },
            { key: 'last', header: 'Último acesso', width: COLUMN_WIDTH.dateTime, render: (r) => <Tooltip content={dateTime(r.lastSeenAt)}><span>{relative(r.lastSeenAt)}</span></Tooltip> },
            { key: 'created', header: 'Início', width: COLUMN_WIDTH.dateTime, render: (r) => dateTime(r.createdAt) },
          ]}
          empty={<EmptyState compact illustration="devices" title="Nenhuma sessão ativa" />}
        />
      </Card>
    </>
  );
}
