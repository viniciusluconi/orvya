import { useEffect, useId, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Banner, Button, Checkbox, Field, PasswordInput, Skeleton, Textarea, useConfirm, useToast } from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { ErrorCard, useSaPerms } from '../../ui';
import { AdminCard, KeyValues } from '../../kit';
import { executorTaskText } from './executor';
import type { AdminTask, GitHubConfig } from './types';

type GitTaskKind = 'git.status' | 'git.commit' | 'git.push';

/**
 * Acompanha uma tarefa do executor (estado do repositório, commit ou envio) até o desfecho. `quiet` (leitura automática
 * do estado ao abrir) não mostra avisos, só atualiza a tela.
 */
export function useGitTask(onSettled: () => void) {
  const toast = useToast();
  const [taskId, setTaskId] = useState<string | null>(null);
  const [toastId, setToastId] = useState<string | number | null>(null);
  const quiet = useRef(false);
  const task = useQuery({
    queryKey: ['sa', 'integrations', 'github', 'task', taskId],
    queryFn: ({ signal }) => api.get<AdminTask<{ message?: string; commits?: { sha: string; message: string }[] }>>(`/superadmin/integrations/github/tasks/${taskId}`, undefined, { signal }),
    enabled: !!taskId,
    refetchInterval: (query) => (['QUEUED', 'RUNNING'].includes(query.state.data?.status ?? 'QUEUED') ? 2000 : false),
  });
  useEffect(() => {
    const t = task.data;
    if (!t || !taskId || ['QUEUED', 'RUNNING'].includes(t.status)) return;
    if (!quiet.current) {
      if (t.status === 'DONE') toast.success(t.result?.message ?? 'Operação concluída.', toastId !== null ? { id: toastId } : undefined);
      else toast.error(t.error ?? 'A operação falhou.', toastId !== null ? { id: toastId } : undefined);
    }
    setTaskId(null);
    onSettled();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task.data?.status]);
  const start = useMutation({
    mutationFn: (body: { kind: GitTaskKind; message?: string; useAi?: boolean }) => api.post<AdminTask>('/superadmin/integrations/github/tasks', body),
    onMutate: (body) => {
      if (quiet.current) return undefined;
      const id = toast.loading(body.kind === 'git.status' ? 'Consultando o repositório…' : body.kind === 'git.commit' ? 'Criando commit…' : 'Enviando ao GitHub…');
      setToastId(id);
      return id;
    },
    onSuccess: (t) => setTaskId(t.id),
    onError: (e, _v, id) => { if (!quiet.current) toast.error(errorMessage(e), { id }); },
  });
  const run = (body: { kind: GitTaskKind; message?: string; useAi?: boolean }, options: { quiet?: boolean } = {}) => {
    quiet.current = !!options.quiet;
    start.mutate(body);
  };
  return { run, busy: start.isPending || !!taskId };
}

/**
 * GitHub para as operações administrativas do repositório: conexão (token), estado do repositório local e, só por
 * ação explícita, commit e envio. As revisões por IA nunca commitam nem enviam nada.
 */
