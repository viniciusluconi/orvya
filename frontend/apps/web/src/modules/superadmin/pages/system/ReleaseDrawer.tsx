import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Banner, Button, Field, FormModal, Skeleton, TextInput, Textarea, useToast } from '@orvya/ui';
import { ApiError, api, errorMessage } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { ErrorCard } from '@/components/ErrorCard';
import { GitOperations } from '../repository/git';
import type { AdminTask, GitHubConfig } from '../integrations/types';
import type { Release, SystemPanelData } from './types';

function nextPatch(v: string): string {
  const p = v.split('.').map((n) => parseInt(n, 10) || 0);
  return `${p[0] ?? 1}.${p[1] ?? 0}.${(p[2] ?? 0) + 1}`;
}

/** Limite das notas da versão (o mesmo da API). */
const NOTES_MAX = 5000;

interface NotesBody {
  version: string;
  notes: string;
}

/** Pede ao executor do repositório que salve as notas no CHANGELOG.md e acompanha até o desfecho. */
function useNotesTask<B, R>(
  request: (body: B) => Promise<AdminTask>,
  handlers: { onDone: (result: R, body: B) => void; onError?: (e: unknown) => void },
) {
  const toast = useToast();
  const [task, setTask] = useState<{ id: string; body: B } | null>(null);
  const poll = useQuery({
    queryKey: ['sa', 'system', 'release-notes', task?.id],
    queryFn: ({ signal }) =>
      api.get<AdminTask<R>>(`/superadmin/system/releases/notes/${task!.id}`, undefined, { signal }),
    enabled: !!task,
    refetchInterval: (query) =>
      ['QUEUED', 'RUNNING'].includes(query.state.data?.status ?? 'QUEUED') ? 2000 : false,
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
    onError: (e) => {
      handlers.onError?.(e);
      toast.error(errorMessage(e));
    },
  });
  return { run: start.mutate, busy: start.isPending || !!task };
}

export function ReleaseDrawer({
  data,
  onClose,
  onRequested,
}: {
  data: SystemPanelData;
  onClose: () => void;
  onRequested: (r: Release) => void;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const draft = data.releaseNotes;
  const [version, setVersion] = useState(() => draft?.version ?? nextPatch(data.version.current));
  const [notes, setNotes] = useState(() => draft?.notes ?? '');
  const [saved, setSaved] = useState<(NotesBody & { savedAt: string | null }) | null>(() =>
    draft ? { version: draft.version, notes: draft.notes, savedAt: draft.savedAt } : null,
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const github = useQuery({
    queryKey: ['sa', 'integrations', 'github'],
    queryFn: ({ signal }) => api.get<GitHubConfig>('/superadmin/integrations/github', undefined, { signal }),
  });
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
    onMutate: () => {
      setErrors({});
      return toast.loading('Enviando o pedido ao servidor…');
    },
    onSuccess: (r, _v, id) => {
      toast.success(
        `Versão ${r.version} enviada para publicação. O sistema pode ficar indisponível por alguns instantes.`,
        { id },
      );
      void qc.invalidateQueries({ queryKey: ['sa', 'system'] });
      onRequested(r);
    },
    onError: (e, _v, id) => {
      setErrors(e instanceof ApiError ? e.fieldErrors : {});
      toast.error(errorMessage(e), { id });
    },
  });

  const executorUp = data.executor.available;
  const busy = save.busy;
  const notesSaved = !!saved && saved.version === v && saved.notes === n;
  const canPublish = v !== '' && !busy;
  const canSave = executorUp && v !== '' && n !== '' && !notesSaved && !busy;

  const executorHint = executorUp
    ? null
    : 'Para salvar as notas no CHANGELOG.md, suba o executor do repositório.';
  const savedHint = notesSaved ? (
    <span className="text-success">
      Salvas no CHANGELOG.md{saved?.savedAt ? ` em ${dateTime(saved.savedAt)}` : ''}.
    </span>
  ) : (
    <span className="text-muted-foreground">
      O agente registra no CHANGELOG.md as notas enviadas na publicação.
    </span>
  );

  return (
    <FormModal
      open
      onClose={onClose}
      title="Alterar versão do aplicativo"
      confirmLabel="Alterar versão e publicar"
      loading={submit.isPending}
      disabled={!canPublish}
      baselineKey={saved?.savedAt ?? ''}
      onConfirm={() => submit.mutate()}
    >
      <div className="space-y-6">
        {!data.deployAgent && (
          <Banner tone="danger" title="Agente de troca de versão não instalado">
            Rode <code>sudo scripts/install-host-agents.sh</code> no servidor. Sem ele, o pedido fica
            aguardando.
          </Banner>
        )}

        <section aria-labelledby="rel-notes-title" className="flex flex-col gap-4">
          <h3 id="rel-notes-title" className="m-0 text-sm font-semibold">
            Dados da versão
          </h3>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Versão atual" htmlFor="rel-current">
              <TextInput id="rel-current" value={data.version.current} disabled />
            </Field>
            <Field
              label="Nova versão"
              htmlFor="rel-version"
              required
              error={errors.version}
              hint="Formato MAIOR.MENOR.CORREÇÃO"
            >
              <TextInput
                id="rel-version"
                value={version}
                maxLength={20}
                placeholder="2.0.1"
                disabled={busy}
                onChange={(e) => setVersion(e.target.value)}
              />
            </Field>
          </div>
          <Field
            label="Notas da versão"
            htmlFor="rel-notes"
            error={errors.notes}
            hint="Uma alteração por linha, curta e objetiva."
          >
            <Textarea
              id="rel-notes"
              rows={6}
              maxLength={NOTES_MAX}
              value={notes}
              disabled={busy}
              placeholder={'- Correção no envio de e-mails\n- Novo filtro de prazos na agenda'}
              onChange={(e) => setNotes(e.target.value)}
            />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={!canSave}
              loading={save.busy}
              onClick={() => {
                setErrors({});
                save.run({ version: v, notes: n });
              }}
            >
              Salvar notas
            </Button>
          </div>
          <div className="space-y-1 text-xs">
            <p className="m-0">{savedHint}</p>
            {executorHint && <p className="m-0 text-muted-foreground">{executorHint}</p>}
          </div>
        </section>

        {github.isError ? (
          <ErrorCard
            title="Não foi possível ler a situação do repositório."
            error={github.error}
            onRetry={() => void github.refetch()}
          />
        ) : !github.data ? (
          <Skeleton height={120} />
        ) : (
          <GitOperations config={github.data} title="Código-fonte" summary pull />
        )}

        <Banner tone="warning" title="Publicação automática">
          Ao confirmar, todos os contêineres são recriados com a nova versão e as migrations rodam na subida.
          O sistema fica indisponível por alguns instantes; em caso de falha, volta para{' '}
          {data.version.current}. Ao concluir, o servidor guarda só a nova versão e a {data.version.current};
          as mais antigas e o cache de compilação antigo são apagados.
        </Banner>
      </div>
    </FormModal>
  );
}
