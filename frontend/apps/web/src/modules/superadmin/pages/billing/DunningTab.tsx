import { COLUMN_WIDTH } from '@orvya/ui';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { billingPath, officePath } from '../../paths';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Button,
  Field,
  FilterButton,
  FilterChips,
  FormModal,
  Pagination,
  Table,
  TextInput,
  Textarea,
  Toolbar,
  useToast,
  type FilterGroup,
} from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { date, dateTime, money, plural } from '@/lib/format';
import {
  adminListing,
  apiQuery,
  StatusBadge,
  TenantLink,
  useQueryFilters,
  useSaPerms,
  type AdminPage,
} from '../../ui';
import { usePlanOptions } from '../../components/tenant';
import { FilterSectionLayout } from '../../kit';

// Inadimplência — doc 06 §A.8 e §A.9.6.

interface Row {
  tenant: { id: string; name: string; status: string };
  plan: { code: string } | null;
  subscriptionId: string;
  overdueValue: string;
  oldestDueDate: string | null;
  daysOverdue: number;
  stage: number;
  stageLabel: string;
  nextAction: string | null;
  pausedUntil: string | null;
  lastContactAt: string | null;
}
const DEFAULTS = { stage: '', overdueRange: '', plan: '' };
/** A etapa da cobrança fica no menu lateral, não nos filtros: "Limpar filtros" a mantém. */
const KEEP = ['stage'];
const STAGES = ['Sem pendência', '1º aviso', '2º aviso', 'Aviso de suspensão', 'Suspenso', 'Cancelado'];
const STAGE_GROUP: FilterGroup = {
  key: 'stage',
  title: 'Etapa da cobrança',
  allLabel: 'Todas as etapas',
  options: STAGES.map((label, i) => ({ value: String(i), label })),
};
const OVERDUE_RANGES = ['1-5', '6-15', '16-30', '31-60', '60+'].map((v) => ({
  value: v,
  label: v === '60+' ? 'Mais de 60 dias' : `${v.replace('-', ' a ')} dias`,
}));

/** Inadimplência: escritórios com pagamento em atraso, separados por etapa da cobrança no menu lateral, e o que fazer com cada um. As regras ficam na aba Regras. */
export function DunningTab() {
  const f = useQueryFilters(DEFAULTS, KEEP);
  const perms = useSaPerms();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const query = apiQuery(f.values);
  const q = useQuery({
    queryKey: ['sa', 'dunning', query],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<AdminPage<Row>>('/superadmin/dunning', query, { signal }),
    placeholderData: keepPreviousData,
  });
  const plans = usePlanOptions();
  const [pause, setPause] = useState<Row | null>(null);
  const [reactivation, setReactivation] = useState<Row | null>(null);
  const [graceDays, setGraceDays] = useState('7');
  const [suspend, setSuspend] = useState<Row | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ['sa', 'dunning'] });
  // A etapa do menu lateral não conta como filtro: sem escritórios nela, o vazio diz isso, e não que ninguém está em atraso.
  const listing = adminListing(q, f, {
    title: f.values.stage ? 'Nenhum escritório nesta etapa' : 'Nenhum escritório inadimplente no momento',
    illustration: 'alerts-ok',
  });
  const groups: FilterGroup[] = [
    { key: 'overdueRange', title: 'Dias de atraso', allLabel: 'Qualquer atraso', options: OVERDUE_RANGES },
    {
      key: 'plan',
      title: 'Plano',
      allLabel: plans.isError ? 'Todos (não foi possível carregar os planos)' : 'Todos os planos',
      options: plans.options.map((p) => ({ value: p.value, label: p.label })),
    },
  ];

  const reactivate = useMutation({
    mutationFn: (r: Row) =>
      api.post(`/superadmin/tenants/${r.tenant.id}/reactivate`, { graceDays: Number(graceDays) }),
    onMutate: () => toast.loading('Reativando escritório…'),
    onSuccess: (_r, _v, id) => {
      toast.success(
        Number(graceDays)
          ? `Escritório reativado com carência de ${plural(Number(graceDays), 'dia', 'dias')}.`
          : 'Escritório reativado sem carência.',
        { id },
      );
      setReactivation(null);
      refresh();
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });

  return (
    <>
      <FilterSectionLayout group={STAGE_GROUP} value={f.values.stage} onChange={(stage) => f.set({ stage })}>
        <Toolbar>
          <FilterButton
            title="Filtros da inadimplência"
            groups={groups}
            value={f.values}
            onApply={(next) => f.set(next)}
          />
          {f.hasFilters && (
            <Button variant="link" size="sm" onClick={f.clear}>
              Limpar filtros
            </Button>
          )}
        </Toolbar>
        <FilterChips
          className="-mt-2 mb-4"
          groups={groups}
          value={f.values}
          onRemove={(key) => f.set({ [key]: null })}
        />
        <Table<Row>
          caption="Escritórios inadimplentes"
          {...listing.table}
          rowKey={(r) => r.subscriptionId}
          columns={[
            {
              key: 'tenant',
              header: 'Escritório',
              render: (r) => (
                <span className="row">
                  <span className="font-medium">
                    <TenantLink tenant={r.tenant} />
                  </span>
                  <StatusBadge status={r.tenant.status} />
                </span>
              ),
            },
            { key: 'plan', header: 'Plano', width: 128, render: (r) => r.plan?.code ?? '—' },
            {
              key: 'value',
              header: 'Valor vencido',
              width: COLUMN_WIDTH.money,
              align: 'right',
              render: (r) => money(r.overdueValue),
            },
            {
              key: 'oldest',
              header: 'Fatura mais antiga',
              width: 176,
              render: (r) =>
                r.oldestDueDate ? `${date(r.oldestDueDate)} (${plural(r.daysOverdue, 'dia', 'dias')})` : '—',
            },
            {
              key: 'stage',
              header: 'Etapa',
              width: COLUMN_WIDTH.status,
              render: (r) => STAGES[r.stage] ?? r.stageLabel,
            },
            { key: 'next', width: 160, header: 'Próxima ação', render: (r) => r.nextAction ?? '—' },
            {
              key: 'paused',
              header: 'Pausada até',
              width: COLUMN_WIDTH.date,
              render: (r) => (r.pausedUntil ? date(r.pausedUntil) : '—'),
            },
            {
              key: 'contact',
              header: 'Último contato',
              width: COLUMN_WIDTH.dateTime,
              render: (r) => (r.lastContactAt ? dateTime(r.lastContactAt) : '—'),
            },
          ]}
          rowMenuLabel={(r) => `Ações para ${r.tenant.name}`}
          rowMenu={(r) => [
            {
              label: 'Abrir escritório',
              onClick: () => navigate(officePath(r.tenant.id)),
              hidden: !perms.canClients,
            },
            {
              label: 'Selecionar cobrança para reenviar',
              onClick: () =>
                navigate(
                  billingPath('invoices', {
                    tenantId: r.tenant.id,
                    tenantLabel: r.tenant.name,
                    status: 'OVERDUE',
                  }),
                ),
              hidden: !perms.canBilling,
            },
            { label: 'Pausar cobrança automática', onClick: () => setPause(r), hidden: !perms.canBilling },
            {
              label: 'Suspender agora',
              onClick: () => setSuspend(r),
              hidden: !perms.canWrite || !perms.canClients || r.tenant.status === 'SUSPENDED',
              danger: true,
            },
            {
              label: 'Reativar com carência',
              onClick: () => {
                setGraceDays('7');
                setReactivation(r);
              },
              hidden: !perms.canBilling || r.tenant.status !== 'SUSPENDED',
            },
          ]}
        />
        {listing.pagination && <Pagination {...listing.pagination} />}
      </FilterSectionLayout>
      {reactivation && (
        <FormModal
          open
          title={`Reativar ${reactivation.tenant.name}`}
          confirmLabel="Reativar escritório"
          onClose={() => setReactivation(null)}
          loading={reactivate.isPending}
          disabled={!/^\d+$/.test(graceDays) || Number(graceDays) > 60}
          onConfirm={() => reactivate.mutate(reactivation)}
        >
          <Field
            label="Carência em dias"
            hint="De 0 a 60 dias. Sete dias são sugeridos; revise antes de confirmar."
          >
            <TextInput
              aria-label="Carência em dias"
              type="number"
              min={0}
              max={60}
              value={graceDays}
              onChange={(event) => setGraceDays(event.target.value)}
            />
          </Field>
        </FormModal>
      )}
      {pause && <PauseModal row={pause} onClose={() => setPause(null)} onDone={refresh} />}
      {suspend && <SuspendModal row={suspend} onClose={() => setSuspend(null)} onDone={refresh} />}
    </>
  );
}

