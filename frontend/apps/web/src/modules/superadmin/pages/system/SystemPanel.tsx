import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Badge,
  Banner,
  Button,
  Card,
  CodeBlock,
  Dropdown,
  EmptyState,
  Skeleton,
  useConfirm,
  useToast,
  type BadgeTone,
} from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { ChevronDown } from '@orvya/ui/icons';
import { api, errorMessage } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { ErrorCard, useSaPerms } from '../../ui';
import { ReleaseDrawer } from './ReleaseDrawer';
import type { Release, ReleaseStatus, ReleaseStatusResponse, SystemPanelData } from './types';

export const RELEASE_TONE: Record<ReleaseStatus, BadgeTone> = {
  PENDING: 'info',
  RUNNING: 'warning',
  SUCCESS: 'success',
  FAILED: 'danger',
  CANCELED: 'neutral',
};

const LIMIT = 5;

function LogBox({ log, className }: { log: string; className?: string }) {
  return (
    <CodeBlock variant="terminal" label="Registro da troca de versão" className={cn('mt-2', className)}>
      {log}
    </CodeBlock>
  );
}

/**
 * Acompanha a troca de versão em andamento. Durante o redeploy a API fica fora do ar por instantes: a consulta segue
 * tentando e avisa que o aplicativo está reiniciando.
 */
function ActiveRelease({
  release,
  onFinished,
  onCancel,
  canWrite,
}: {
  release: Release;
  onFinished: () => void;
  onCancel: () => void;
  canWrite: boolean;
}) {
  const toast = useToast();
  const [offline, setOffline] = useState(false);
  const q = useQuery({
    queryKey: ['sa', 'system', 'release-status'],
    queryFn: async ({ signal }) => {
      try {
        const r = await api.get<ReleaseStatusResponse>('/superadmin/system/releases/status', undefined, {
          signal,
        });
        setOffline(false);
        return r;
      } catch (e) {
        setOffline(true);
        throw e;
      }
    },
    refetchInterval: 3000,
    retry: false,
  });
  const current = q.data?.active ?? (q.data ? null : release);
  const done = useRef(false);
  useEffect(() => {
    if (!q.data || q.data.active || done.current) return;
    done.current = true;
    toast.success(`Troca de versão encerrada. Versão em execução: ${q.data.version}.`);
    onFinished();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.data]);
  const r = current ?? release;
  return (
    <div className="rounded-md border border-primary-soft-border bg-primary-soft px-4 py-3 text-sm">
      <p className="m-0">
        <strong>
          {r.previousVersion ?? '—'} → {r.version}
        </strong>{' '}
        · {r.statusLabel}
        {offline && <span className="text-warning"> · aplicativo reiniciando, aguardando voltar…</span>}
        {r.status === 'PENDING' && canWrite && (
          <Button variant="link" size="inline" className="ml-2" onClick={onCancel}>
            Cancelar pedido
          </Button>
        )}
      </p>
      {r.log && <LogBox log={r.log} />}
    </div>
  );
}

/** Dados de `/superadmin/system`, compartilhados pelo cartão Sistema e pelos erros e versões (uma consulta só). */
function useSystemData() {
  return useQuery({
    queryKey: ['sa', 'system'],
    queryFn: ({ signal }) => api.get<SystemPanelData>('/superadmin/system', undefined, { signal }),
    refetchInterval: 60_000,
  });
}

function useRefreshSystem() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ['sa', 'system'] });
    void qc.invalidateQueries({ queryKey: ['sa', 'dashboard'] });
  };
}

/**
 * Cartão Sistema do Painel (área Operação): versão e ambiente, ações predefinidas (sem terminal) e troca de versão com
 * acompanhamento ao vivo. Fica na grade dos cartões do Painel, no lugar do antigo "Versão e manutenção".
 */
