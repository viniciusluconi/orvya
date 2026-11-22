import { PageActionLink } from '@/components/PageActionLink';
import { BulkTable as Table } from '@/components/BulkTable';
import { usePerms } from '@/lib/auth';
import { ErrorCard } from '@/components/ErrorCard';
import { Kpi, KpiRow, COLUMN_WIDTH } from '@orvya/ui';
import { useEditorGuard } from '@/lib/useEditorGuard';
import { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Icon,
  IconButton,
  Banner,
  Button,
  Card,
  EmptyState,
  Field,
  FormRow,
  FormStack,
  DateInput,
  Modal,
  MoneyInput,
  PageHeader,
  Select,
  PageLoading, Spinner,
  TextInput,
  useConfirm,
  useToast,
} from '@orvya/ui';
import { DEMAND_CHARGE_TYPE_LABEL, formatBRL } from '@orvya/shared';
import { api, ApiError, errorMessage } from '@/lib/api';
import { applyApiErrors } from '@/lib/forms';
import { date, dateTime } from '@/lib/format';
import type { DemandRow, DemandTotals } from './types';

import { AddButton } from '@/components/AddButton';
import { flatCard } from './styles';
import { SectionAction } from '@/components/SectionAction';
interface DemandsResp {
  matter: { id: string; title: string; type: string; canEdit?: boolean };
  items: DemandRow[];
  totals: DemandTotals;
  lastCorrectedAt: string | null;
}
interface RefTypes {
  economicIndexes: { value: string; label: string; hasSeries: boolean; lastMonth: string | null }[];
  riskTypes: { value: number; label: string }[];
}

const pct = (v?: string | null) =>
  v === null || v === undefined || v === ''
    ? ''
    : `${Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 4 })}%`;