export function GitHubPanel() {
  const perms = useSaPerms();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['sa', 'integrations', 'github'], queryFn: ({ signal }) => api.get<GitHubConfig>('/superadmin/integrations/github', undefined, { signal }) });
  const [token, setToken] = useState('');
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['sa', 'integrations'] }); };
  const git = useGitTask(refresh);
  const save = useMutation({
    mutationFn: () => api.put('/superadmin/integrations/github', { token }),
    onMutate: () => toast.loading('Salvando o token…'),
    onSuccess: (_r, _v, id) => { toast.success('Token salvo. Teste a conexão para conferir o acesso ao repositório.', { id }); setToken(''); refresh(); },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const remove = useMutation({
    mutationFn: () => api.del('/superadmin/integrations/github'),
    onMutate: () => toast.loading('Removendo o token…'),
    onSuccess: (_r, _v, id) => { toast.success('Token removido do painel.', { id }); refresh(); },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  if (q.isError) return <ErrorCard error={q.error} onRetry={q.refetch} />;
  const c = q.data;
  if (!c) return <Skeleton count={6} height={22} />;
  const repo = c.repository;
  const ro = !perms.canWrite;
  const fromEnv = c.tokenSource === 'env';
  return (
    <div className="space-y-6">
      <AdminCard title="Conexão">
        <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); if (!ro && token) save.mutate(); }}>
          <Field label="Token de acesso" htmlFor="gh-token" hint={fromEnv ? 'Definido no servidor (GITHUB_TOKEN).' : c.tokenMasked ? `Atual: ${c.tokenMasked}. Token de granularidade fina com Contents: leitura e escrita no repositório.` : 'Token de granularidade fina com Contents: leitura e escrita no repositório.'}>
            <PasswordInput id="gh-token" autoComplete="off" value={token} disabled={ro || fromEnv} onChange={(e) => setToken(e.target.value)} placeholder={c.tokenMasked ?? 'github_pat_…'} />
          </Field>
          {!ro && !fromEnv && (
            <div className="flex flex-wrap gap-2">
              <Button type="submit" loading={save.isPending} disabled={!token}>Salvar token</Button>
              {c.tokenMasked && <Button variant="ghost" disabled={remove.isPending} onClick={async () => { if (await confirm({ title: 'Remover o token do GitHub?', message: 'O envio ao GitHub fica indisponível até um novo token ser salvo.', confirmLabel: 'Remover', danger: true })) remove.mutate(); }}>Remover token</Button>}
            </div>
          )}
        </form>
      </AdminCard>
      <AdminCard title="Repositório" flush actions={<Button size="sm" variant="outline" loading={git.busy} onClick={() => git.run({ kind: 'git.status' })}>Atualizar estado</Button>}>
        {!repo ? <p className="m-0 px-5 py-4 text-sm text-muted-foreground">Estado ainda não consultado. Use “Atualizar estado” (o executor de revisões lê o repositório local).</p> : (
          <>
            {repo.problem && <div className="px-5 pt-4"><Banner tone="warning">{repo.problem}</Banner></div>}
            <KeyValues divided items={[
              ['Branch', repo.branch ?? '—'],
              ['Origem', repo.remoteUrl ?? '—'],
              ['Último commit', repo.head ?? '—'],
              ['Alterações pendentes', repo.pending.toLocaleString('pt-BR')],
              ['À frente / atrás do GitHub', repo.ahead === null ? '—' : `${repo.ahead} / ${repo.behind}`],
              ['Consultado em', dateTime(repo.checkedAt)],
            ]} />
            {repo.files.length > 0 && (
              <details className="border-t border-border px-5 py-3 text-sm">
                <summary>Arquivos pendentes ({repo.pending})</summary>
                <ul className="mt-2 mb-0 max-h-56 list-none overflow-auto p-0 font-mono text-xs">{repo.files.map((f) => <li key={f}>{f}</li>)}</ul>
              </details>
            )}
          </>
        )}
      </AdminCard>
      {perms.canWrite && perms.canOperations && <GitOperations config={c} />}
    </div>
  );
}

/** Por que commit e envio estão indisponíveis, em uma frase (ou nulo quando podem ser usados). */
function gitBlocker(c: GitHubConfig): string | null {
  if (!c.executor.available) return 'O executor de revisões não está em execução: suba o serviço reviewer (docker compose --profile review up -d) para ler o repositório, commitar e enviar.';
  if (!c.enabled) return 'A integração com o GitHub está desligada em Integrações › GitHub.';
  if (!c.repository) return 'Estado do repositório ainda não consultado. Use “Atualizar estado”.';
  return null;
}

/**
 * Commit e envio ao GitHub, sempre por ação explícita (Integrações › GitHub e troca de versão). Fica sempre visível
 * para quem pode operar; quando algo impede a operação, os botões ficam desligados com o motivo ao lado.
 */
