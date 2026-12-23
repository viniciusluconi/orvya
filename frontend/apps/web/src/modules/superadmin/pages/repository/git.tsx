import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Banner, Button, Card, Field, Icon, IconButton, Textarea, useConfirm, useToast } from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { repositoryPath } from '../../paths';
import { executorTaskText } from '../integrations/executor';
import type { AdminTask, GitHubConfig } from '../integrations/types';

type GitTaskKind = 'git.status' | 'git.message' | 'git.commit' | 'git.push' | 'git.pull';

const GIT_TASK_LOADING: Record<GitTaskKind, string> = {
  'git.status': 'Consultando o repositório…',
  'git.message': 'Escrevendo a mensagem do commit…',
  'git.commit': 'Criando commit…',
  'git.push': 'Enviando ao GitHub…',
  'git.pull': 'Trazendo as alterações do GitHub…',
};

/**
 * Acompanha uma tarefa do executor (estado do repositório, commit ou envio) até o desfecho. `quiet` (leitura automática
 * do estado ao abrir) não mostra avisos, só atualiza a tela. `onText` recebe a mensagem de commit escrita pela IA.
 */
function useGitTask(onSettled: () => void, onText: (text: string) => void) {
  const toast = useToast();
  const [taskId, setTaskId] = useState<string | null>(null);
  const [toastId, setToastId] = useState<string | number | null>(null);
  const quiet = useRef(false);
  const task = useQuery({
    queryKey: ['sa', 'integrations', 'github', 'task', taskId],
    queryFn: ({ signal }) =>
      api.get<AdminTask<{ message?: string; text?: string; commits?: { sha: string; message: string }[] }>>(
        `/superadmin/integrations/github/tasks/${taskId}`,
        undefined,
        { signal },
      ),
    enabled: !!taskId,
    refetchInterval: (query) =>
      ['QUEUED', 'RUNNING'].includes(query.state.data?.status ?? 'QUEUED') ? 2000 : false,
  });
  useEffect(() => {
    const t = task.data;
    if (!t || !taskId || ['QUEUED', 'RUNNING'].includes(t.status)) return;
    if (!quiet.current) {
      if (t.status === 'DONE')
        toast.success(
          t.result?.message ?? 'Operação concluída.',
          toastId !== null ? { id: toastId } : undefined,
        );
      else toast.error(t.error ?? 'A operação falhou.', toastId !== null ? { id: toastId } : undefined);
    }
    if (t.status === 'DONE' && t.kind === 'git.message' && t.result?.text) onText(t.result.text);
    setTaskId(null);
    onSettled();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task.data?.status]);
  const start = useMutation({
    mutationFn: (body: { kind: GitTaskKind; message?: string }) =>
      api.post<AdminTask>('/superadmin/integrations/github/tasks', body),
    onMutate: (body) => {
      if (quiet.current) return undefined;
      const id = toast.loading(GIT_TASK_LOADING[body.kind]);
      setToastId(id);
      return id;
    },
    onSuccess: (t) => setTaskId(t.id),
    onError: (e, _v, id) => {
      if (!quiet.current) toast.error(errorMessage(e), { id });
    },
  });
  const run = (body: { kind: GitTaskKind; message?: string }, options: { quiet?: boolean } = {}) => {
    quiet.current = !!options.quiet;
    start.mutate(body);
  };
  return { run, busy: start.isPending || !!taskId };
}

/** Por que commit, envio e pull estão indisponíveis, em uma frase (ou nulo quando podem ser usados). */
function gitBlocker(c: GitHubConfig): string | null {
  if (!c.executor.available)
    return 'O executor do repositório não está em execução: suba o serviço reviewer (docker compose --profile review up -d) para ler o repositório, commitar e enviar.';
  if (!c.enabled)
    return 'A integração com o GitHub está desligada em Super Admin › Repositório › Conexão com o GitHub.';
  if (!c.repository) return 'Estado do repositório ainda não consultado. Use “Atualizar estado”.';
  return null;
}

