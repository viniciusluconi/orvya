import { collectCursorResults, runIdBatches, settleSelection } from '@/lib/bulkSelection';
import { MatterImportModal } from './MatterImportModal';
import { useAllResultsSelection } from '@/lib/useAllResultsSelection';
import { ErrorCard } from '@/components/ErrorCard';
import { useSingleFlight } from '@/lib/useSingleFlight';
import { SearchField, COLUMN_WIDTH, CopyButton, ModalActions } from '@orvya/ui';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { usePagedQuery } from '@/lib/usePagedQuery';
import {
  Icon,
  RowMenu,
  Autocomplete,
  Badge,
  BulkBar,
  Button,
  Checkbox,
  Chip,
  DateInput,
  Dropdown,
  EmptyState,
  FilterButton,
  FilterPanel,
  FilterSection,
  Pagination,
  Modal,
  PageHeader,
  Select,
  Table,
  useConfirm,
  useToast,
  type AcOption,
  type Column,
  type MenuItem,
} from '@orvya/ui';
import {
  matterFiltersSchema,
  formatCnj,
  INSTANCE_LABEL,
  INSTANCES,
  LAST_MOVEMENT_KIND_LABEL,
  dedupeCourtParts,
  LAST_MOVEMENT_KINDS,
  MATTER_BULK_PROGRESS,
  MATTER_TYPE_LABEL,
  MATTER_TYPES,
  MONITOR_STATUS_LABEL,
  MONITOR_STATUSES,
  type MatterBulkAction,
  type MatterFilters,
} from '@orvya/shared';
import { api, errorMessage } from '@/lib/api';
import { date, todayIso, plural } from '@/lib/format';
import { suggest, useMembers } from '@/lib/lookups';
import { useMe, usePerms } from '@/lib/auth';
import { MatterSides, MonitorIcon, useJobPolling } from './components';
import { jobSummary, jobToastId, type JobMessages } from '@/lib/backgroundJobs';
import { DEFAULT_FILTERS, type MatterListItem, type MattersPage } from './types';
import { SavedViewTabs } from '@/modules/views/SavedViewTabs';
import { hideColumns } from '@/modules/views/ColumnsMenu';
import { useHiddenColumns } from '@/modules/views/useListViews';
import { Toggle } from '@orvya/ui/shadcn/toggle';
import { filterChips, titleCell } from './styles';

import { AddActionButton } from '@/components/AddButton';
import { useTags } from '../tags/api';
import { TagChips, TagDot } from '../tags/TagChips';
import { BulkTagModal } from '../tags/BulkTagModal';
/** Atalhos de período no filtro: pílulas que ficam destacadas quando selecionadas. */
/** Períodos rápidos, "Definir" e "Limpar" num só formato compacto: 26 px de altura, mesmo texto e mesmo padding. */
const presetToggle =
  'h-6.5 min-h-0 min-w-0 rounded-control-sm border border-border bg-border px-2.5 py-0 text-foreground shadow-none hover:bg-border hover:text-foreground ' +
  'data-[state=on]:border-primary data-[state=on]:bg-primary-action data-[state=on]:text-primary-foreground data-[state=on]:hover:bg-primary-action';
const filterGrid = 'grid grid-cols-[minmax(0,200px)_minmax(0,1fr)] items-start gap-3 max-md:grid-cols-1';

const STATUS_OPTS = [
  { value: 'ACTIVE', label: 'Ativos' },
  { value: 'CLOSED', label: 'Encerrados' },
  { value: 'ALL', label: 'Todos' },
] as const;

const PRESETS: { key: string; label: string; days: number }[] = [
  { key: 'today', label: 'Hoje', days: 0 },
  { key: '7', label: '7 dias', days: 7 },
  { key: '30', label: '30 dias', days: 30 },
  { key: '60', label: '60 dias', days: 60 },
  { key: '90', label: '90 dias', days: 90 },
];
const minusDays = (iso: string, n: number) =>
  new Date(new Date(`${iso}T12:00:00Z`).getTime() - n * 86400000).toISOString().slice(0, 10);

/** Dias desde o último andamento, pela data civil (o mesmo cálculo do `daysBetween` da visão geral do processo). */
const idleDays = (iso: string) =>
  Math.round(
    (Date.parse(`${todayIso()}T00:00:00Z`) - Date.parse(`${iso.slice(0, 10)}T00:00:00Z`)) / 86400000,
  );

type PersonKind = 'RESPONSIBLE' | 'CLIENT' | 'TEAM';