export function SystemCard() {
  const perms = useSaPerms();
  const toast = useToast();
  const confirm = useConfirm();
  const refresh = useRefreshSystem();
  const [releaseOpen, setReleaseOpen] = useState(false);
  const q = useSystemData();
  const canWrite = perms.canWrite;
  const action = useMutation({
    mutationFn: (key: string) => api.post<{ message: string }>(`/superadmin/system/actions/${key}`),
    onMutate: () => toast.loading('Executando…'),
    onSuccess: (r, _v, id) => {
      toast.success(r.message, { id });
      refresh();
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const cancel = useMutation({
    mutationFn: (id: string) => api.post(`/superadmin/system/releases/${id}/cancel`),
    onSuccess: () => {
      toast.success('Troca de versão cancelada.');
      refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (q.isError) return <ErrorCard error={q.error} onRetry={q.refetch} />;
  const d = q.data;
  if (!d) return <Skeleton height={220} />;
  const runAction = async (key: string, label: string) => {
    const messages: Record<string, string> = {
      'clear-cache':
        'Limpa os caches de configuração, rotas e visões e o cache da aplicação. As sessões e as filas não são afetadas.',
      'restart-workers': 'Os workers terminam as tarefas em andamento e reiniciam com o código atual.',
      'retry-failed': 'Todas as tarefas em segundo plano com falha voltam para a fila.',
    };
    if (await confirm({ title: `${label}?`, message: messages[key], confirmLabel: label }))
      action.mutate(key);
  };
  return (
    <>
      <Card
        title="Sistema"
        action={
          canWrite ? (
            <div className="flex flex-wrap items-center gap-2">
              <Dropdown
                align="end"
                items={d.actions.map((a) => ({
                  label: a.label,
                  onClick: () => void runAction(a.key, a.label),
                  disabled: action.isPending,
                }))}
                trigger={(props) => (
                  <Button size="sm" variant="outline" {...props}>
                    Ações <ChevronDown aria-hidden />
                  </Button>
                )}
              />
              <Button size="sm" disabled={!!d.active} onClick={() => setReleaseOpen(true)}>
                Alterar versão
              </Button>
            </div>
          ) : undefined
        }
        rows={[
          ['Versão em execução', <strong key="v">{d.version.current}</strong>],
          [
            'Commit',
            d.version.gitSha ? (
              <code key="c" className="text-xs">
                {d.version.gitSha}
              </code>
            ) : (
              '—'
            ),
          ],
          ['Ambiente', d.version.environment + (d.version.debug ? ' · depuração ligada' : '')],
          ['Laravel / PHP', `${d.version.laravel} / ${d.version.php}`],
        ]}
      >
        {!d.deployAgent && (
          <Banner tone="warning" title="Agente de troca de versão não instalado">
            No servidor, rode uma vez como root, na pasta da instalação:{' '}
            <code>sudo scripts/install-host-agents.sh</code>. Sem ele, os pedidos de versão ficam aguardando.
          </Banner>
        )}
        {d.active && (
          <ActiveRelease
            key={d.active.id}
            release={d.active}
            canWrite={canWrite}
            onFinished={refresh}
            onCancel={() => cancel.mutate(d.active!.id)}
          />
        )}
      </Card>
      {releaseOpen && (
        <ReleaseDrawer
          data={d}
          onClose={() => setReleaseOpen(false)}
          onRequested={() => {
            setReleaseOpen(false);
            refresh();
          }}
        />
      )}
    </>
  );
}

/** Últimos erros no Painel (área Operação), logo abaixo do cartão Serviços. */
export function SystemPanel() {
  const perms = useSaPerms();
  const toast = useToast();
  const confirm = useConfirm();
  const refresh = useRefreshSystem();
  const [allErrors, setAllErrors] = useState(false);
  const q = useSystemData();
  const canWrite = perms.canWrite;
  const clearErrors = useMutation({
    mutationFn: () => api.del('/superadmin/system/errors'),
    onSuccess: () => {
      toast.success('Lista de erros limpa.');
      refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (q.isError) return <ErrorCard error={q.error} onRetry={q.refetch} />;
  const d = q.data;
  if (!d) return <Skeleton height={220} />;
  const errors = allErrors ? d.errors : d.errors.slice(0, LIMIT);
  return (
    <div className="min-w-0">
      <Card
        title="Últimos erros"
        flush
        action={
          d.errors.length ? (
            <div className="flex items-center gap-4 text-sm">
              {d.errors.length > LIMIT && (
                <Button variant="link" size="sm" onClick={() => setAllErrors(!allErrors)}>
                  {allErrors ? 'Mostrar menos' : `Ver todos (${d.errors.length})`}
                </Button>
              )}
              {canWrite && (
                <Button
                  variant="link"
                  size="sm"
                  className="text-destructive"
                  onClick={async () => {
                    if (
                      await confirm({
                        title: 'Limpar a lista de erros?',
                        message: 'Os registros continuam na saída dos contêineres (docker compose logs).',
                        confirmLabel: 'Limpar',
                        danger: true,
                      })
                    )
                      clearErrors.mutate();
                  }}
                >
                  Limpar
                </Button>
              )}
            </div>
          ) : undefined
        }
      >
        {d.errors.length ? (
          <ul className="m-0 list-none divide-y divide-border p-0 text-xs">
            {errors.map((e, i) => (
              <li key={`${e.at}-${i}`} className="px-5 py-2.5">
                <span className="text-muted-foreground">{dateTime(e.at)}</span>{' '}
                <strong className="text-destructive">{e.level}</strong>{' '}
                <span className="break-words">{e.message}</span>
                {e.exception && (
                  <span className="block break-words text-muted-foreground">{e.exception}</span>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState compact illustration="alerts-ok" title="Nenhum erro registrado" />
        )}
      </Card>
    </div>
  );
}

/** Histórico de versões no Painel (área Operação), logo abaixo do cartão Sistema. */
export function ReleaseHistory() {
  const [allReleases, setAllReleases] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const q = useSystemData();
  if (q.isError) return <ErrorCard error={q.error} onRetry={q.refetch} />;
  const d = q.data;
  if (!d) return <Skeleton height={160} />;
  const releases = allReleases ? d.releases : d.releases.slice(0, LIMIT);
  return (
    <Card
      title="Histórico de versões"
      flush
      action={
        d.releases.length > LIMIT ? (
          <Button variant="link" size="sm" onClick={() => setAllReleases(!allReleases)}>
            {allReleases ? 'Mostrar menos' : `Ver todas (${d.releases.length})`}
          </Button>
        ) : undefined
      }
    >
      {d.releases.length ? (
        <ul className="m-0 list-none divide-y divide-border p-0 text-sm">
          {releases.map((r) => (
            <li key={r.id}>
              <button
                type="button"
                className="flex w-full flex-wrap items-center gap-2 px-5 py-2.5 text-left hover:bg-muted"
                aria-expanded={expanded === r.id}
                onClick={() => setExpanded(expanded === r.id ? null : r.id)}
              >
                <strong>{r.version}</strong>
                {r.previousVersion && (
                  <span className="text-xs text-muted-foreground">antes {r.previousVersion}</span>
                )}
                <Badge tone={RELEASE_TONE[r.status]}>{r.statusLabel}</Badge>
                <span className="ml-auto text-xs text-muted-foreground">
                  {dateTime(r.createdAt)}
                  {r.requestedBy ? ` · ${r.requestedBy}` : ''}
                </span>
                <ChevronDown
                  size="xs"
                  aria-hidden
                  className={`shrink-0 text-muted-foreground transition-transform ${expanded === r.id ? 'rotate-180' : ''}`}
                />
              </button>
              {expanded === r.id && (
                <div className="px-5 pb-3">
                  {r.notes && <p className="m-0 whitespace-pre-line [overflow-wrap:anywhere]">{r.notes}</p>}
                  {r.log && !(d.active && d.active.id === r.id) && (
                    <LogBox log={r.log} className="max-h-80" />
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState compact illustration="history" title="Nenhuma troca de versão registrada" />
      )}
    </Card>
  );
}
