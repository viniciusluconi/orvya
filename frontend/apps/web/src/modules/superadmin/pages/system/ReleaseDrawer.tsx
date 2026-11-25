import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Banner, Button, Field, FormModal, Skeleton, TextInput, Textarea, useToast } from '@orvya/ui';
import { Circle, CircleCheck } from '@orvya/ui/icons';
import { ApiError, api, errorMessage } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { ErrorCard } from '@/components/ErrorCard';
import { GitOperations } from '../reviews/git';
import type { AdminTask, GitHubConfig } from '../integrations/types';
import type { Release, SystemPanelData } from './types';

function nextPatch(v: string): string {
  const p = v.split('.').map((n) => parseInt(n, 10) || 0);
  return `${p[0] ?? 1}.${p[1] ?? 0}.${(p[2] ?? 0) + 1}`;
}

/** Limite das notas da versão (o mesmo da API). */
const NOTES_MAX = 5000;

interface NotesBody { version: string; notes: string }

/**
 * Pede ao executor de revisões uma tarefa das notas (gerar com a IA ou salvar no CHANGELOG.md) e acompanha até o
 * desfecho.
 */
function useNotesTask<B, R>(request: (body: B) => Promise<AdminTask>, handlers: { onDone: (result: R, body: B) => void; onError?: (e: unknown) => void }) {
  const toast = useToast();
  const [task, setTask] = useState<{ id: string; body: B } | null>(null);
  const poll = useQuery({
    queryKey: ['sa', 'system', 'release-notes', task?.id],
    queryFn: ({ signal }) => api.get<AdminTask<R>>(`/superadmin/system/releases/notes/${task!.id}`, undefined, { signal }),
    enabled: !!task,
    refetchInterval: (query) => (['QUEUED', 'RUNNING'].includes(query.state.data?.status ?? 'QUEUED') ? 2000 : false),
  });
  useEffect(() => {
    const t = poll.data;
    if (!t || !task || t.id !== task.id || ['QUEUED', 'RUNNING'].includes(t.status)) return;
    if (t.status === 'DONE' && t.result) handlers.onDone(t.result, task.body);
    else toast.error(t.error ?? 'A operação falhou.');
    setTask(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [poll.data?.id, poll.data?.status]);
  const start = useMutation({
    mutationFn: request,
    onSuccess: (t, body) => setTask({ id: t.id, body }),
    onError: (e) => { handlers.onError?.(e); toast.error(errorMessage(e)); },
  });
  return { run: start.mutate, busy: start.isPending || !!task };
}

/** Título numerado de cada etapa; concluída, o número vira a marca de feito. */
function StepTitle({ id, step, done, children }: { id: string; step: number; done: boolean; children: ReactNode }) {
  return (
    <h3 id={id} className="m-0 flex items-center gap-2 text-sm font-semibold">
      {done
        ? <CircleCheck size="sm" className="shrink-0 text-success" aria-hidden />
        : <span aria-hidden className="flex size-[18px] shrink-0 items-center justify-center rounded-full border border-border text-xs font-medium tabular-nums text-muted-foreground">{step}</span>}
      <span><span className="sr-only">{`Etapa ${step}${done ? ', concluída' : ''}: `}</span>{children}</span>
    </h3>
  );
}

/** Um requisito da publicação, feito ou pendente. */
function Requirement({ done, children }: { done: boolean; children: ReactNode }) {
  return (
    <li className="flex items-start gap-2">
      {done ? <CircleCheck size="sm" className="mt-px shrink-0 text-success" aria-hidden /> : <Circle size="sm" className="mt-px shrink-0 text-muted-foreground" aria-hidden />}
      <span className={done ? undefined : 'text-muted-foreground'}><span className="sr-only">{done ? 'Feito: ' : 'Pendente: '}</span>{children}</span>
    </li>
  );
}

/**
 * Alterar versão do aplicativo, em três etapas e nessa ordem:
 * 1. as notas da versão, num campo só (curtas e objetivas, uma alteração por linha), geradas com a IA (opcional) e
 *    salvas no CHANGELOG.md da instalação pelo executor de revisões;
 * 2. o commit e o envio ao GitHub, liberados depois de salvar as notas, para a entrada do CHANGELOG.md entrar no commit;
 * 3. a publicação, liberada com as notas salvas e nada a commitar ou enviar. O agente no servidor reconstrói as imagens
 *    e recria todos os contêineres.
 * Sem o executor de revisões (sem IA, sem gravar o CHANGELOG.md e sem commit pelo painel), as notas vão com o pedido e
 * o agente as acrescenta ao CHANGELOG.md depois da publicação. Notas salvas e não publicadas voltam ao reabrir.
 */
export function ReleaseDrawer({ data, onClose, onRequested }: { data: SystemPanelData; onClose: () => void; onRequested: (r: Release) => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const draft = data.releaseNotes;
  const [version, setVersion] = useState(() => draft?.version ?? nextPatch(data.version.current));
  const [notes, setNotes] = useState(() => draft?.notes ?? '');
  const [saved, setSaved] = useState<(NotesBody & { savedAt: string | null }) | null>(() => (draft ? { version: draft.version, notes: draft.notes, savedAt: draft.savedAt } : null));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const github = useQuery({ queryKey: ['sa', 'integrations', 'github'], queryFn: ({ signal }) => api.get<GitHubConfig>('/superadmin/integrations/github', undefined, { signal }) });
  const generate = useNotesTask<{ version: string }, { text: string }>(
    (body) => api.post<AdminTask>('/superadmin/system/releases/notes', body),
    { onDone: (r) => setNotes(r.text) },
  );
  const save = useNotesTask<NotesBody, { message?: string }>(
    (body) => api.put<AdminTask>('/superadmin/system/releases/notes', body),
    {
      onDone: (r, body) => {
        setSaved({ ...body, savedAt: new Date().toISOString() });
        toast.success(r.message ?? `Notas da versão ${body.version} salvas no CHANGELOG.md.`);
        // O CHANGELOG.md passa a constar das alterações sem commit, e a gaveta reabre com as notas salvas.
        void qc.invalidateQueries({ queryKey: ['sa', 'integrations'] });
        void qc.invalidateQueries({ queryKey: ['sa', 'system'] });
      },
      onError: (e) => setErrors(e instanceof ApiError ? e.fieldErrors : {}),
    },
  );
  const v = version.trim();
  const n = notes.trim();
  const submit = useMutation({
    mutationFn: () => api.post<Release>('/superadmin/system/releases', { version: v, notes: n }),
    onMutate: () => { setErrors({}); return toast.loading('Enviando o pedido ao servidor…'); },
    onSuccess: (r, _v, id) => {
      toast.success(`Versão ${r.version} enviada para publicação. O sistema pode ficar indisponível por alguns instantes.`, { id });
      void qc.invalidateQueries({ queryKey: ['sa', 'system'] });
      onRequested(r);
    },
    onError: (e, _v, id) => { setErrors(e instanceof ApiError ? e.fieldErrors : {}); toast.error(errorMessage(e), { id }); },
  });

  const executorUp = data.executor.available;
  const busy = generate.busy || save.busy;
  const notesSaved = !!saved && saved.version === v && saved.notes === n;
  // Sem o executor não há como salvar antes: basta preencher, e as notas vão com o pedido.
  const notesDone = executorUp ? notesSaved : n !== '';
  const repo = github.data?.repository ?? null;
  // Commit e envio só contam quando dá para fazê-los pelo painel: executor no ar, GitHub ligado e repositório lido.
  const gitOff = !executorUp || github.isError || (!!github.data && !github.data.enabled) || (!!repo && !repo.isRepo);
  const pending = !gitOff && repo ? repo.pending : 0;
  const pushApplies = !gitOff && !!repo && !!github.data?.configured && !repo.problem && !repo.error && repo.ahead !== null;
  const toPush = pushApplies ? repo?.ahead ?? 0 : 0;
  const gitDone = gitOff || (!!repo && pending === 0 && toPush === 0);
  const canPublish = v !== '' && notesDone && gitDone && !busy;
  const canGenerate = data.ai.usable && executorUp && !busy;
  const canSave = executorUp && v !== '' && n !== '' && !notesSaved && !busy;

  const aiHint = !data.ai.usable
    ? <>Para gerar as notas com IA, configure a Anthropic em <Link to="/superadmin/integrations/anthropic" className="text-primary-text">Integrações</Link>.</>
    : !executorUp
      ? 'Para gerar e salvar as notas, suba o executor de revisões.'
      : `Geradas com ${data.ai.model} pelas alterações desde a última versão. Revise antes de salvar.`;
  const savedHint = !executorUp
    ? <span className="text-muted-foreground">Sem o executor de revisões, as notas vão com o pedido e o agente as acrescenta ao CHANGELOG.md depois da publicação, fora do commit.</span>
    : notesSaved
      ? <span className="text-success">Salvas no CHANGELOG.md{saved?.savedAt ? ` em ${dateTime(saved.savedAt)}` : ''}. Siga para o commit e o envio.</span>
      : saved
        ? <span className="text-warning">As notas ou a versão mudaram depois de salvas (versão {saved.version}). Salve de novo para seguir.</span>
        : <span className="text-muted-foreground">Salve as notas para que entrem no commit da versão.</span>;
  // Sem o executor, o cartão do repositório já diz o motivo.
  const gitOffReason = !gitOff || !executorUp ? null
    : github.isError ? 'não foi possível ler o repositório'
      : github.data && !github.data.enabled ? 'a integração com o GitHub está desligada'
        : 'a pasta da instalação não é um repositório Git';

  return (
    <FormModal
      open
      placement="drawer"
      size="medium"
      onClose={onClose}
      title="Alterar versão do aplicativo"
      confirmLabel="Alterar versão e publicar"
      loading={submit.isPending}
      disabled={!canPublish}
      baselineKey={saved?.savedAt ?? ''}
      onConfirm={() => submit.mutate()}
    >
      <div className="space-y-6">
        {!data.deployAgent && <Banner tone="danger" title="Agente de troca de versão não instalado">Rode <code>sudo scripts/install-host-agents.sh</code> no servidor. Sem ele, o pedido fica aguardando.</Banner>}

        <section aria-labelledby="rel-step-notes" className="flex flex-col gap-4">
          <StepTitle id="rel-step-notes" step={1} done={notesDone}>Notas da versão</StepTitle>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Versão atual" htmlFor="rel-current"><TextInput id="rel-current" value={data.version.current} disabled /></Field>
            <Field label="Nova versão" htmlFor="rel-version" required error={errors.version} hint="Formato MAIOR.MENOR.CORREÇÃO">
              <TextInput id="rel-version" value={version} maxLength={20} placeholder="1.0.3" disabled={busy} onChange={(e) => setVersion(e.target.value)} />
            </Field>
          </div>
          <Field label="Notas da versão" htmlFor="rel-notes" required error={errors.notes} hint="Uma alteração por linha, curta e objetiva.">
            <Textarea id="rel-notes" rows={6} maxLength={NOTES_MAX} value={notes} disabled={busy} placeholder={'- Correção no envio de e-mails\n- Novo filtro de prazos na agenda'} onChange={(e) => setNotes(e.target.value)} />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" disabled={!canGenerate} loading={generate.busy} onClick={() => generate.run({ version: v })}>Gerar com IA</Button>
            <Button disabled={!canSave} loading={save.busy} onClick={() => { setErrors({}); save.run({ version: v, notes: n }); }}>Salvar notas</Button>
          </div>
          <div className="space-y-1 text-xs">
            <p className="m-0">{savedHint}</p>
            <p className="m-0 text-muted-foreground">{aiHint}</p>
          </div>
        </section>

        <section aria-labelledby="rel-step-git" className="flex flex-col gap-3">
          <StepTitle id="rel-step-git" step={2} done={notesDone && gitDone && !gitOff}>Commit e envio ao GitHub</StepTitle>
          {/* Falha ao ler o repositório: o estado de erro único, com "Tentar novamente", como nas demais áreas. */}
          {github.isError ? <ErrorCard title="Não foi possível ler a situação do repositório." error={github.error} onRetry={() => void github.refetch()} />
            : !github.data ? <Skeleton height={120} />
            : <GitOperations config={github.data} title="Código-fonte" summary pull lock={executorUp && !notesSaved ? 'Salve as notas da versão (etapa 1) para liberar o commit e o envio.' : null} />}
          {!!repo?.behind && <p className="m-0 text-xs text-warning">O GitHub tem {repo.behind} commit(s) que não estão na instalação e ficam fora da versão. Use “Trazer do GitHub” para incluí-los antes de publicar.</p>}
        </section>

        <section aria-labelledby="rel-step-publish" className="flex flex-col gap-3">
          <StepTitle id="rel-step-publish" step={3} done={false}>Publicação</StepTitle>
          <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-sm" aria-label="Antes de publicar">
            <Requirement done={notesDone}>{executorUp ? `Notas da versão ${v || '—'} salvas no CHANGELOG.md` : 'Notas da versão preenchidas'}</Requirement>
            {!gitOff && <Requirement done={!!repo && pending === 0}>{pending ? `Commit das alterações (${pending} sem commit)` : 'Commit das alterações'}</Requirement>}
            {pushApplies && <Requirement done={toPush === 0}>{toPush ? `Envio ao GitHub (${toPush} commit(s) a enviar)` : 'Envio ao GitHub'}</Requirement>}
          </ul>
          {gitOffReason && <p className="m-0 text-xs text-muted-foreground">Commit e envio indisponíveis ({gitOffReason}): a versão sai com o código da instalação, e o que não tiver commit fica fora do Git.</p>}
          <Banner tone="warning" title="Publicação automática">
            Ao confirmar, todos os contêineres são recriados com a nova versão e as migrations rodam na subida. O sistema fica
            indisponível por alguns instantes; em caso de falha, volta para {data.version.current}. Ao concluir, o servidor guarda só
            a nova versão e a {data.version.current}; as mais antigas e o cache de compilação antigo são apagados.
          </Banner>
        </section>
      </div>
    </FormModal>
  );
}
