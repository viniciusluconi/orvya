import { useEditorGuard } from '@/lib/useEditorGuard';
import { useEffect, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  ACTIVITY_TYPE_LABEL,
  ACTIVITY_TYPES,
  type ActivityType,
  type PublicationSuggestion,
} from '@orvya/shared';
import {
  AddLink,
  Autocomplete,
  Button,
  Checkbox,
  CodeBlock,
  DateInput,
  Field,
  Modal,
  Select,
  Skeleton,
  TextInput,
  isClockTime,
  useToast,
  type AcOption,
  ModalActions,
} from '@orvya/ui';
import { api, ApiError, errorMessage } from '@/lib/api';
import { ErrorCard } from '@/components/ErrorCard';
import { useMe, usePerms } from '@/lib/auth';
import { combineDateTime, splitDateTime, isCivilDate, plural } from '@/lib/format';
import { useMembers, suggest } from '@/lib/lookups';
import type { Publication, SuggestionsResponse } from './types';

interface Row {
  checked: boolean;
  type: ActivityType;
  title: string;
  date: string | null;
  time: string;
  responsibleId: string;
  reason?: string | null;
}

/**
 * "Adicionar atividade" da publicação: no processo vinculado (automaticamente pelo CNJ ou escolhido
 * aqui), cria as atividades sugeridas pelo texto (revisáveis) e, opcionalmente, um workflow; ao salvar,
 * a publicação fica concluída. Vindo do Assistente, as sugestões dele entram primeiro (as das regras que repetem o mesmo
 * tipo e data ficam de fora), sempre para revisão.
 */
