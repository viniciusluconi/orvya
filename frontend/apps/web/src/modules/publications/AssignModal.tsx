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
import { combineDateTime, date, splitDateTime, isCivilDate, plural } from '@/lib/format';
import { useMembers, suggest } from '@/lib/lookups';
import { publicationText } from './publicationText';
import type { Publication, SuggestionsResponse } from './types';

interface Row {
  checked: boolean;
  type: ActivityType;
  title: string;
  date: string | null;
  time: string;
  responsibleId: string;
  reason?: string | null;
  /** Identifica a sugestão de que a linha veio (ausente na que a pessoa acrescentou). */
  seed?: string;
  /** O que a pessoa mudou na linha. */
  own?: Partial<Row>;
}

/** Dia de Brasília de um instante: a base das etapas no servidor (PublicationsService::assign). */
const brasiliaDay = (iso: string) => new Date(Date.parse(iso) - 3 * 3_600_000).toISOString().slice(0, 10);
const isTimed = (type: ActivityType) => type === 'HEARING' || type === 'EVENT';
function rowDay(r?: Row) {
  if (!r?.date || !isCivilDate(r.date)) return null;
  if (!isTimed(r.type)) return r.date;
  try {
    return brasiliaDay(combineDateTime(r.date, r.time));
  } catch {
    // Hora ainda incompleta.
    return r.date;
  }
}
const suggestedDay = (x: PublicationSuggestion) => x.dueDate ?? x.startAt?.slice(0, 10) ?? '';

/** Atos dos prazos sugeridos pelas regras (PublicationRules::DEADLINE_TOPICS). */
const ACTS = [
  /contesta/,
  /replica/,
  /contrarraz/,
  /embargos/,
  /apela/,
  /recurso|agravo/,
  /provas/,
  /pagamento|pagar|deposit/,
  /emenda/,
  /documento/,
  /manifest/,
];
const GENERIC_ACT = ACTS.length - 1;
/** Ato do título: o primeiro que ele cita ("Réplica à contestação" é réplica). */
function actOf({ title }: PublicationSuggestion) {
  const text = title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  const [first] = ACTS.map((act, i) => ({ i, at: text.search(act) }))
    .filter(({ at }) => at >= 0)
    .sort((a, b) => a.at - b.at);
  return first?.i;
}
const daysOf = (x: PublicationSuggestion) => /prazo de (\d+) dias?/i.exec(x.reason ?? '')?.[1];
/** Indício de que são o mesmo prazo: igual número de dias, sem atos conhecidos diferentes; sem os dias, o mesmo ato. */
function sameDeadline(a: PublicationSuggestion, b: PublicationSuggestion) {
  const [actA, actB] = [actOf(a), actOf(b)];
  const [daysA, daysB] = [daysOf(a), daysOf(b)];
  if (!daysA || !daysB) return actA !== undefined && actA === actB;
  // "Manifestação" é o título de quando não se reconhece o ato.
  const unknown = (act?: number) => act === undefined || act === GENERIC_ACT;
  return daysA === daysB && (actA === actB || unknown(actA) || unknown(actB));
}

/**
 * Sugestões do Assistente e das regras numa lista só. As das regras que repetem o mesmo tipo e data ficam de fora. Prazo
 * dos dois lados com datas diferentes: havendo indício de ser o mesmo, contado de dois jeitos, só o de data mais próxima
 * vem marcado; sem indício, os dois vêm, porque desmarcar um prazo de verdade é pior que repetir. O aviso sai nos dois casos.
 */