/** Painel de filtros avançados (doc 01 §3.8 / crawl parte 9). Trabalha sobre uma cópia e aplica ao clicar em APLICAR. */
function AdvancedFilters({
  value,
  labels,
  onApply,
  onCancel,
}: {
  value: MatterFilters;
  labels: Record<string, string>;
  onApply: (f: MatterFilters, labels: Record<string, string>) => void;
  onCancel: () => void;
}) {
  const [f, setF] = useState<MatterFilters>(value);
  const [types, setTypes] = useState<(typeof MATTER_TYPES)[number][]>(
    value.type === 'ALL' ? [] : [value.type],
  );
  const [lbl, setLbl] = useState(labels);
  const [kind, setKind] = useState<PersonKind>(
    value.clientIds.length ? 'CLIENT' : value.teamId ? 'TEAM' : 'RESPONSIBLE',
  );
  const { members } = useMembers();
  const tags = useTags();
  const [preset, setPreset] = useState<string>(
    value.lastMovement?.from || value.lastMovement?.to ? 'custom' : '',
  );
  const lm = f.lastMovement ?? { kind: 'LAST_MOVEMENT' as const, from: null, to: null };
  const setLm = (patch: Partial<typeof lm>) => setF({ ...f, lastMovement: { ...lm, ...patch } });
  const today = todayIso();
  return (
    <div className="w-[600px] max-w-[calc(100vw-32px)]">
      <FilterPanel
        onCancel={onCancel}
        onApply={() =>
          onApply(
            f.lastMovement &&
              !f.lastMovement.from &&
              !f.lastMovement.to &&
              f.lastMovement.kind !== 'NO_MOVEMENT'
              ? { ...f, lastMovement: null }
              : f,
            lbl,
          )
        }
      >
        {/* Tipo e grau lado a lado; o grau virou lista para ocupar uma linha só. */}
        <div className="grid grid-cols-[minmax(0,1fr)_200px] items-start gap-3 max-md:grid-cols-1">
          <FilterSection title="Tipo">
            <div className="flex flex-wrap gap-x-4 gap-y-2" role="group" aria-label="Tipo de processo">
              {MATTER_TYPES.map((type) => (
                <Checkbox
                  key={type}
                  label={MATTER_TYPE_LABEL[type]}
                  checked={types.includes(type)}
                  onCheckedChange={(checked) => {
                    const next =
                      checked === true ? [...types, type] : types.filter((value) => value !== type);
                    setTypes(next);
                    setF({ ...f, type: next.length === 1 ? next[0] : 'ALL' });
                  }}
                />
              ))}
              <Checkbox
                label="Importantes"
                checked={!!f.important}
                onCheckedChange={(checked) => setF({ ...f, important: checked === true || null })}
              />
            </div>
          </FilterSection>
          <FilterSection title="Grau">
            <Select
              aria-label="Grau do processo"
              value={f.instances[0] ?? 'ALL'}
              onChange={(e) => {
                const v = e.target.value;
                setF({ ...f, instances: v === 'ALL' ? [] : [v as (typeof INSTANCES)[number]] });
              }}
              options={[
                { value: 'ALL', label: 'Todos' },
                ...INSTANCES.filter((i) => i !== 'OTHER').map((i) => ({
                  value: i,
                  label: INSTANCE_LABEL[i],
                })),
              ]}
            />
          </FilterSection>
        </div>
        <FilterSection title="Período">
          <div className={filterGrid}>
            <Select
              aria-label="Tipo de data"
              value={lm.kind}
              options={LAST_MOVEMENT_KINDS.map((k) => ({ value: k, label: LAST_MOVEMENT_KIND_LABEL[k] }))}
              onChange={(e) => setLm({ kind: e.target.value as typeof lm.kind })}
            />
            <div className="stack-sm">
              <div className="flex flex-wrap gap-1" role="group" aria-label="Defina o período">
                {PRESETS.map((p) => (
                  <Toggle
                    key={p.key}
                    variant="outline"
                    size="sm"
                    className={presetToggle}
                    pressed={preset === p.key}
                    onPressedChange={() => {
                      setPreset(p.key);
                      setLm({ from: minusDays(today, p.days), to: today });
                    }}
                  >
                    {p.label}
                  </Toggle>
                ))}
                <Toggle
                  variant="outline"
                  size="sm"
                  className={presetToggle}
                  pressed={preset === 'custom'}
                  onPressedChange={() => setPreset('custom')}
                >
                  Definir
                </Toggle>
                {(lm.from || lm.to) && (
                  <Button
                    variant="ghost"
                    size="xs"
                    className={presetToggle}
                    onClick={() => {
                      setPreset('');
                      setF({
                        ...f,
                        lastMovement: lm.kind === 'NO_MOVEMENT' ? { ...lm, from: null, to: null } : null,
                      });
                    }}
                  >
                    Limpar
                  </Button>
                )}
              </div>
              {preset === 'custom' && (
                <div className="row">
                  <DateInput
                    aria-label="Do dia"
                    placeholder="Do dia"
                    value={lm.from}
                    onChange={(v) => setLm({ from: v })}
                  />
                  <DateInput
                    aria-label="Até o dia"
                    placeholder="Até o dia"
                    value={lm.to}
                    onChange={(v) => setLm({ to: v })}
                  />
                </div>
              )}
            </div>
          </div>
        </FilterSection>
        <FilterSection title="Pessoas">
          <div className={filterGrid}>
            <Select
              aria-label="Filtrar por"
              value={kind}
              options={[
                { value: 'RESPONSIBLE', label: 'Responsável' },
                { value: 'CLIENT', label: 'Cliente' },
                { value: 'TEAM', label: 'Equipe' },
              ]}
              onChange={(e) => setKind(e.target.value as PersonKind)}
            />
            {kind === 'RESPONSIBLE' && (
              <Select
                aria-label="Responsável"
                value={f.responsibleIds[0] ?? ''}
                placeholder="Todos"
                options={members
                  .filter((m) => m.status === 'ACTIVE')
                  .map((m) => ({ value: m.userId, label: m.name }))}
                onChange={(e) => setF({ ...f, responsibleIds: e.target.value ? [e.target.value] : [] })}
              />
            )}
            {kind === 'CLIENT' && (
              <Autocomplete
                aria-label="Cliente"
                placeholder="Digite o nome do cliente"
                value={
                  f.clientIds[0]
                    ? { id: f.clientIds[0], label: lbl[`client:${f.clientIds[0]}`] ?? 'Cliente' }
                    : null
                }
                load={suggest('contact')}
                onChange={(o) => {
                  setF({ ...f, clientIds: o ? [o.id] : [] });
                  if (o) setLbl({ ...lbl, [`client:${o.id}`]: o.label });
                }}
              />
            )}
            {kind === 'TEAM' && (
              <Autocomplete
                aria-label="Equipe"
                placeholder="Digite o nome da equipe"
                value={f.teamId ? { id: f.teamId, label: lbl[`team:${f.teamId}`] ?? 'Equipe' } : null}
                load={suggest('team')}
                onChange={(o) => {
                  setF({ ...f, teamId: o?.id ?? null });
                  if (o) setLbl({ ...lbl, [`team:${o.id}`]: o.label });
                }}
              />
            )}
          </div>
        </FilterSection>
        <FilterSection title="Vínculo com o tribunal">
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {MONITOR_STATUSES.map((m) => (
              <Checkbox
                key={m}
                label={MONITOR_STATUS_LABEL[m]}
                checked={f.monitorStatus.includes(m)}
                onCheckedChange={(checked) =>
                  setF({
                    ...f,
                    monitorStatus:
                      checked === true ? [...f.monitorStatus, m] : f.monitorStatus.filter((x) => x !== m),
                  })
                }
              />
            ))}
          </div>
        </FilterSection>
        {!!tags.data?.length && (
          <FilterSection title="Etiquetas">
            <div className="flex flex-wrap gap-x-4 gap-y-2" role="group" aria-label="Etiquetas">
              {tags.data.map((tag) => (
                <Checkbox
                  key={tag.id}
                  label={
                    <span className="inline-flex items-center gap-1.5">
                      <TagDot color={tag.color} />
                      {tag.name}
                    </span>
                  }
                  checked={f.tagIds.includes(tag.id)}
                  onCheckedChange={(checked) =>
                    setF({
                      ...f,
                      tagIds: checked === true ? [...f.tagIds, tag.id] : f.tagIds.filter((x) => x !== tag.id),
                    })
                  }
                />
              ))}
            </div>
          </FilterSection>
        )}
      </FilterPanel>
    </div>
  );
}

