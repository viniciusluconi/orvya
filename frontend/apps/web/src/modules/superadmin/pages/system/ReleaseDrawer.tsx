import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Banner, Button, Field, FormModal, Skeleton, TextInput, Textarea, useToast } from '@orvya/ui';
import { ApiError, api, errorMessage } from '@/lib/api';
import { ErrorCard } from '@/components/ErrorCard';
import { GitOperations } from '../reviews/git';
import type { AdminTask, GitHubConfig } from '../integrations/types';
import type { Release, SystemPanelData } from './types';

function nextPatch(v: string): string {
  const p = v.split('.').map((n) => parseInt(n, 10) || 0);
  return `${p[0] ?? 1}.${p[1] ?? 0}.${(p[2] ?? 0) + 1}`;
}

type TextKind = 'notes' | 'changes';

/**
 * Pede ao executor de revisões o texto das notas ou das alterações (a IA lê os commits e o diff desde a última versão)
 * e devolve o resultado quando a tarefa termina.
 */
function useReleaseText(onText: (kind: TextKind, text: string) => void) {
  const toast = useToast();
  const [task, setTask] = useState<{ id: string; kind: TextKind } | null>(null);
  const poll = useQuery({
    queryKey: ['sa', 'system', 'release-notes', task?.id],
    queryFn: ({ signal }) => api.get<AdminTask<{ text: string; kind: TextKind }>>(`/superadmin/system/releases/notes/${task!.id}`, undefined, { signal }),
    enabled: !!task,
    refetchInterval: (query) => (['QUEUED', 'RUNNING'].includes(query.state.data?.status ?? 'QUEUED') ? 2000 : false),
  });
  useEffect(() => {
    const t = poll.data;
    if (!t || !task || ['QUEUED', 'RUNNING'].includes(t.status)) return;
    if (t.status === 'DONE' && t.result?.text) onText(task.kind, t.result.text);
    else toast.error(t.error ?? 'Não foi possível gerar o texto.');
    setTask(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [poll.data?.status]);
  const start = useMutation({
    mutationFn: (body: { kind: TextKind; version: string; notes: string; changes: string }) => api.post<AdminTask>('/superadmin/system/releases/notes', body),
    onSuccess: (t, body) => setTask({ id: t.id, kind: body.kind }),
    onError: (e) => toast.error(errorMessage(e)),
  });
  return { run: start.mutate, generating: task?.kind ?? (start.isPending ? start.variables?.kind ?? null : null) };
}

/**
 * Alterar versão do aplicativo: código-fonte (commit, envio e pull do GitHub), nova versão, notas da revisão e alterações
 * realizadas (com a IA, opcional). Ao confirmar, o agente no servidor reconstrói as imagens e recria todos os contêineres.
 */
export function ReleaseDrawer({ data, onClose, onRequested }: { data: SystemPanelData; onClose: () => void; onRequested: (r: Release) => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [version, setVersion] = useState(() => nextPatch(data.version.current));
  const [notes, setNotes] = useState('');
  const [changes, setChanges] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const github = useQuery({ queryKey: ['sa', 'integrations', 'github'], queryFn: ({ signal }) => api.get<GitHubConfig>('/superadmin/integrations/github', undefined, { signal }) });
  const text = useReleaseText((kind, value) => (kind === 'notes' ? setNotes(value) : setChanges(value)));
  const submit = useMutation({
    mutationFn: () => api.post<Release>('/superadmin/system/releases', { version, notes, changes }),
    onMutate: () => { setErrors({}); return toast.loading('Enviando o pedido ao servidor…'); },
    onSuccess: (r, _v, id) => {
      toast.success(`Versão ${r.version} enviada para publicação. O sistema pode ficar indisponível por alguns instantes.`, { id });
      void qc.invalidateQueries({ queryKey: ['sa', 'system'] });
      onRequested(r);
    },
    onError: (e, _v, id) => { setErrors(e instanceof ApiError ? e.fieldErrors : {}); toast.error(errorMessage(e), { id }); },
  });
  const repo = github.data?.repository;
  const canGenerate = data.ai.usable && data.executor.available && !text.generating;
  const generateHint = !data.ai.usable
    ? <>Para gerar os textos com IA, configure a Anthropic em <Link to="/superadmin/integrations/anthropic" className="text-primary-text">Integrações</Link>.</>
    : !data.executor.available
      ? 'Para gerar os textos com IA, suba o executor de revisões (serviço reviewer), que lê o histórico do repositório.'
      : `Textos gerados com ${data.ai.model} a partir dos commits e das alterações desde a última versão. Revise antes de confirmar.`;
  return (
    <FormModal
      open
      placement="drawer"
      size="medium"
      onClose={onClose}
      title="Alterar versão do aplicativo"
      description={`Versão atual: ${data.version.current}`}
      confirmLabel="Alterar versão e publicar"
      loading={submit.isPending}
      disabled={!!text.generating}
      onConfirm={() => submit.mutate()}
    >
      <div className="space-y-5">
        <Banner tone="warning" title="Publicação automática">
          Ao confirmar, as imagens são reconstruídas a partir do código da instalação e todos os contêineres (API, filas,
          agendador, interface, tempo real, documentos e serviços de apoio) são recriados com a nova versão. As migrations
          rodam na subida. O sistema fica indisponível por alguns instantes; em caso de falha, volta para {data.version.current}.
        </Banner>
        {!data.deployAgent && <Banner tone="danger" title="Agente de troca de versão não instalado">Rode <code>sudo scripts/install-host-agents.sh</code> no servidor. Sem ele, o pedido fica aguardando.</Banner>}

        <section aria-label="Código-fonte">
          {/* Falha ao ler o repositório: o estado de erro único, com "Tentar novamente", como nas demais áreas. */}
          {github.isError ? <ErrorCard title="Não foi possível ler a situação do repositório." error={github.error} onRetry={() => void github.refetch()} />
            : !github.data ? <Skeleton height={120} />
            : <GitOperations config={github.data} title="Código-fonte" summary pull />}
          {!!repo?.pending && <p className="m-0 mt-2 text-xs text-warning">Há {repo.pending} alteração(ões) sem commit. Elas entram na versão mesmo assim (o build usa a pasta da instalação), mas ficam fora do histórico do Git.</p>}
          {!!repo?.behind && <p className="m-0 mt-2 text-xs text-warning">O GitHub tem {repo.behind} commit(s) que não estão na instalação e ficam fora da versão. Use “Trazer do GitHub” para incluí-los antes de publicar.</p>}
        </section>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Versão atual" htmlFor="rel-current"><TextInput id="rel-current" value={data.version.current} disabled /></Field>
          <Field label="Nova versão" htmlFor="rel-version" required error={errors.version} hint="Formato MAIOR.MENOR.CORREÇÃO">
            <TextInput id="rel-version" value={version} maxLength={20} placeholder="1.0.3" onChange={(e) => setVersion(e.target.value)} />
          </Field>
        </div>
        <Field label="Notas da revisão" htmlFor="rel-notes" required error={errors.notes} hint="Comece com [App] cada parágrafo sobre novidades para o usuário que deve aparecer nas notícias.">
          <Textarea id="rel-notes" rows={4} maxLength={5000} value={notes} placeholder="Resumo da versão: objetivo, impacto para os usuários, observações." onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <div className="-mt-3"><Button size="sm" variant="outline" disabled={!canGenerate} loading={text.generating === 'notes'} onClick={() => text.run({ kind: 'notes', version, notes, changes })}>Gerar notas da revisão</Button></div>
        <Field label="Alterações realizadas" htmlFor="rel-changes" required error={errors.changes} hint="Uma alteração por linha. Marque com [App] apenas as mudanças do aplicativo do usuário que devem aparecer nas notícias.">
          <Textarea id="rel-changes" rows={6} maxLength={10000} value={changes} placeholder={'Correção no envio de e-mails\n[App] Novo filtro de prazos na agenda'} onChange={(e) => setChanges(e.target.value)} />
        </Field>
        <div className="-mt-3"><Button size="sm" variant="outline" disabled={!canGenerate} loading={text.generating === 'changes'} onClick={() => text.run({ kind: 'changes', version, notes, changes })}>Gerar alterações realizadas</Button></div>
        <p className="m-0 text-xs text-muted-foreground">{generateHint}</p>
      </div>
    </FormModal>
  );
}
