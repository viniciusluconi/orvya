import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Banner, Button, Checkbox, Field, PasswordInput, Skeleton, Textarea, useConfirm, useToast } from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { ErrorCard, useSaPerms } from '../../ui';
import { AdminCard, KeyValues } from '../../kit';
import type { AdminTask, GitHubConfig } from './types';

type GitTaskKind = 'git.status' | 'git.commit' | 'git.push';

/** Acompanha uma tarefa do executor (estado do repositório, commit ou envio) até o desfecho. */
function useGitTask(onSettled: () => void) {
  const toast = useToast();
  const [taskId, setTaskId] = useState<string | null>(null);
  const [toastId, setToastId] = useState<string | number | null>(null);
  const task = useQuery({
    queryKey: ['sa', 'integrations', 'github', 'task', taskId],
    queryFn: ({ signal }) => api.get<AdminTask<{ message?: string; commits?: { sha: string; message: string }[] }>>(`/superadmin/integrations/github/tasks/${taskId}`, undefined, { signal }),
    enabled: !!taskId,
    refetchInterval: (query) => (['QUEUED', 'RUNNING'].includes(query.state.data?.status ?? 'QUEUED') ? 2000 : false),
  });
  useEffect(() => {
    const t = task.data;
    if (!t || !taskId || ['QUEUED', 'RUNNING'].includes(t.status)) return;
    if (t.status === 'DONE') toast.success(t.result?.message ?? 'Operação concluída.', toastId !== null ? { id: toastId } : undefined);
    else toast.error(t.error ?? 'A operação falhou.', toastId !== null ? { id: toastId } : undefined);
    setTaskId(null);
    onSettled();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task.data?.status]);
  const start = useMutation({
    mutationFn: (body: { kind: GitTaskKind; message?: string; useAi?: boolean }) => api.post<AdminTask>('/superadmin/integrations/github/tasks', body),
    onMutate: (body) => { const id = toast.loading(body.kind === 'git.status' ? 'Consultando o repositório…' : body.kind === 'git.commit' ? 'Criando commit…' : 'Enviando ao GitHub…'); setToastId(id); return id; },
    onSuccess: (t) => setTaskId(t.id),
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  return { run: start.mutate, busy: start.isPending || !!taskId };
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
  const [message, setMessage] = useState('');
  const [useAi, setUseAi] = useState(false);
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
      {perms.canWrite && perms.canOperations && repo && (
        <AdminCard title="Operações">
          <div className="space-y-4">
            <Field label="Mensagem do commit" htmlFor="gh-message" hint="Sem mensagem, o commit agrupa as alterações por assunto com a IA (precisa da Anthropic configurada).">
              <Textarea id="gh-message" rows={3} maxLength={2000} value={message} onChange={(e) => setMessage(e.target.value)} />
            </Field>
            <Checkbox label="Agrupar as alterações em commits por assunto com a IA" checked={useAi || !message} disabled={!message} onCheckedChange={(checked) => setUseAi(checked === true)} />
            <div className="flex flex-wrap gap-2">
              <Button disabled={git.busy || !repo.pending} onClick={async () => {
                if (await confirm({ title: 'Criar commit das alterações pendentes?', message: `${repo.pending} arquivo(s) entram no commit na branch ${repo.branch ?? 'atual'}. Nada é enviado ao GitHub nesta etapa.`, confirmLabel: 'Criar commit' })) git.run({ kind: 'git.commit', message: message || undefined, useAi: !message || useAi });
              }}>Criar commit</Button>
              <Button variant="outline" disabled={git.busy || !!repo.pending || !c.configured} onClick={async () => {
                if (await confirm({ title: 'Enviar ao GitHub?', message: `Envia os commits da branch ${repo.branch ?? 'atual'} para o GitHub. Sem força: se o GitHub tiver commits novos, eles são integrados antes, e qualquer conflito sem solução segura cancela a operação.`, confirmLabel: 'Enviar' })) git.run({ kind: 'git.push' });
              }}>Enviar ao GitHub</Button>
            </div>
            <p className="m-0 text-xs text-muted-foreground">Cada operação fica registrada em Atividades. Não há envio forçado, rebase nem publicação em produção.</p>
          </div>
        </AdminCard>
      )}
    </div>
  );
}