export function AssignModal({
  publication,
  onClose,
  onDone,
  title = 'Adicionar atividade',
  captainSuggestions,
}: {
  publication: Publication;
  onClose: () => void;
  onDone: () => void;
  title?: string;
  captainSuggestions?: PublicationSuggestion[];
}) {
  const me = useMe();
  const perms = usePerms();
  const toast = useToast();
  const { members } = useMembers();
  const active = members.filter((m) => m.status === 'ACTIVE');
  const [matter, setMatter] = useState<AcOption | null>(
    publication.matter
      ? { ...publication.matter }
      : publication.matterSuggestion
        ? { ...publication.matterSuggestion }
        : null,
  );
  const [rows, setRows] = useState<Row[] | null>(null);
  const [workflowId, setWorkflowId] = useState('');
  const [matterError, setMatterError] = useState<string | null>(null);

  // As sugestões do texto já vêm ao abrir: o usuário só revisa.
  const [analysisRequested, setAnalysisRequested] = useState(true);
  const sug = useQuery({
    queryKey: ['publications', 'suggestions', publication.id],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<SuggestionsResponse>(`/publications/${publication.id}/suggestions`, undefined, { signal }),
    enabled: analysisRequested,
    retry: false,
    staleTime: Infinity,
  });
  const workflows = useQuery({
    queryKey: ['workflows', 'list-lite'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<{ id: string; title: string; stepCount: number }[]>('/workflows', undefined, { signal }),
    enabled: perms.feature('workflows'),
  });

  useEffect(() => {
    if (rows !== null) return;
    if (sug.data || (sug.isError && captainSuggestions?.length)) {
      const fromCaptain = captainSuggestions ?? [];
      const day = (x: PublicationSuggestion) => x.dueDate ?? x.startAt?.slice(0, 10) ?? '';
      const rules = (sug.data?.suggestions ?? []).filter(
        (x) => !fromCaptain.some((y) => y.type === x.type && day(y) === day(x)),
      );
      setRows(
        [...fromCaptain, ...rules].map((x) => {
          const dt = x.startAt ? splitDateTime(x.startAt) : { date: x.dueDate ?? '', time: '' };
          return {
            checked: perms.canCreateActivity(x.type),
            type: x.type,
            title: x.title,
            date: dt.date || null,
            time: dt.time || '09:00',
            responsibleId: me.user.id,
            reason: x.reason,
          };
        }),
      );
    }
  }, [sug.data, sug.isError]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = useMutation({
    mutationFn: () => {
      const createActivities = (rows ?? [])
        .filter((r) => r.checked)
        .map((r) => {
          const timed = r.type === 'HEARING' || r.type === 'EVENT';
          return {
            type: r.type,
            title: r.title,
            responsibleId: r.responsibleId,
            dueDate: timed ? null : r.date,
            startAt: timed && r.date ? combineDateTime(r.date, r.time || '09:00') : null,
          };
        });
      return api.post<{ createdActivities: unknown[] }>(`/publications/${publication.id}/assign`, {
        matterId: matter?.id ?? '',
        createActivities,
        workflowId: workflowId || null,
      });
    },
    onMutate: () => toast.loading('Concluindo publicação no processo…'),
    onSuccess: (r, _v, id) => {
      toast.success(
        r.createdActivities.length
          ? `${plural(r.createdActivities.length, 'atividade criada', 'atividades criadas')} e publicação concluída.`
          : 'Publicação concluída no processo.',
        { id },
      );
      editor.commit();
      onDone();
    },
    onError: (e, _v, id) => {
      if (e instanceof ApiError && e.fieldErrors.matterId) setMatterError(e.fieldErrors.matterId);
      toast.error(errorMessage(e), { id });
    },
  });

  const editor = useEditorGuard({ matter, rows, workflowId }, save.isPending);
  const requestClose = () => editor.close(onClose);
  const update = (i: number, patch: Partial<Row>) =>
    setRows((rs) => (rs ?? []).map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const typeOptions = ACTIVITY_TYPES.map((t) => ({
    value: t,
    label: ACTIVITY_TYPE_LABEL[t],
    disabled: !perms.canCreateActivity(t),
  }));
  const invalidRow = (rows ?? []).some(
    (r) =>
      r.checked &&
      (!r.title.trim() ||
        ((r.type === 'HEARING' || r.type === 'EVENT') && !!r.time && !isClockTime(r.time)) ||
        (r.date !== null && !isCivilDate(r.date)) ||
        ((r.type === 'DEADLINE' || r.type === 'HEARING' || r.type === 'EVENT') &&
          (!r.date || !isCivilDate(r.date)))),
  );

  return (
    <Modal
      open
      onClose={requestClose}
      title={title}
      size="xwide"
      footer={
        <ModalActions
          onCancel={requestClose}
          confirmLabel="Salvar e concluir"
          onConfirm={() => {
            if (!matter) {
              setMatterError('Selecione o processo');
              toast.error('Revise os campos indicados');
              return;
            }
            if (invalidRow) {
              toast.error('Preencha título e data das atividades selecionadas');
              return;
            }
            save.mutate();
          }}
          loading={save.isPending}
        />
      }
    >
      <div className="stack-sm">
        <CodeBlock wrap label="Conteúdo da publicação" className="max-h-45 font-sans text-sm">
          {publication.content}
        </CodeBlock>
        <Field label="Processo" required error={matterError ?? undefined} htmlFor="assign-matter">
          <Autocomplete
            id="assign-matter"
            value={matter}
            onChange={(v) => {
              setMatter(v);
              setMatterError(null);
            }}
            load={suggest('matter')}
            placeholder="Encontre o processo pelo título ou número"
            invalid={!!matterError}
          />
        </Field>
        <div>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <strong>Atividades sugeridas</strong>
          </div>
          {sug.isError && (
            <ErrorCard title="A análise falhou; revise as atividades manualmente" error={sug.error} />
          )}
          {!analysisRequested && rows === null ? (
            <div className="stack-sm">
              <p>A análise busca prazos e datas no texto da publicação.</p>
              <div className="flex flex-wrap items-center gap-2">
                <Button onClick={() => setAnalysisRequested(true)}>Analisar publicação</Button>
                <Button variant="outline" onClick={() => setRows([])}>
                  Revisar atividades manualmente
                </Button>
              </div>
            </div>
          ) : rows === null && !sug.isError ? (
            <Skeleton count={2} height={40} />
          ) : (
            <>
              {rows?.length === 0 && !sug.isError && analysisRequested && (
                <p className="text-sm text-muted-foreground">
                  Nenhum prazo ou audiência encontrado no texto.
                </p>
              )}
              {(rows ?? []).map((r, i) => {
                const timed = r.type === 'HEARING' || r.type === 'EVENT';
                return (
                  <div key={i}>
                    {/* Celular: a caixa fica sozinha na primeira coluna e os campos empilham na segunda. Tablet: tipo e título ao lado da
                        caixa; data e responsável na linha de baixo, alinhados aos campos. */}
                    <div className="grid grid-cols-[auto_140px_minmax(0,1fr)_190px_190px] items-end gap-2 py-2 max-md:grid-cols-[auto_minmax(0,1fr)] max-md:[&>*:not(:first-child)]:col-start-2 md:max-lg:grid-cols-[auto_repeat(2,minmax(0,1fr))] md:max-lg:[&>*:nth-child(4)]:col-start-2">
                      {/* Na altura dos campos (a grade alinha pela base): a caixa fica no meio da linha dos campos. */}
                      <Checkbox
                        className="h-(--control-h-md)"
                        aria-label={`Criar atividade ${i + 1}`}
                        checked={r.checked}
                        onCheckedChange={(checked) => update(i, { checked: checked === true })}
                      />
                      <Field label="Tipo">
                        <Select
                          options={typeOptions}
                          value={r.type}
                          onChange={(e) => update(i, { type: e.target.value as ActivityType })}
                        />
                      </Field>
                      <Field label="Título">
                        <TextInput
                          value={r.title}
                          onChange={(e) => update(i, { title: e.target.value })}
                          invalid={r.checked && !r.title.trim()}
                        />
                      </Field>
                      <Field
                        label={timed ? 'Data e hora' : r.type === 'DEADLINE' ? 'Data fatal' : 'Vencimento'}
                      >
                        <DateInput
                          value={r.date}
                          onChange={(date) => update(i, { date })}
                          timeFields={
                            timed
                              ? [{ label: 'Hora', value: r.time, onChange: (time) => update(i, { time }) }]
                              : undefined
                          }
                          invalid={r.checked && r.type !== 'TASK' && (!r.date || !isCivilDate(r.date))}
                        />
                      </Field>
                      <Field label="Responsável">
                        <Select
                          options={active.map((m) => ({ value: m.userId, label: m.name }))}
                          value={r.responsibleId}
                          onChange={(e) => update(i, { responsibleId: e.target.value })}
                        />
                      </Field>
                    </div>
                    {/* Alinhado aos campos: a caixa (20 px) e o espaço da grade (8 px). */}
                    {r.reason && <p className="m-0 pb-2 pl-7 text-sm text-muted-foreground">{r.reason}</p>}
                  </div>
                );
              })}
              <div style={{ marginTop: 'var(--space-4)' }}>
                <AddLink
                  onClick={() =>
                    setRows((rs) => [
                      ...(rs ?? []),
                      {
                        checked: true,
                        type: perms.canCreateActivity('DEADLINE') ? 'DEADLINE' : 'TASK',
                        title: '',
                        date: null,
                        time: '09:00',
                        responsibleId: me.user.id,
                      },
                    ])
                  }
                >
                  Adicionar atividade
                </AddLink>
              </div>
            </>
          )}
        </div>
        {perms.feature('workflows') && (
          <Field label="Aplicar workflow" hint="As datas partem da primeira atividade (ou da publicação).">
            {workflows.isError && <ErrorCard error={workflows.error} onRetry={() => workflows.refetch()} />}
            <Select
              placeholder="Nenhum"
              options={[
                { value: '', label: 'Nenhum' },
                ...(workflows.data ?? []).map((w) => ({
                  value: w.id,
                  label: `${w.title} (${w.stepCount} atividades)`,
                })),
              ]}
              value={workflowId}
              onChange={(e) => setWorkflowId(e.target.value)}
            />
          </Field>
        )}
      </div>
    </Modal>
  );
}