function mergeSuggestions(captain: PublicationSuggestion[], rules: PublicationSuggestion[]) {
  const same = (a: PublicationSuggestion, b: PublicationSuggestion) =>
    a.type === b.type && suggestedDay(a) === suggestedDay(b);
  const extra = rules.filter((x) => !captain.some((y) => same(x, y)));
  const dated = (x: PublicationSuggestion) => x.type === 'DEADLINE' && !!x.dueDate;
  const ours = extra.filter(dated);
  const unchecked = new Set<PublicationSuggestion>();
  const notes = new Map<PublicationSuggestion, string>();
  for (const x of captain.filter((c) => dated(c) && !rules.some((y) => same(c, y)))) {
    const distance = (y: PublicationSuggestion) => Math.abs(Date.parse(y.dueDate!) - Date.parse(x.dueDate!));
    const byDate = ours.filter((y) => !notes.has(y)).sort((a, b) => distance(a) - distance(b));
    const pair = byDate.find((y) => sameDeadline(x, y));
    const y = pair ?? byDate[0];
    if (!y) continue;
    if (pair) unchecked.add(x.dueDate! <= y.dueDate! ? y : x);
    const note = pair
      ? `O Assistente e as regras chegaram a datas diferentes para este prazo: ${date(x.dueDate)} e ${date(y.dueDate)}. Confira no texto e marque só a certa.`
      : `O Assistente indicou ${date(x.dueDate)} e as regras, ${date(y.dueDate)}: podem ser prazos distintos. Confira no texto e, se for o mesmo, desmarque a data errada.`;
    notes.set(x, note);
    notes.set(y, note);
  }
  return [...captain, ...extra].map((suggestion) => ({
    suggestion,
    checked: !unchecked.has(suggestion),
    note: notes.get(suggestion),
  }));
}

/**
 * As linhas com as sugestões do processo recém-escolhido: o que a pessoa mudou ou acrescentou continua, e o resto (a data que
 * ela não tocou, o motivo) passa a ser o deste processo.
 */
function recalculated(rows: Row[], fresh: Row[]): Row[] {
  const before = new Map(rows.map((r) => [r.seed, r]));
  const seeds = new Set(fresh.map((r) => r.seed));
  return [
    ...fresh.map((r) => {
      const own = before.get(r.seed)?.own;
      if (!own) return r;
      const kept = !!own.date && own.date !== r.date;
      return {
        ...r,
        ...own,
        own,
        reason: kept
          ? `Para o processo escolhido, a data calculada é ${date(r.date)}; a que você informou foi mantida. ${r.reason ?? ''}`
          : r.reason,
      };
    }),
    ...rows.filter(
      (r) => !r.seed || (!seeds.has(r.seed) && Object.keys(r.own ?? {}).some((k) => k !== 'checked')),
    ),
  ];
}