type BulkModal = null | 'CHANGE_CLIENT' | 'CHANGE_RESPONSIBLE';

const BULK_JOB_KEY = 'matters.bulk';
/** Ação em lote no aviso: "Encerrando 50 processos…" → "50 processos encerrados com sucesso." */
const BULK_RUNNING: Record<MatterBulkAction, [running: (n: string) => string, singular: string]> = {
  CHANGE_CLIENT: [(n) => `Alterando o cliente de ${n}`, 'alterado'],

  CHANGE_RESPONSIBLE: [(n) => `Alterando o responsável de ${n}`, 'alterado'],
  CLOSE: [(n) => `Encerrando ${n}`, 'encerrado'],
  ACTIVATE: [(n) => `Ativando ${n}`, 'ativado'],
  DELETE: [(n) => `Excluindo ${n}`, 'excluído'],
  CREATE_MONITORS: [(n) => `Vinculando ${n} ao tribunal`, 'vinculado ao tribunal'],
  UNLINK: [(n) => `Desvinculando ${n} do tribunal`, 'desvinculado do tribunal'],
  MARK_IMPORTANT: [
    (n) => `Marcando ${n} como ${n.startsWith('1 ') ? 'importante' : 'importantes'}`,
    'marcado como importante',
  ],
  UNMARK_IMPORTANT: [
    (n) => `Desmarcando ${n} como ${n.startsWith('1 ') ? 'importante' : 'importantes'}`,
    'desmarcado como importante',
  ],
};
const bulkJobMessages = (action: MatterBulkAction, count: number): JobMessages => {
  const [running, singular] = BULK_RUNNING[action];
  return {
    running: running(`${count} ${count === 1 ? 'processo' : 'processos'}`),
    done: [`processo ${singular}`, `processos ${MATTER_BULK_PROGRESS[action]}`],
  };
};

/** Parâmetros da URL que as visões salvas guardam (filtros, busca e ordenação). */
const MATTER_VIEW_KEYS = ['filters', 'q', 'sort', 'clientId'];
/** Colunas que a visão pode esconder (o processo fica sempre). */
const MATTER_COLUMNS = [
  { key: 'action', label: 'Classe / Assunto' },
  { key: 'forum', label: 'Juízo' },
  { key: 'lastMovementAt', label: 'Últ. andamento' },
];