export function GitOperations({ config: c, title = 'Operações', summary = false, onSettled }: { config: GitHubConfig; title?: string; summary?: boolean; onSettled?: () => void }) {
  const confirm = useConfirm();
  const qc = useQueryClient();
  const [message, setMessage] = useState('');
  const [useAi, setUseAi] = useState(false);
  const git = useGitTask(() => { void qc.invalidateQueries({ queryKey: ['sa', 'integrations'] }); onSettled?.(); });
  const repo = c.repository;
  const blocker = gitBlocker(c);
  // Estado antigo (ou nunca lido) com o executor no ar: lê de novo uma vez ao abrir.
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
    <AdminCard title={title} actions={<Button size="sm" variant="outline" loading={git.busy} disabled={!c.executor.available} onClick={() => git.run({ kind: 'git.status' })}>Atualizar estado</Button>}>
      <div className="space-y-4">
        {c.executor.task && <p role="status" className="m-0 text-sm text-muted-foreground">Executor ocupado: {executorTaskText(c.executor.task)}. Novas operações esperam ela terminar.</p>}
        {summary && repo && (
          <div className="text-sm">
            <p className="m-0">
              Branch <strong>{repo.branch ?? '—'}</strong> · último commit <code className="text-xs">{repo.head ?? '—'}</code>
            </p>
            <p className="m-0 text-muted-foreground">
              <span className={repo.pending ? 'font-medium text-warning' : undefined}>{repo.pending ? `${repo.pending} alteração(ões) sem commit` : 'Nenhuma alteração sem commit'}</span>
              {' · '}{repo.ahead === null ? 'sem comparação com o GitHub' : `${repo.ahead} commit(s) a enviar`}
              {!!repo.behind && <> · <span className="font-medium text-warning">{repo.behind} commit(s) do GitHub a integrar</span></>}
              {synced && <> · <span className="text-success">sincronizado com o GitHub</span></>}
            </p>
            {repo.files.length > 0 && (
              <details className="mt-1">
                <summary className="cursor-pointer text-xs text-primary-text">Arquivos pendentes ({repo.pending})</summary>
                <ul className="mt-1 mb-0 max-h-40 list-none overflow-auto rounded-md bg-muted p-2 font-mono text-xs">{repo.files.map((f) => <li key={f}>{f}</li>)}</ul>
              </details>
            )}
          </div>
        )}
        {repo?.problem && <Banner tone="warning">{repo.problem}</Banner>}
        <Field label="Mensagem do commit" htmlFor={messageId} hint="Sem mensagem, o commit agrupa as alterações por assunto com a IA (precisa da Anthropic configurada).">
          <Textarea id={messageId} rows={3} maxLength={2000} value={message} disabled={!!blocker} onChange={(e) => setMessage(e.target.value)} />
        </Field>
        <Checkbox label="Agrupar as alterações em commits por assunto com a IA" checked={useAi || !message} disabled={!message || !!blocker} onCheckedChange={(checked) => setUseAi(checked === true)} />
        <div className="flex flex-wrap gap-2">
          <Button disabled={git.busy || !!blocker || !repo?.pending} onClick={async () => {
            if (!repo) return;
            if (await confirm({ title: 'Criar commit das alterações pendentes?', message: `${repo.pending} arquivo(s) entram no commit na branch ${repo.branch ?? 'atual'}. Nada é enviado ao GitHub nesta etapa.`, confirmLabel: 'Criar commit' })) git.run({ kind: 'git.commit', message: message || undefined, useAi: !message || useAi });
          }}>Criar commit</Button>
          <Button variant="outline" disabled={git.busy || !!blocker || !!repo?.pending || !c.configured || synced} onClick={async () => {
            if (!repo) return;
            if (await confirm({ title: 'Enviar ao GitHub?', message: `Envia os commits da branch ${repo.branch ?? 'atual'} para o GitHub. Sem força: se o GitHub tiver commits novos, eles são integrados antes, e qualquer conflito sem solução segura cancela a operação.`, confirmLabel: 'Enviar' })) git.run({ kind: 'git.push' });
          }}>Enviar ao GitHub</Button>
        </div>
        {blocker
          ? <p className="m-0 text-xs text-warning">{blocker}</p>
          : !c.configured && <p className="m-0 text-xs text-muted-foreground">Para enviar ao GitHub, salve um token em Integrações › GitHub.</p>}
        <p className="m-0 text-xs text-muted-foreground">Cada operação fica registrada em Atividades. Não há envio forçado, rebase nem publicação em produção.</p>
      </div>
    </AdminCard>
  );
}