function DemandModal({
  matterId,
  demand,
  refs,
  onClose,
  onSaved,
}: {
  matterId: string;
  demand: DemandRow | null;
  refs?: RefTypes;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [f, setF] = useState({
    subject: demand?.subject ?? '',
    originalValue: demand?.originalValue ?? (null as string | null),
    baseDate: demand?.baseDate?.slice(0, 10) ?? (null as string | null),
    indexCode: demand?.indexCode ?? '',
    interestPct: demand?.interestPct ? String(Number(demand.interestPct)) : '',
    interestType: String(demand?.interestType ?? 1),
    penaltyPct: demand?.penaltyPct ? String(Number(demand.penaltyPct)) : '',
    penaltyType: String(demand?.penaltyType ?? 1),
    risk: demand?.risk ? String(demand.risk) : '',
    provisionPct: demand?.provisionPct ? String(Number(demand.provisionPct)) : '',
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const editor = useEditorGuard(f, busy);
  const requestClose = () => editor.close(onClose);
  const set = (k: keyof typeof f, v: string | null) => setF({ ...f, [k]: v });
  const save = async () => {
    const errs: Record<string, string> = {};
    if (!f.subject.trim()) errs.subject = 'Obrigatório';
    if (!f.originalValue) errs.originalValue = 'Obrigatório';
    if (!f.baseDate) errs.baseDate = 'Obrigatório';
    setErrors(errs);
    if (Object.keys(errs).length) return toast.error('Revise os campos indicados');
    setBusy(true);
    const toastId = toast.loading(demand ? 'Salvando valor…' : 'Adicionando valor…');
    try {
      const body = {
        ...f,
        indexCode: f.indexCode || null,
        risk: f.risk || null,
        interestPct: f.interestPct || null,
        penaltyPct: f.penaltyPct || null,
        provisionPct: f.provisionPct || null,
      };
      if (demand) await api.put(`/matters/${matterId}/demands/${demand.id}`, body);
      else await api.post(`/matters/${matterId}/demands`, body);
      toast.success(demand ? 'Valor atualizado.' : 'Valor adicionado.', { id: toastId });
      onSaved();
      editor.commit();
      onClose();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'VALIDATION_ERROR') setErrors(e.fieldErrors);
      applyApiErrors(e, null, toast, toastId);
    } finally {
      setBusy(false);
    }
  };
  const typeOpts = Object.entries(DEMAND_CHARGE_TYPE_LABEL).map(([value, label]) => ({
    value,
    label: `Sobre o valor ${label.toLowerCase()}`,
  }));
  return (
    <Modal
      open
      onClose={requestClose}
      title={demand ? 'Editar valor' : 'Adicionar valor'}
      footer={
        <>
          <Button variant="outline" onClick={requestClose}>
            Cancelar
          </Button>
          <Button loading={busy} onClick={save}>
            Salvar
          </Button>
        </>
      }
    >
      <FormStack>
        <Field label="Matéria" required error={errors.subject} htmlFor="d-subject">
          <TextInput
            id="d-subject"
            value={f.subject}
            invalid={!!errors.subject}
            onChange={(e) => set('subject', e.target.value)}
            placeholder="Ex.: Danos morais"
          />
        </Field>
        <FormRow cols={2}>
          <Field label="Valor original" required error={errors.originalValue}>
            <MoneyInput
              aria-label="Valor original"
              value={f.originalValue}
              invalid={!!errors.originalValue}
              onChange={(v) => set('originalValue', v)}
            />
          </Field>
          <Field label="Data base" required error={errors.baseDate}>
            <DateInput
              aria-label="Data base"
              value={f.baseDate}
              invalid={!!errors.baseDate}
              onChange={(v) => set('baseDate', v)}
            />
          </Field>
        </FormRow>
        <Field
          label="Índice de correção"
          error={errors.indexCode}
          htmlFor="d-index"
          hint={
            f.indexCode && refs && !refs.economicIndexes.find((i) => i.value === f.indexCode)?.hasSeries
              ? 'Este índice ainda não possui série histórica importada; o valor original será mantido.'
              : undefined
          }
        >
          <Select
            id="d-index"
            value={f.indexCode}
            placeholder="Sem correção"
            onChange={(e) => set('indexCode', e.target.value)}
            options={(refs?.economicIndexes ?? []).map((i) => ({
              value: i.value,
              label: i.hasSeries
                ? `${i.label} (até ${i.lastMonth?.split('-').reverse().join('/')})`
                : i.label,
            }))}
          />
        </Field>
        <FormRow cols={2}>
          <Field label="Juros (% ao mês)" error={errors.interestPct} htmlFor="d-int">
            <TextInput
              id="d-int"
              inputMode="decimal"
              value={f.interestPct}
              onChange={(e) => set('interestPct', e.target.value.replace(/[^\d.,]/g, ''))}
              placeholder="0"
            />
          </Field>
          <Field label="Juros incidem" htmlFor="d-int-t">
            <Select
              id="d-int-t"
              value={f.interestType}
              onChange={(e) => set('interestType', e.target.value)}
              options={typeOpts}
            />
          </Field>
          <Field label="Multa (%)" error={errors.penaltyPct} htmlFor="d-pen">
            <TextInput
              id="d-pen"
              inputMode="decimal"
              value={f.penaltyPct}
              onChange={(e) => set('penaltyPct', e.target.value.replace(/[^\d.,]/g, ''))}
              placeholder="0"
            />
          </Field>
          <Field label="Multa incide" htmlFor="d-pen-t">
            <Select
              id="d-pen-t"
              value={f.penaltyType}
              onChange={(e) => set('penaltyType', e.target.value)}
              options={typeOpts}
            />
          </Field>
          <Field label="Risco" htmlFor="d-risk">
            <Select
              id="d-risk"
              value={f.risk}
              placeholder="Não informado"
              onChange={(e) => set('risk', e.target.value)}
              options={(refs?.riskTypes ?? []).map((r) => ({ value: String(r.value), label: r.label }))}
            />
          </Field>
          <Field label="Provisão (%)" error={errors.provisionPct} htmlFor="d-prov">
            <TextInput
              id="d-prov"
              inputMode="decimal"
              value={f.provisionPct}
              onChange={(e) => set('provisionPct', e.target.value.replace(/[^\d.,]/g, ''))}
              placeholder="0"
            />
          </Field>
        </FormRow>
      </FormStack>
    </Modal>
  );
}

/** Página "Valores" do processo: matérias, correção monetária, juros, multa, risco e provisão. */
export default function MatterValuesPage({
  embedded = false,
  canEdit,
}: { embedded?: boolean; canEdit?: boolean } = {}) {
  const { id = '' } = useParams();
  const perms = usePerms();
  const [sp, setSp] = useSearchParams();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const [modal, setModal] = useState<{ demand: DemandRow | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [missing, setMissing] = useState(false);
  const q = useQuery({
    queryKey: ['matters', id, 'demands'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<DemandsResp>(`/matters/${id}/demands`, undefined, { signal }),
  });
  const refs = useQuery({
    queryKey: ['reference', 'demand-types'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<RefTypes>('/reference/demand-types', undefined, { signal }),
    staleTime: 300_000,
  });
  useEffect(() => {
    if (sp.get('add')) {
      setModal({ demand: null });
      setSp(
        (previous) => {
          const next = new URLSearchParams(previous);
          next.delete('add');
          return next;
        },
        { replace: true },
      );
    }
  }, [sp, setSp]);
  const refresh = () => qc.invalidateQueries({ queryKey: ['matters', id] });

  if (q.isLoading) return embedded ? <Spinner /> : <PageLoading />;
  if (q.isError) return <ErrorCard error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data)
    return (
      <EmptyState
        illustration="not-found"
        title="Processo não encontrado"
        description="Ele pode ter sido excluído ou você não tem acesso a ele."
      />
    );
  const { items, totals, matter, lastCorrectedAt } = q.data;
  const editable = !perms.readOnly && (canEdit ?? matter.canEdit ?? false);
  const indexMissing = (d: DemandRow) =>
    d.indexMissing ||
    (!!d.indexCode && refs.data?.economicIndexes.some((i) => i.value === d.indexCode && !i.hasSeries));
  const showMissing = missing || items.some(indexMissing);
  const allCorrected = items.every((d) => d.correctedValue !== null);

  const recalc = async () => {
    setBusy(true);
    const toastId = toast.loading('Atualizando valores…');
    try {
      const r = await api.post<{ indexMissing: boolean }>(`/matters/${id}/demands/recalculate`);
      setMissing(r.indexMissing);
      if (r.indexMissing) toast.warning('Valores atualizados, exceto os que dependem de índices sem série histórica.', { id: toastId });
      else toast.success('Valores atualizados.', { id: toastId });
      refresh();
    } catch (e) {
      toast.error(errorMessage(e), { id: toastId });
    } finally {
      setBusy(false);
    }
  };
  const remove = async (d: DemandRow) => {
    if (
      !(await confirm({
        title: 'Excluir valor?',
        message: `A matéria "${d.subject}" será excluída.`,
        confirmLabel: 'Excluir',
        danger: true,
      }))
    )
      return;
    const toastId = toast.loading('Excluindo valor…');
    try {
      await api.del(`/matters/${id}/demands/${d.id}`);
      toast.success('Valor excluído.', { id: toastId });
      refresh();
    } catch (e) {
      toast.error(errorMessage(e), { id: toastId });
    }
  };

  const actions = (
    <>
      {editable && (
        <>
          <Button variant="outline" loading={busy} disabled={!items.length} onClick={recalc}>
            Atualizar valores
          </Button>
          {embedded
            ? <SectionAction icon="add" label="Adicionar valor" onClick={() => setModal({ demand: null })} />
            : <AddButton label="Adicionar valor" onClick={() => setModal({ demand: null })} />}
        </>
      )}
    </>
  );
  return (
    <div className="space-y-4">
      {!embedded && (
        <>
          <PageActionLink to={`/app/matters/${id}?tab=financial`} icon="arrow_back">Voltar ao processo</PageActionLink>
          <PageHeader title="Valores do processo" subtitle={matter.title} actions={actions} />
        </>
      )}
      <Card
        className={embedded ? flatCard : undefined}
        title="Valores do processo"
        action={embedded && <div className="flex flex-wrap gap-2">{actions}</div>}
      >
        {!embedded && (
          <p className="mt-0 text-sm text-muted-foreground">
            Matérias e pedidos do processo. Os honorários e despesas são apresentados
            separadamente.
          </p>
        )}
        {showMissing && (
          <Banner tone="warning">
            Alguns índices não possuem série histórica disponível. Os valores afetados devem ser conferidos
            antes de utilizar os totais.
          </Banner>
        )}
        {!embedded && (
          <KpiRow>
            <Kpi label="Valor original total" value={formatBRL(totals.original)} />
            <Kpi
              label="Valor corrigido total"
              value={allCorrected && items.length ? formatBRL(totals.corrected) : 'Atualização pendente'}
            />
            <Kpi label="Provisão original" value={formatBRL(totals.provision)} />
          </KpiRow>
        )}
        <Table
          selectionScope={id}
          onBulkComplete={refresh}
          bulkActions={editable ? [{ label: 'Excluir valores', danger: true, run: row => api.del(`/matters/${id}/demands/${row.id}`) }] : []}
          caption="Matérias e valores do processo"
          rows={items}
          rowKey={(d) => d.id}
          columns={[
            {
              key: 'subject',
              header: 'Matéria',
              render: (d) => (
                <span>
                  {d.subject}
                  {indexMissing(d) && (
                    <span className="block text-xs text-destructive">Índice indisponível</span>
                  )}
                </span>
              ),
            },
            { key: 'date', header: 'Data base', width: COLUMN_WIDTH.date, render: (d) => date(d.baseDate) },
            { key: 'index', header: 'Índice', width: COLUMN_WIDTH.short, render: (d) => d.indexCode ?? 'Sem correção' },
            {
              key: 'interest',
              header: 'Juros', width: COLUMN_WIDTH.short,
              render: (d) => (d.interestPct ? `${pct(d.interestPct)} a.m.` : '—'),
            },
            { key: 'penalty', header: 'Multa', width: COLUMN_WIDTH.short, render: (d) => pct(d.penaltyPct) || '—' },
            { key: 'risk', header: 'Risco', width: COLUMN_WIDTH.short, render: (d) => d.riskLabel ?? 'Não informado' },
            {
              key: 'original',
              header: 'Valor original', width: COLUMN_WIDTH.money,
              align: 'right',
              render: (d) => formatBRL(d.originalValue),
            },
            {
              key: 'corrected',
              header: 'Valor corrigido', width: COLUMN_WIDTH.money,
              align: 'right',
              render: (d) =>
                d.correctedValue === null ? 'Ainda não atualizado' : formatBRL(d.correctedValue),
            },
            {
              key: 'provision',
              header: 'Provisão', width: COLUMN_WIDTH.money,
              align: 'right',
              render: (d) => formatBRL(d.provisionValue),
            },
            {
              key: 'correctedProvision',
              header: 'Provisão corrigida', width: COLUMN_WIDTH.money,
              align: 'right',
              render: (d) =>
                d.correctedValue === null ? 'Ainda não atualizada' : formatBRL(d.correctedProvisionValue),
            },
          ]}
          actions={
            editable
              ? (d) => (
                  <>
                    <IconButton
                      label="Editar valor"
                      variant="ghost"
                      onClick={() => setModal({ demand: d })}
                      size="icon-sm"
                    >
                      <Icon name="edit" />
                    </IconButton>
                    <IconButton
                      label="Excluir valor"
                      variant="ghost"
                      onClick={() => remove(d)}
                      size="icon-sm"
                    >
                      <Icon name="delete" />
                    </IconButton>
                  </>
                )
              : undefined
          }
          empty={
            <EmptyState
              compact
              illustration="values"
              title="Nenhum valor cadastrado"
              description="Cadastre as matérias e os pedidos para acompanhar seus valores."
            />
          }
        />
        {!embedded && lastCorrectedAt && (
          <p className="mb-0 text-sm text-muted-foreground">
            Última atualização: {dateTime(lastCorrectedAt)}. Totais de todas as {items.length} matérias.
          </p>
        )}
      </Card>
      {editable && modal && (
        <DemandModal
          matterId={id}
          demand={modal.demand}
          refs={refs.data}
          onClose={() => setModal(null)}
          onSaved={refresh}
        />
      )}
    </div>
  );
}