/** Lista de processos (doc 01 §3.8). */
export default function MattersListPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const confirm = useConfirm();
  const perms = usePerms();
  const [sp, setSp] = useSearchParams();
  const { members, name: memberName } = useMembers();
  const me = useMe();
  const { hidden } = useHiddenColumns();
  const filters = useMemo<MatterFilters>(() => {
    try {
      const parsed = matterFiltersSchema.safeParse({
        ...DEFAULT_FILTERS,
        ...JSON.parse(sp.get('filters') ?? '{}'),
      });
      if (parsed.success)
        return {
          ...parsed.data,
          clientIds: sp.get('clientId') ? [sp.get('clientId')!] : parsed.data.clientIds,
        };
    } catch {
      /* URL inválida usa os padrões */
    }
    return DEFAULT_FILTERS;
  }, [sp]);
  const setFilters = (next: MatterFilters) =>
    setSp((previous) => {
      const copy = new URLSearchParams(previous);
      copy.delete('matters.page');
      copy.set('filters', JSON.stringify(next));
      copy.delete('clientId');
      return copy;
    });
  const [labels, setLabels] = useState<Record<string, string>>({});
  const [q, setQ] = useState(sp.get('q') ?? '');
  const queryTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const appliedQ = sp.get('q') ?? '';
  useEffect(() => {
    clearTimeout(queryTimer.current);
    setQ(appliedQ);
  }, [appliedQ]);
  useEffect(() => () => clearTimeout(queryTimer.current), []);
  const updateQ = (text: string) => {
    setQ(text);
    clearTimeout(queryTimer.current);
    queryTimer.current = setTimeout(
      () =>
        setSp(
          (previous) => {
            const copy = new URLSearchParams(previous);
            copy.delete('matters.page');
            if (text.trim()) copy.set('q', text.trim());
            else copy.delete('q');
            return copy;
          },
          { replace: true },
        ),
      350,
    );
  };
  const dq = appliedQ;
  const [sortKey, sortDir] = (sp.get('sort') ?? 'lastMovementAt:desc').split(':');
  const sort = {
    key: ['title', 'createdAt', 'distributedAt', 'lastMovementAt', 'updatedAt'].includes(sortKey)
      ? sortKey
      : 'lastMovementAt',
    dir: sortDir === 'asc' ? ('asc' as const) : ('desc' as const),
  };
  const setSort = (next: { key: string; dir: 'asc' | 'desc' }) =>
    setSp((previous) => {
      const copy = new URLSearchParams(previous);
      copy.delete('matters.page');
      copy.set('sort', `${next.key}:${next.dir}`);
      return copy;
    });
  const [selected, setSelected] = useState<string[]>([]);
  useEffect(() => setSelected([]), [JSON.stringify(filters), dq, sort.key, sort.dir]);
  const [bulkModal, setBulkModal] = useState<BulkModal>(null);
  /** Processos da janela aberta (cliente ou responsável): os selecionados ou só o do botão direito. */
  const [bulkIds, setBulkIds] = useState<string[]>([]);
  const [importing, setImporting] = useState(false);
  const [bulkClient, setBulkClient] = useState<AcOption | null>(null);

  const [bulkResp, setBulkResp] = useState('');
  /** Processos que recebem as etiquetas: os selecionados ou só o do botão direito. */
  const [tagging, setTagging] = useState<string[] | null>(null);
  const tags = useTags();

  const effective = useMemo(() => ({ ...filters, q: dq.trim() || null }), [filters, dq]);
  const {
    query,
    rows: items,
    total,
    data,
    pagination,
  } = usePagedQuery({
    queryKey: ['matters', 'search', effective, sort],
    queryFn: (page, signal) =>
      api.post<MattersPage>(
        '/matters/search',
        {
          ...effective,
          sort: `${sort.key}:${sort.dir}`,
          ...page,
        },
        undefined,
        { signal },
      ),
  });
  const allResults = useAllResultsSelection({
    scope: [effective, sort],
    selected,
    onChange: setSelected,
    loadAll: (signal) =>
      collectCursorResults(
        (cursor) =>
          api.post<MattersPage>(
            '/matters/search',
            { ...effective, sort: `${sort.key}:${sort.dir}`, cursor, limit: 25 },
            undefined,
            { signal },
          ),
        signal,
      ),
  });
  const grandTotal = data?.grandTotal ?? 0;

  // Lotes que nem chegaram ao servidor: entram no desfecho da ação e continuam selecionados.
  const pendingBulkFailures = useRef<string[]>([]);
  const bulkMessages = useRef<JobMessages | null>(null);
  const bulkTargets = useRef<string[] | null>(null);
  const bulkAction = useRef<MatterBulkAction | null>(null);
  const jobs = useJobPolling(
    (st) => {
      const unsent = pendingBulkFailures.current;
      pendingBulkFailures.current = [];
      const failedIds = [...unsent, ...(st.result?.errors.map((e) => e.id) ?? [])];
      // Retomado depois de recarregar a página, não se sabe quais eram: ficam só os que falharam.
      const targets = bulkTargets.current;
      bulkTargets.current = null;
      if (st.state !== 'failed') setSelected(targets ? settleSelection(targets, failedIds) : failedIds);
      const messages = bulkMessages.current;
      if (!messages || st.state === 'failed') return;
      if (!failedIds.length)
        // Encerrar desliga o monitoramento, e ativar não o religa: quem ativa precisa saber.
        return bulkAction.current === 'ACTIVATE'
          ? {
              ...jobSummary(messages, st),
              description:
                'O monitoramento no tribunal não volta sozinho: use “Vincular ao tribunal” nos processos que quiser acompanhar.',
            }
          : undefined;
      const result = st.result && {
        ...st.result,
        total: st.result.total + unsent.length,
        failed: st.result.failed + unsent.length,
      };
      const summary = jobSummary(messages, { ...st, result });
      return {
        ...summary,
        description: [
          summary.description,
          targets?.length === 1 ? '' : 'Os que falharam permanecem selecionados para tentar novamente.',
        ]
          .filter(Boolean)
          .join(' '),
      };
    },
    { key: BULK_JOB_KEY, invalidate: [['matters']] },
  );

  const bulkFlight = useSingleFlight();
  const runBulk = (action: MatterBulkAction, ids: string[], params: Record<string, unknown> = {}) =>
    bulkFlight(async () => {
      if (perms.readOnly || jobs.running) return;
      if (
        action === 'CLOSE' &&
        !(await confirm({
          title:
            ids.length === 1 ? 'Encerrar este processo?' : `Encerrar ${ids.length} processos selecionados?`,
          message:
            (ids.length === 1 ? '' : 'Somente os processos selecionados serão encerrados. ') +
            'Prazos, audiências e demais atividades abertas continuarão pendentes. O monitoramento no tribunal será desligado e não volta sozinho ' +
            (ids.length === 1 ? 'se ele for ativado de novo.' : 'se eles forem ativados de novo.'),
          confirmLabel: ids.length === 1 ? 'Encerrar processo' : 'Encerrar processos',
        }))
      )
        return;
      const messages = bulkJobMessages(action, ids.length);
      const toastId = jobToastId(BULK_JOB_KEY);
      toast.loading(`${messages.running}…`, { id: toastId });
      try {
        const result = await runIdBatches(
          ids,
          500,
          (batch) => api.post<{ jobId: string }>('/matters/bulk', { action, ids: batch, params }),
          (sent, total) => {
            if (sent < total)
              toast.loading(`${messages.running}… enviando ${sent} de ${total}`, { id: toastId });
          },
        );
        if (!result.results.length) {
          toast.error(
            `Não foi possível enviar ${ids.length === 1 ? 'o processo' : `os ${ids.length} processos`}. Tente novamente.`,
            { id: toastId, retry: () => runBulk(action, ids, params) },
          );
          return;
        }
        pendingBulkFailures.current = result.failed;
        bulkTargets.current = ids;
        bulkMessages.current = messages;
        bulkAction.current = action;
        jobs.start(
          result.results.map((r) => r.jobId),
          messages,
          result.sizes,
        );
        setBulkModal(null);
      } catch (e) {
        toast.error(errorMessage(e), { id: toastId });
      }
    });

  const chips: { key: string; label: string; clear: () => void }[] = [];
  if (filters.lastMovement) {
    const lm = filters.lastMovement;
    chips.push({
      key: 'lm',
      label: `${LAST_MOVEMENT_KIND_LABEL[lm.kind]}${lm.from || lm.to ? ` ${lm.from ? date(lm.from) : '…'} a ${lm.to ? date(lm.to) : '…'}` : ''}`,
      clear: () => setFilters({ ...filters, lastMovement: null }),
    });
  }
  if (filters.unassigned)
    chips.push({
      key: 'unassigned',
      label: 'Sem responsável',
      clear: () => setFilters({ ...filters, unassigned: null }),
    });
  filters.responsibleIds.forEach((id) =>
    chips.push({
      key: `r${id}`,
      label: `Responsável ${memberName(id)}`,
      clear: () => setFilters({ ...filters, responsibleIds: filters.responsibleIds.filter((x) => x !== id) }),
    }),
  );
  filters.clientIds.forEach((id) =>
    chips.push({
      key: `c${id}`,
      label: `Contato ${labels[`client:${id}`] ?? ''}`.trim(),
      clear: () => setFilters({ ...filters, clientIds: filters.clientIds.filter((x) => x !== id) }),
    }),
  );
  if (filters.teamId)
    chips.push({
      key: 'team',
      label: `Equipe ${labels[`team:${filters.teamId}`] ?? ''}`,
      clear: () => setFilters({ ...filters, teamId: null }),
    });
  if (filters.type !== 'ALL')
    chips.push({
      key: 'type',
      label: MATTER_TYPE_LABEL[filters.type],
      clear: () => setFilters({ ...filters, type: 'ALL' }),
    });
  if (filters.important)
    chips.push({
      key: 'imp',
      label: 'Importantes',
      clear: () => setFilters({ ...filters, important: null }),
    });
  filters.monitorStatus.forEach((m) =>
    chips.push({
      key: `m${m}`,
      label: MONITOR_STATUS_LABEL[m],
      clear: () => setFilters({ ...filters, monitorStatus: filters.monitorStatus.filter((x) => x !== m) }),
    }),
  );
  filters.tagIds.forEach((id) =>
    chips.push({
      key: `t${id}`,
      label: `Etiqueta ${tags.data?.find((tag) => tag.id === id)?.name ?? ''}`.trim(),
      clear: () => setFilters({ ...filters, tagIds: filters.tagIds.filter((x) => x !== id) }),
    }),
  );
  filters.instances.forEach((i) =>
    chips.push({
      key: `i${i}`,
      label: `Grau ${INSTANCE_LABEL[i]}`,
      clear: () => setFilters({ ...filters, instances: [] }),
    }),
  );

  // Número e partes na primeira coluna; classe e assunto em duas linhas, juízo e último andamento.
  const columns: Column<MatterListItem>[] = [
    {
      key: 'title',
      header: 'Processo',
      sortable: true,
      width: COLUMN_WIDTH.primary,
      render: (m) => {
        return (
          <span className={`${titleCell} leading-snug`}>
            <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
              {/* Link de verdade: abre em outra aba com o botão do meio ou Ctrl+clique. Número do processo em 600, com o
                  botão de copiar e o vínculo com o tribunal à direita, os dois com 14 px. */}
              <span className="inline-flex items-center gap-1.5">
                <Link
                  to={`/app/matters/${m.id}`}
                  className="font-medium whitespace-nowrap text-foreground tabular-nums no-underline underline-offset-2 hover:text-foreground hover:underline"
                >
                  {m.cnjNumber ? formatCnj(m.cnjNumber) : `Ficha ${m.recordNumber}`}
                </Link>
                {m.cnjNumber && (
                  <CopyButton
                    iconOnly
                    icon="copy"
                    size="inline"
                    text={formatCnj(m.cnjNumber)}
                    label="Copiar número do processo"
                    message="Número do processo copiado."
                    className="text-muted-foreground hover:text-foreground"
                  />
                )}
                <span className="inline-flex cursor-default" onClick={(event) => event.stopPropagation()}>
                  <MonitorIcon monitored={m.isMonitored} status={m.monitorStatus} iconClassName="size-3.5" />
                </span>
              </span>
              {m.status === 'CLOSED' && <Badge>Encerrado</Badge>}
            </span>
            <span className="text-sm text-muted-foreground">
              <MatterSides title={m.title} />
            </span>
            {/* Etiquetas abaixo das partes, sem coluna própria. */}
            {!!m.tags?.length && (
              <span className="mt-1 flex">
                <TagChips tags={m.tags} max={3} />
              </span>
            )}
          </span>
        );
      },
    },
    {
      key: 'action',
      header: 'Classe / Assunto',
      render: (m) => (
        <span className={`${titleCell} leading-snug`}>
          <span>{m.actionType ?? (m.type === 'CASE' ? MATTER_TYPE_LABEL.CASE : '—')}</span>
          {m.subject && <span className="line-clamp-2 text-sm text-muted-foreground">{m.subject}</span>}
        </span>
      ),
    },
    {
      key: 'forum',
      header: 'Juízo',
      width: COLUMN_WIDTH.secondary,
      // Registros antigos podem trazer a vara repetida no juízo (formulário + captura).
      render: (m) => (m.forum ? dedupeCourtParts(m.forum.split(' / ')).join(' / ') || '—' : '—'),
    },
    {
      key: 'lastMovementAt',
      header: 'Últ. andamento',
      sortable: true,
      width: COLUMN_WIDTH.date,
      render: (m) => {
        // A área de trabalho já conta os processos parados (30d/60d), mas a lista só mostrava a data: com 30 dias
        // ou mais sem andamento, o selo diz o tempo parado sem precisar abrir cada processo.
        const idle = m.status === 'ACTIVE' && m.lastMovementAt ? idleDays(m.lastMovementAt) : 0;
        return (
          <span className="flex flex-col items-start gap-1">
            <span className="tabular-nums">{m.lastMovementAt ? date(m.lastMovementAt) : '—'}</span>
            {idle >= 30 && <Badge tone="warning">Parado há {idle} dias</Badge>}
          </span>
        );
      },
    },
  ];

  const addMenu = [
    {
      label: 'Busca de processos automática',
      onClick: () => navigate('/app/lawsuit-search/new'),
      hidden: !perms.feature('lawsuitSearch'),
    },
    { label: 'Processo', onClick: () => navigate('/app/matters/new') },
    { label: 'Importar planilha', onClick: () => setImporting(true), hidden: perms.readOnly },
  ];

  /** Ações em lote; com `row` (botão direito), só as que cabem naquele processo e só nele. */
  const matterActions = (ids: string[], row?: MatterListItem): MenuItem[] => [
    {
      label: row ? 'Alterar cliente' : 'Alterar clientes',
      onClick: () => {
        setBulkClient(null);
        setBulkIds(ids);
        setBulkModal('CHANGE_CLIENT');
      },
    },
    {
      label: row ? 'Alterar responsável' : 'Alterar responsáveis',
      onClick: () => {
        setBulkResp('');
        setBulkIds(ids);
        setBulkModal('CHANGE_RESPONSIBLE');
      },
    },
    { separator: true },
    {
      label: 'Marcar como importante',
      icon: <Icon name="exclamation" />,
      hidden: row?.isImportant,
      onClick: () => runBulk('MARK_IMPORTANT', ids),
    },
    {
      label: 'Remover marca de importante',
      // O pacote não tem o "!" cortado nem a barra sozinha: o mesmo "!" com o traço do "−" (minus) girado por cima.
      icon: (
        <span
          className="relative inline-flex size-4.5 shrink-0 items-center justify-center"
          aria-hidden="true"
        >
          <Icon name="exclamation" size="100%" />
          <Icon name="minus" size="100%" className="pointer-events-none absolute inset-0 -rotate-45" />
        </span>
      ),
      hidden: !!row && !row.isImportant,
      onClick: () => runBulk('UNMARK_IMPORTANT', ids),
    },
    { label: 'Etiquetar', icon: <Icon name="tag" />, onClick: () => setTagging(ids) },
    { label: 'Encerrar', hidden: row?.status === 'CLOSED', onClick: () => runBulk('CLOSE', ids) },
    { label: 'Ativar', hidden: row?.status === 'ACTIVE', onClick: () => runBulk('ACTIVATE', ids) },
    {
      label: 'Vincular ao tribunal',
      hidden: !!row && (!row.cnjNumber || row.isMonitored),
      onClick: async () =>
        (await confirm({
          title: 'Vincular ao tribunal?',
          message: row
            ? 'O processo ocupará uma vaga de monitoramento.'
            : `Cada número CNJ distinto ocupará uma vaga de monitoramento (${plural(ids.length, 'selecionado', 'selecionados')}).`,
          confirmLabel: 'Confirmar',
        })) && runBulk('CREATE_MONITORS', ids),
    },
    {
      label: 'Desvincular do tribunal',
      hidden: !!row && !row.isMonitored && !row.monitorStatus,
      onClick: () => runBulk('UNLINK', ids),
    },
    { separator: true },
    {
      label: 'Excluir',
      danger: true,
      onClick: async () =>
        (await confirm({
          title: `Deseja excluir ${plural(ids.length, 'processo', 'processos')}?`,
          message:
            'Os processos vão para a lixeira, onde ficam por 30 dias, com partes, andamentos, prazos, audiências, honorários a faturar e despesas sem fatura. Contatos, atendimentos, tarefas, eventos, documentos e processos apensados são mantidos, sem o vínculo. Restaurar pela lixeira refaz os vínculos; o monitoramento precisa ser ligado de novo.',
          warning:
            'Processos com lançamento no Financeiro, ou com honorário ou despesa já faturados, não serão excluídos.',
          confirmLabel: 'Excluir mesmo assim',
          danger: true,
        })) && runBulk('DELETE', ids),
    },
  ];

  const filtering = chips.length > 0 || !!dq.trim() || filters.status !== 'ACTIVE';
  // A situação aparece só no seletor ao lado da pesquisa, sem etiqueta nem contagem em "Filtrar (n)".
  const statusLabel = STATUS_OPTS.find((o) => o.value === filters.status)?.label;
  const moduleEmpty = !query.isLoading && !query.isError && grandTotal === 0;

  return (
    <>
      <PageHeader title="Processos" />

      {moduleEmpty && !filtering ? (
        <EmptyState
          illustration="matters"
          title="Gerencie e organize seus processos no Orvya"
          description="Busque nos tribunais ou adicione manualmente."
          action={
            <Dropdown
              trigger={(p) => (
                <Button icon={<Icon name="plus" />} iconRight={<Icon name="angle-down" />} {...p}>
                  Adicionar processo
                </Button>
              )}
              items={addMenu}
            />
          }
          learnMore={<a href="/app/support">Saiba mais sobre o módulo de processos</a>}
        />
      ) : (
        <>
          <SearchField
            inputLabel="Pesquisar processos"
            onClear={() => updateQ('')}
            value={q}
            onChange={(value) => updateQ(value)}
            filters={
              <>
                {/* Os demais filtros num só botão (só ícone), antes da pesquisa, com o mesmo gatilho e contador das outras listagens. */}
                <FilterButton
                  title="Filtros dos processos"
                  count={chips.length}
                  panelClassName="max-h-[min(760px,88dvh,var(--radix-popover-content-available-height))]"
                >
                  {(close) => (
                    <AdvancedFilters
                      value={filters}
                      labels={labels}
                      onCancel={close}
                      onApply={(f, l) => {
                        setFilters(f);
                        setLabels(l);
                        close();
                        setSelected([]);
                      }}
                    />
                  )}
                </FilterButton>
              </>
            }
            trailing={
              <>
                {/* A situação tem botão próprio, à direita da pesquisa: troca na hora, sem abrir o painel. */}
                <Dropdown
                  trigger={(p) => (
                    <Button
                      variant="outline"
                      iconRight={<Icon name="angle-down" />}
                      aria-label="Situação dos processos"
                      {...p}
                    >
                      {statusLabel ?? 'Situação'}
                    </Button>
                  )}
                  items={STATUS_OPTS.map((o) => ({
                    label: o.label,
                    icon: (
                      <Icon name="check" className={o.value === filters.status ? undefined : 'invisible'} />
                    ),
                    onClick: () => {
                      setFilters({ ...filters, status: o.value });
                      setSelected([]);
                    },
                  }))}
                />
                <SavedViewTabs
                  inline
                  // "+" primeiro no grupo da direita, na linha da pesquisa (16/12/2026; antes, no cabeçalho da página).
                  primaryAction={
                    <Dropdown
                      align="end"
                      trigger={(p) => <AddActionButton text="Adicionar" label="Adicionar processo" {...p} />}
                      items={addMenu}
                    />
                  }
                  extraActions={
                    <RowMenu
                      label="Mais ações dos processos"
                      items={[
                        {
                          label: 'Lixeira',
                          icon: <Icon name="trash-alt" />,
                          onClick: () => navigate('/app/trash?type=MATTER'),
                        },
                      ]}
                    />
                  }
                  module="MATTERS"
                  keys={MATTER_VIEW_KEYS}
                  pageKey="matters.page"
                  columns={MATTER_COLUMNS}
                  defaults={[
                    { id: 'all', label: 'Todos os processos', params: {} },
                    {
                      id: 'mine',
                      label: 'Meus processos',
                      params: {
                        filters: JSON.stringify({ ...DEFAULT_FILTERS, responsibleIds: [me.user?.id ?? ''] }),
                      },
                    },
                    {
                      id: 'unassigned',
                      label: 'Sem responsável',
                      params: { filters: JSON.stringify({ ...DEFAULT_FILTERS, unassigned: true }) },
                    },
                  ]}
                />
              </>
            }
          />
          {chips.length > 0 && (
            <div className={filterChips}>
              {chips.map((c) => (
                <Chip key={c.key} filter onRemove={c.clear}>
                  {c.label}
                </Chip>
              ))}
            </div>
          )}

          {/* Contador só com busca/filtro ativo; o espaçamento acima da tabela se mantém. */}
          <div
            className={
              filtering ? 'mt-5 mb-3 flex flex-wrap items-center gap-2 text-sm text-muted-foreground' : 'mt-5'
            }
          >
            {filtering && (
              <>
                <Icon name="list-ul" size="sm" aria-hidden />
                <span>
                  {total} de {grandTotal} processos
                </span>
              </>
            )}
          </div>

          <BulkBar
            count={selected.length}
            onClear={() => setSelected([])}
            total={total}
            onSelectAll={allResults.selectAll}
            selectingAll={allResults.loading}
            disabled={!!jobs.running || perms.readOnly || query.isLoading || q.trim() !== appliedQ}
            actions={matterActions(selected)}
          />

          {/* Checkbox com o mesmo recuo da borda das demais listas (como Contatos), pelo padrão da tabela compartilhada. */}
          <div>
            <Table
              caption="Processos"
              columns={hideColumns(columns, hidden)}
              rows={items}
              rowKey={(m) => m.id}
              loading={query.isLoading || q.trim() !== appliedQ}
              error={
                query.isError ? <ErrorCard error={query.error} onRetry={() => query.refetch()} /> : undefined
              }
              selectable={!perms.readOnly && q.trim() === appliedQ && !query.isLoading}
              selected={selected}
              onSelectedChange={setSelected}
              selectingAllResults={allResults.loading}
              contextMenu={
                !perms.readOnly && q.trim() === appliedQ && !query.isLoading
                  ? (m) => (jobs.running ? [] : matterActions([m.id], m))
                  : undefined
              }
              onRowClick={(m) => navigate(`/app/matters/${m.id}`)}
              sort={sort}
              onSort={setSort}
              getRowLabel={(m) => m.title}
              empty={<EmptyState compact filtered title="Nenhum processo encontrado" />}
            />
          </div>
          <Pagination {...pagination} />
        </>
      )}

      <Modal
        open={!!bulkModal}
        onClose={() => setBulkModal(null)}
        title={bulkModal === 'CHANGE_CLIENT' ? 'Alterar clientes' : 'Alterar responsáveis'}
        smallTitle
        size="medium"
        footer={
          <ModalActions
            onCancel={() => setBulkModal(null)}
            confirmLabel="Aplicar"
            onConfirm={() => {
              if (bulkModal === 'CHANGE_CLIENT')
                return bulkClient
                  ? runBulk('CHANGE_CLIENT', bulkIds, { clientId: bulkClient.id })
                  : toast.error('Selecione o cliente');
              if (bulkModal === 'CHANGE_RESPONSIBLE')
                return bulkResp
                  ? runBulk('CHANGE_RESPONSIBLE', bulkIds, { responsibleId: bulkResp })
                  : toast.error('Selecione o responsável');
            }}
          />
        }
      >
        <p className="muted">{plural(bulkIds.length, 'processo selecionado', 'processos selecionados')}.</p>
        {bulkModal === 'CHANGE_CLIENT' && (
          <Autocomplete
            aria-label="Novo cliente"
            placeholder="Digite o nome do cliente"
            value={bulkClient}
            onChange={setBulkClient}
            load={suggest('contact')}
          />
        )}
        {bulkModal === 'CHANGE_RESPONSIBLE' && (
          <Select
            aria-label="Responsável"
            value={bulkResp}
            placeholder="Selecione"
            options={members
              .filter((m) => m.status === 'ACTIVE')
              .map((m) => ({ value: m.userId, label: m.name }))}
            onChange={(e) => setBulkResp(e.target.value)}
          />
        )}
      </Modal>
      {tagging && (
        <BulkTagModal
          entity="MATTER"
          ids={tagging}
          tagsOf={(id) => [...items, ...allResults.rows].find((row) => row.id === id)?.tags}
          onClose={() => setTagging(null)}
          onDone={(failed) => setSelected(settleSelection(tagging, failed))}
        />
      )}
      {importing && <MatterImportModal onClose={() => setImporting(false)} />}
    </>
  );
}