function PauseModal({ row, onClose, onDone }: { row: Row; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [days, setDays] = useState('7');
  const [reason, setReason] = useState('');
  const m = useMutation({
    mutationFn: () =>
      api.post<{ dunningPausedUntil: string }>(`/superadmin/dunning/${row.tenant.id}/pause`, {
        days: Number(days),
        reason,
      }),
    onMutate: () => toast.loading('Pausando cobrança automática…'),
    onSuccess: (r, _v, id) => {
      toast.success(`Cobrança automática pausada até ${date(r.dunningPausedUntil)}.`, { id });
      onDone();
      onClose();
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const n = Number(days);
  return (
    <FormModal
      open
      onClose={onClose}
      title="Pausar cobrança automática?"
      confirmLabel="Pausar"
      onConfirm={() => m.mutate()}
      loading={m.isPending}
      disabled={!reason.trim() || !(n >= 1 && n <= 60)}
    >
      <p className="m-0">
        Os avisos e a suspensão automática de <strong>{row.tenant.name}</strong> ficarão pausados pelo período
        informado.
      </p>
      <Field label="Dias" required error={n >= 1 && n <= 60 ? undefined : 'Informe de 1 a 60 dias.'}>
        <TextInput
          aria-label="Dias"
          type="number"
          min={1}
          max={60}
          value={days}
          onChange={(e) => setDays(e.target.value)}
        />
      </Field>
      <Field label="Motivo" required>
        <Textarea
          aria-label="Motivo"
          maxLength={500}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </Field>
    </FormModal>
  );
}

function SuspendModal({ row, onClose, onDone }: { row: Row; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [detail, setDetail] = useState('');
  const m = useMutation({
    mutationFn: () =>
      api.post(`/superadmin/tenants/${row.tenant.id}/suspend`, {
        reason: 'DELINQUENCY',
        detail: detail || null,
        notify: true,
      }),
    onMutate: () => toast.loading('Suspendendo escritório…'),
    onSuccess: (_r, _v, id) => {
      toast.success('Escritório suspenso.', { id });
      onDone();
      onClose();
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  return (
    <FormModal
      open
      onClose={onClose}
      title="Suspender escritório?"
      danger
      confirmLabel="Suspender"
      onConfirm={() => m.mutate()}
      loading={m.isPending}
    >
      <p className="m-0">
        <strong>{row.tenant.name}</strong> ficará em modo somente leitura para administradores e bloqueado
        para os demais usuários. Os administradores serão notificados por e-mail.
      </p>
      <Field label="Detalhe">
        <Textarea aria-label="Detalhe" value={detail} onChange={(e) => setDetail(e.target.value)} />
      </Field>
    </FormModal>
  );
}