/**
 * "Adicionar atividade" da publicação: no processo vinculado (automaticamente pelo CNJ ou escolhido
 * aqui), cria as atividades sugeridas pelo texto (revisáveis) e, opcionalmente, um workflow; ao salvar,
 * a publicação fica concluída. Vindo do Assistente, as sugestões dele entram primeiro, sempre para revisão.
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
  // Processo das sugestões (a contagem depende do juízo, da classe e da comarca) e aquele com que a lista foi preenchida.
  const ownMatterId = publication.matter?.id ?? publication.matterSuggestion?.id ?? null;
  const [sugMatterId, setSugMatterId] = useState(ownMatterId);
  const [filledFor, setFilledFor] = useState<string | null>();
  const [workflowId, setWorkflowId] = useState('');
  const [alertAmount, setAlertAmount] = useState('');
  const [matterError, setMatterError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);

  // As sugestões do texto já vêm ao abrir: o usuário só revisa.
  const [analysisRequested, setAnalysisRequested] = useState(true);
  const sug = useQuery({
    queryKey: ['publications', 'suggestions', publication.id, sugMatterId],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<SuggestionsResponse>(
        `/publications/${publication.id}/suggestions`,
        sugMatterId && sugMatterId !== ownMatterId ? { matterId: sugMatterId } : undefined,
        { signal },
      ),
    enabled: analysisRequested,
    retry: false,
  });
  const outdated = rows !== null && filledFor !== sugMatterId;
  const recalculating = outdated && sug.isFetching;
  const workflows = useQuery({
    queryKey: ['workflows', 'list-lite'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<{ id: string; title: string; stepCount: number }[]>('/workflows', undefined, { signal }),
    enabled: perms.feature('workflows'),
  });

  // Como no servidor: as etapas partem da data da primeira atividade marcada ou, sem ela, do dia da publicação.
  const baseDate = rowDay((rows ?? []).find((r) => r.checked)) ?? brasiliaDay(publication.publishedAt);
  const preview = useQuery({
    queryKey: ['workflows', 'preview', workflowId, baseDate],
    queryFn: () =>
      api.post<{ steps: { id: string; type: ActivityType; title: string; date: string }[] }>(
        `/workflows/${workflowId}/preview`,
        { baseDate },
      ),
    enabled: !!workflowId,
    retry: false,
  });
  const steps = preview.data?.steps.filter((st) => st.type !== 'RECORD' && perms.canCreateActivity(st.type));

  useEffect(() => {
    // O que está guardado pode ser de antes de o processo mudar: espera a resposta.
    if (sug.isFetching || (rows !== null && !outdated)) return;
    if (sug.data || (rows === null && sug.isError && captainSuggestions?.length)) {
      const seen = new Map<string, number>();
      const fresh = mergeSuggestions(captainSuggestions ?? [], sug.data?.suggestions ?? []).map(
        (merged): Row => {
          const x = merged.suggestion;
          const kind = [captainSuggestions?.includes(x), x.type, x.title, daysOf(x)].join('|');
          seen.set(kind, (seen.get(kind) ?? 0) + 1);
          const dt = x.startAt ? splitDateTime(x.startAt) : { date: x.dueDate ?? '', time: '' };
          return {
            checked: merged.checked && perms.canCreateActivity(x.type),
            type: x.type,
            title: x.title,
            date: dt.date || null,
            time: dt.time || '09:00',
            responsibleId: me.user.id,
            reason: [x.reason, merged.note].filter(Boolean).join(' '),
            seed: `${kind}|${seen.get(kind)}`,
          };
        },
      );
      // As sugestões chegam sozinhas: preencher a lista não é uma alteração da pessoa.
      if (rows === null) editor.hydrate();
      setRows(rows === null ? fresh : recalculated(rows, fresh));
      setFilledFor(sugMatterId);
    }
  }, [sug.data, sug.isError, sug.isFetching, sugMatterId]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = useMutation({
    mutationFn: () => {
      const createActivities = (rows ?? [])
        .filter((r) => r.checked)
        .map((r) => {
          const timed = isTimed(r.type);
          return {
            type: r.type,
            title: r.title,
            responsibleId: r.responsibleId,
            dueDate: timed ? null : r.date,
            startAt: timed && r.date ? combineDateTime(r.date, r.time) : null,
            // Sem data não há o que avisar.
            alertAmount: r.date && alertAmount ? Number(alertAmount) : null,
            alertUnit: 'DAYS',
          };
        });
      return api.post<{ createdActivities: unknown[]; reassignedActivities?: number }>(
        `/publications/${publication.id}/assign`,
        {
          matterId: matter?.id ?? '',
          createActivities,
          workflowId: workflowId || null,
        },
      );
    },
    onMutate: () => toast.loading('Concluindo publicação no processo…'),
    onSuccess: (r, _v, id) => {
      toast.success(
        r.createdActivities.length
          ? `${plural(r.createdActivities.length, 'atividade criada', 'atividades criadas')} e publicação concluída.`
          : 'Publicação concluída no processo.',
        {
          id,
          description: r.reassignedActivities
            ? `${plural(r.reassignedActivities, 'atividade do workflow ficou', 'atividades do workflow ficaram')} com outro responsável: o previsto saiu do escritório ou não vê este processo.`
            : undefined,
        },
      );
      editor.commit();
      onDone();
    },
    onError: (e, _v, id) => {
      const { matterId, ...others } = e instanceof ApiError ? e.fieldErrors : {};
      if (matterId) setMatterError(matterId);
      // O servidor numera só as marcadas; a tela, todas.
      const positions = (rows ?? []).flatMap((r, i) => (r.checked ? [i + 1] : []));
      const reasons = Object.entries(others).map(([path, message]) => {
        const index = /^createActivities\.(\d+)\./.exec(path)?.[1];
        return index === undefined ? message : `Atividade ${positions[Number(index)]}: ${message}`;
      });
      toast.error(reasons.join(' ') || errorMessage(e), { id });
    },
  });

  const editor = useEditorGuard(
    { matter, rows: rows?.map((r) => ({ ...r, own: undefined })), workflowId, alertAmount },
    save.isPending,
  );
  const requestClose = () => editor.close(onClose);
  const update = (i: number, patch: Partial<Row>) =>
    setRows((rs) =>
      (rs ?? []).map((r, j) => {
        if (j !== i) return r;
        // Sair do campo sem mudar nada não é uma alteração da pessoa.
        const changed = Object.entries(patch).filter(([key, value]) => r[key as keyof Row] !== value);
        return { ...r, ...patch, own: { ...r.own, ...Object.fromEntries(changed) } };
      }),
    );
  const typeOptions = ACTIVITY_TYPES.map((t) => ({
    value: t,
    label: ACTIVITY_TYPE_LABEL[t],
    disabled: !perms.canCreateActivity(t),
  }));
  const invalidRow = (rows ?? []).some(
    (r) =>
      r.checked &&
      (!r.title.trim() ||
        (r.date !== null && !isCivilDate(r.date)) ||
        ((r.type === 'DEADLINE' || isTimed(r.type)) && (!r.date || !isCivilDate(r.date)))),
  );
  const invalidAlert =
    !!alertAmount &&
    !(Number.isInteger(Number(alertAmount)) && Number(alertAmount) >= 1 && Number(alertAmount) <= 365);
  const missingTime = (r: Row) => r.checked && isTimed(r.type) && !isClockTime(r.time);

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
            if ((rows ?? []).some(missingTime)) {
              setSubmitted(true);
              toast.error('Informe a hora das audiências e dos eventos selecionados');
              return;
            }
            if (invalidAlert) {
              toast.error('O aviso com antecedência vai de 1 a 365 dias');
              return;
            }
            save.mutate();
          }}
          loading={save.isPending}
          disabled={recalculating}
        />
      }
    >
      <div className="stack-sm">
        <CodeBlock wrap label="Conteúdo da publicação" className="max-h-45 font-sans text-sm">
          {publicationText(publication.content)}
        </CodeBlock>
        <Field label="Processo" required error={matterError ?? undefined} htmlFor="assign-matter">
          <Autocomplete
            id="assign-matter"
            value={matter}
            onChange={(v) => {
              setMatter(v);
              if (v) setSugMatterId(v.id);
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
            <ErrorCard
              title={
                outdated && filledFor !== undefined
                  ? 'Não foi possível recalcular: as datas abaixo são do processo anterior'
                  : 'A análise falhou; revise as atividades manualmente'
              }
              error={sug.error}
              onRetry={outdated ? () => sug.refetch() : undefined}
            />
          )}
          {recalculating && (
            <p role="status" className="m-0 text-sm text-muted-foreground">
              Recalculando as datas para o processo escolhido…
            </p>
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
                const timed = isTimed(r.type);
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
                          maxLength={500}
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
                          invalid={
                            (r.checked && r.type !== 'TASK' && (!r.date || !isCivilDate(r.date))) ||
                            (submitted && missingTime(r))
                          }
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
              {!!rows?.length && (
                <Field label="Avisar com antecedência" hint="Vale para as atividades marcadas acima.">
                  <div className="flex items-center gap-2">
                    <TextInput
                      type="number"
                      min={1}
                      max={365}
                      value={alertAmount}
                      onChange={(e) => setAlertAmount(e.target.value)}
                      invalid={invalidAlert}
                      style={{ width: 64 }}
                      aria-label="Antecedência do aviso, em dias"
                    />
                    <span className="muted">{alertAmount === '1' ? 'dia antes' : 'dias antes'}</span>
                  </div>
                </Field>
              )}
            </>
          )}
        </div>
        {perms.feature('workflows') && (
          <Field
            label="Aplicar workflow"
            hint="As datas partem da primeira atividade marcada (ou da publicação)."
          >
            {workflows.isError && <ErrorCard error={workflows.error} onRetry={() => workflows.refetch()} />}
            <Select
              placeholder="Nenhum"
              options={[
                { value: '', label: 'Nenhum' },
                ...(workflows.data ?? []).map((w) => ({
                  value: w.id,
                  label: `${w.title} (${plural(w.stepCount, 'atividade', 'atividades')})`,
                })),
              ]}
              value={workflowId}
              onChange={(e) => setWorkflowId(e.target.value)}
            />
          </Field>
        )}
        {preview.isError && <ErrorCard error={preview.error} onRetry={() => preview.refetch()} />}
        {preview.isLoading && <Skeleton count={1} height={40} />}
        {!!steps?.length && (
          <ul aria-label="Atividades do workflow" className="m-0 list-disc pl-5 text-sm">
            {steps.map((st) => (
              <li key={st.id}>
                {st.title} · {ACTIVITY_TYPE_LABEL[st.type]} · {date(st.date)}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
}