export function GitOperations({
  config: c,
  title = 'Repositório',
  summary = false,
  canOperate = true,
  pull = false,
}: {
  config: GitHubConfig;
  title?: string;
  summary?: boolean;
  canOperate?: boolean;
  pull?: boolean;
}) {
  const confirm = useConfirm();
  const qc = useQueryClient();
  const [message, setMessage] = useState('');
  const git = useGitTask(() => {
    void qc.invalidateQueries({ queryKey: ['sa', 'integrations'] });
  }, setMessage);
  const repo = c.repository;
  const blocker = gitBlocker(c);
  const stale = !repo || Date.now() - new Date(repo.checkedAt).getTime() > 10 * 60_000;
  // Com uma operação já em andamento no executor, espera ela terminar em vez de enfileirar outra leitura.
  const autoRefresh = c.executor.available && !c.executor.task && stale;
  const refreshed = useRef(false);
  const messageId = useId();
  useEffect(() => {
    if (!autoRefresh || refreshed.current) return;
    refreshed.current = true;
    git.run({ kind: 'git.status' }, { quiet: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoRefresh]);
  const synced = !!repo && !repo.error && repo.pending === 0 && repo.ahead === 0 && repo.behind === 0;
  return (
    <Card
      title={title}
      action={
        <Button
          size="sm"
          variant="outline"
          loading={git.busy}
          disabled={!c.executor.available}
          onClick={() => git.run({ kind: 'git.status' })}
        >
          Atualizar estado
        </Button>
      }
    >
      <div className="space-y-4">
        {c.executor.task && (
          <p role="status" className="m-0 text-sm text-muted-foreground">
            Executor ocupado: {executorTaskText(c.executor.task)}. Novas operações esperam ela terminar.
          </p>
        )}
        {summary &&
          (repo ? (
            <div className="text-sm">
              <p className="m-0 [overflow-wrap:anywhere]">
                Branch <strong>{repo.branch ?? '—'}</strong> · último commit{' '}
                <code className="text-xs">{repo.head ?? '—'}</code>
                {repo.remoteUrl && <span className="text-muted-foreground"> · {repo.remoteUrl}</span>}
              </p>
              <p className="m-0 text-muted-foreground">
                <span className={repo.pending ? 'text-warning' : undefined}>
                  {repo.pending
                    ? `${repo.pending} alteração(ões) sem commit`
                    : 'Nenhuma alteração sem commit'}
                </span>
                {' · '}
                {repo.ahead === null ? 'sem comparação com o GitHub' : `${repo.ahead} commit(s) a enviar`}
                {!!repo.behind && (
                  <>
                    {' '}
                    · <span className="text-warning">{repo.behind} commit(s) do GitHub a integrar</span>
                  </>
                )}
                {synced && (
                  <>
                    {' '}
                    · <span className="text-success">sincronizado com o GitHub</span>
                  </>
                )}
                {' · '}consultado em {dateTime(repo.checkedAt)}
              </p>
              {repo.files.length > 0 && (
                <details className="mt-1">
                  <summary className="cursor-pointer text-xs text-primary-text">
                    Arquivos pendentes ({repo.pending})
                  </summary>
                  <ul className="mt-1 mb-0 max-h-40 list-none overflow-auto rounded-lg bg-muted p-2 font-mono text-xs">
                    {repo.files.map((f) => (
                      <li key={f}>{f}</li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          ) : (
            <p className="m-0 text-sm text-muted-foreground">Estado ainda não consultado.</p>
          ))}
        {repo?.problem && <Banner tone="warning">{repo.problem}</Banner>}
        {canOperate && (
          <section aria-label="Commit e envio" className="space-y-4 border-t border-border pt-4">
            <h3 className="m-0 text-sm font-semibold">Commit e envio</h3>
            <Field
              label="Mensagem do commit"
              htmlFor={messageId}
              hint="Primeira linha: o resumo; as demais, o detalhe."
            >
              <div className="relative">
                <Textarea
                  id={messageId}
                  rows={3}
                  maxLength={2000}
                  value={message}
                  disabled={!!blocker}
                  className={c.commitMessageAi ? 'pr-11' : undefined}
                  onChange={(e) => setMessage(e.target.value)}
                />
                {c.commitMessageAi && (
                  <IconButton
                    label="Escrever a mensagem com IA"
                    variant="ghost"
                    size="icon-sm"
                    className="no-fill absolute! top-1 right-1 bg-transparent! text-secondary-foreground hover:bg-transparent! hover:text-foreground"
                    disabled={git.busy || !!blocker || !repo?.pending}
                    onClick={async () => {
                      if (
                        !message.trim() ||
                        (await confirm({
                          title: 'Trocar a mensagem?',
                          message: 'O texto escrito pela IA entra no lugar do que está no campo.',
                          confirmLabel: 'Trocar',
                        }))
                      )
                        git.run({ kind: 'git.message' });
                    }}
                  >
                    <Icon name="sparkles" aria-hidden />
                  </IconButton>
                )}
              </div>
            </Field>
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={git.busy || !!blocker || !repo?.pending || !message.trim()}
                onClick={async () => {
                  if (!repo) return;
                  if (
                    await confirm({
                      title: 'Criar commit das alterações pendentes?',
                      message: `${repo.pending} arquivo(s) entram no commit na branch ${repo.branch ?? 'atual'}. Nada é enviado ao GitHub nesta etapa.`,
                      confirmLabel: 'Criar commit',
                    })
                  )
                    git.run({ kind: 'git.commit', message: message.trim() });
                }}
              >
                Criar commit
              </Button>
              <Button
                variant="outline"
                disabled={git.busy || !!blocker || !!repo?.pending || !c.configured || synced}
                onClick={async () => {
                  if (!repo) return;
                  if (
                    await confirm({
                      title: 'Enviar ao GitHub?',
                      message: `Envia os commits da branch ${repo.branch ?? 'atual'} para o GitHub. Sem força: se o GitHub tiver commits novos, eles são integrados antes; com conflito, a operação é cancelada sem alterar nada.`,
                      confirmLabel: 'Enviar',
                    })
                  )
                    git.run({ kind: 'git.push' });
                }}
              >
                Enviar ao GitHub
              </Button>
              {pull && (
                <Button
                  variant="outline"
                  disabled={git.busy || !!blocker || !!repo?.pending || !c.configured}
                  onClick={async () => {
                    if (!repo) return;
                    const behind = repo.behind
                      ? `${repo.behind} commit(s) novo(s) no GitHub, na última consulta`
                      : 'Busca o GitHub e integra os commits novos, se houver';
                    if (
                      await confirm({
                        title: 'Trazer as alterações do GitHub?',
                        message: `${behind}, para a branch ${repo.branch ?? 'atual'} da instalação (git pull por merge, sem força). Nada é enviado ao GitHub. Com conflito, a operação é cancelada sem alterar nada e a resolução fica manual. A nova versão é construída com o código atualizado.`,
                        confirmLabel: 'Trazer do GitHub',
                      })
                    )
                      git.run({ kind: 'git.pull' });
                  }}
                >
                  Trazer do GitHub
                </Button>
              )}
            </div>
            {blocker ? (
              <p className="m-0 text-xs text-warning">{blocker}</p>
            ) : (
              !c.configured && (
                <p className="m-0 text-xs text-muted-foreground">
                  Para enviar ao GitHub, salve um token na aba Conexão com o GitHub
                  {pull && (
                    <>
                      {' '}
                      de <Link to={repositoryPath('github')}>Super Admin › Repositório</Link>
                    </>
                  )}
                  .
                </p>
              )
            )}
          </section>
        )}
      </div>
    </Card>
  );
}
