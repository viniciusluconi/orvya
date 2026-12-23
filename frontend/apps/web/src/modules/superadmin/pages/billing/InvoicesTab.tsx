import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import {
  Icon,
  activeFilters,
  Autocomplete,
  Badge,
  Banner,
  Button,
  Chip,
  CopyButton,
  DateInput,
  Field,
  FilterButton,
  FilterChips,
  FilterSection,
  FormModal,
  IconButton,
  Kpi,
  KpiRow,
  MoneyInput,
  Pagination,
  SearchBox,
  Select,
  Sub,
  Table,
  Textarea,
  Toolbar,
  useToast,
  type AcOption,
  RowMenu,
  type FilterGroup,
  COLUMN_WIDTH,
} from '@orvya/ui';
import {
  DEFAULT_BILLING_TYPE,
  INVOICE_KIND_LABEL,
  INVOICE_STATUS_LABEL,
  invoiceCreateSchema,
} from '@orvya/shared';
import { api, ApiError } from '@/lib/api';
import { date, money, todayIso } from '@/lib/format';
import { applyApiErrors, onInvalid } from '@/lib/forms';
import {
  adminListing,
  apiQuery,
  CsvButton,
  StatusBadge,
  TenantLink,
  useQueryFilters,
  useSaPerms,
  type AdminPage,
} from '../../ui';
import { InvoiceActionModal, invoiceMenu, type InvoiceAction } from '../../billing/InvoiceActions';
import {
  BILLING_TYPE_OPTIONS,
  billingTypeLabel,
  INVOICE_BILLING_TYPE_OPTIONS,
  OPEN_STATUSES,
  PAID_STATUSES,
  type Invoice,
} from '../../billing/shared';
import { loadTenants } from '../../components/lookups';
import { invoicePath } from '../../paths';
import { FilterSectionLayout } from '../../kit';

// Cobranças da plataforma (provedor de pagamentos) — doc 06 §A.9.2.

const DEFAULTS = {
  status: '',
  tenantId: '',
  tenantLabel: '',
  billingType: '',
  kind: '',
  dueFrom: '',
  dueTo: '',
  paidFrom: '',
  paidTo: '',
  q: '',
};
/** A situação fica no menu lateral, não nos filtros: "Limpar filtros" a mantém. */
const KEEP = ['status'];
/** Campos do painel além dos grupos: escritório (com o nome para a etiqueta) e os períodos de vencimento e pagamento. */
const FIELD_KEYS = ['tenantId', 'tenantLabel', 'dueFrom', 'dueTo', 'paidFrom', 'paidTo'] as const;

/** Menu lateral: situações de uma vez (as antigas "Em aberto" e "Pagas") e cada situação do provedor. */
const STATUS_GROUP: FilterGroup = {
  key: 'status',
  title: 'Situação',
  allLabel: 'Todas as situações',
  options: [
    { value: OPEN_STATUSES.join(','), label: 'Em aberto, em análise ou vencidas' },
    { value: PAID_STATUSES.join(','), label: 'Pagas (confirmadas ou recebidas)' },
    ...Object.entries(INVOICE_STATUS_LABEL).map(([value, label]) => ({ value, label })),
  ],
};
const GROUPS: FilterGroup[] = [
  {
    key: 'billingType',
    title: 'Forma de pagamento',
    allLabel: 'Todas as formas',
    options: INVOICE_BILLING_TYPE_OPTIONS,
  },
  {
    key: 'kind',
    title: 'Tipo',
    allLabel: 'Todos os tipos',
    options: Object.entries(INVOICE_KIND_LABEL).map(([value, label]) => ({ value, label })),
  },
];

/** "de 01/11/2026 até 30/11/2026", "a partir de …" ou "até …" (vazio sem datas). */
const periodText = (from?: string, to?: string) =>
  from && to
    ? `${date(from)} a ${date(to)}`
    : from
      ? `a partir de ${date(from)}`
      : to
        ? `até ${date(to)}`
        : '';

/** Escritório e períodos no painel único de filtros das cobranças. */
function invoiceFields(draft: Record<string, string>, set: (patch: Record<string, string>) => void) {
  return (
    <>
      <FilterSection title="Escritório">
        <Autocomplete
          aria-label="Escritório"
          placeholder="Todos"
          value={
            draft.tenantId
              ? { id: draft.tenantId, label: draft.tenantLabel || 'Escritório selecionado' }
              : null
          }
          onChange={(o) => set({ tenantId: o?.id ?? '', tenantLabel: o?.label ?? '' })}
          load={loadTenants}
        />
      </FilterSection>
      <FilterSection title="Vencimento">
        <div className="grid grid-cols-2 gap-2">
          <DateInput
            aria-label="Vencimento a partir de"
            placeholder="De"
            value={draft.dueFrom || null}
            onChange={(v) => set({ dueFrom: v ?? '' })}
          />
          <DateInput
            aria-label="Vencimento até"
            placeholder="Até"
            value={draft.dueTo || null}
            onChange={(v) => set({ dueTo: v ?? '' })}
          />
        </div>
      </FilterSection>
      <FilterSection title="Pagamento">
        <div className="grid grid-cols-2 gap-2">
          <DateInput
            aria-label="Pagamento a partir de"
            placeholder="De"
            value={draft.paidFrom || null}
            onChange={(v) => set({ paidFrom: v ?? '' })}
          />
          <DateInput
            aria-label="Pagamento até"
            placeholder="Até"
            value={draft.paidTo || null}
            onChange={(v) => set({ paidTo: v ?? '' })}
          />
        </div>
      </FilterSection>
    </>
  );
}

type InvoicePage = AdminPage<Invoice> & {
  totals?: { gross: string; paid: string; open: string };
  mode?: string;
};

/** Faturas da assinatura Orvya (cobrança da plataforma aos escritórios), separadas por situação no menu lateral. `?new=invoice` abre a cobrança avulsa. */
export function InvoicesTab() {
  const f = useQueryFilters(DEFAULTS, KEEP);
  const perms = useSaPerms();
  const navigate = useNavigate();
  const [act, setAct] = useState<{ inv: Invoice; a: InvoiceAction } | null>(null);
  const [params, setParams] = useSearchParams();
  const creating = params.get('new') === 'invoice';
  const setCreating = (open: boolean) =>
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        if (open) next.set('new', 'invoice');
        else next.delete('new');
        return next;
      },
      { replace: true },
    );
  // O nome do escritório só serve à etiqueta do filtro; a API recebe o código.
  const { tenantLabel, ...filters } = f.values;
  const query = apiQuery(filters);
  const q = useQuery({
    queryKey: ['sa', 'invoices', query],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<InvoicePage>('/superadmin/invoices', query, { signal }),
    placeholderData: keepPreviousData,
  });
  const status = useQuery({
    queryKey: ['sa', 'asaas-status'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<{ mode: string }>('/superadmin/billing/asaas/webhook-status', undefined, { signal }),
    staleTime: 60_000,
    retry: false,
  });
  const mode = q.data?.mode ?? status.data?.mode;

  const t = q.data?.totals;
  // A situação do menu lateral não conta como filtro: sem cobranças nela, o vazio diz isso, e não que nada foi emitido.
  const listing = adminListing(q, f, {
    title: f.values.status ? 'Nenhuma cobrança nesta situação' : 'Nenhuma cobrança emitida ainda',
    illustration: 'invoice',
  });
  const due = periodText(f.values.dueFrom, f.values.dueTo);
  const paid = periodText(f.values.paidFrom, f.values.paidTo);
  const applied =
    activeFilters(GROUPS, f.values).length + [f.values.tenantId, due, paid].filter(Boolean).length;

  return (
    <>
      {mode === 'SIMULATED' && (
        <Banner tone="info" title="Ambiente de testes" className="mb-4">
          Os pagamentos são fictícios e servem para conferir os fluxos.
        </Banner>
      )}
      {mode === 'DISCONNECTED' && (
        <Banner tone="warning" title="Cobrança desconectada" className="mb-4">
          Reconecte o Asaas da plataforma em Integrações para emitir novas cobranças. O histórico está
          preservado.
        </Banner>
      )}
      <FilterSectionLayout
        group={STATUS_GROUP}
        value={f.values.status}
        onChange={(status) => f.set({ status })}
      >
        <Toolbar>
          <FilterButton
            title="Filtros das cobranças"
            groups={GROUPS}
            fields={invoiceFields}
            fieldKeys={FIELD_KEYS}
            value={f.values}
            count={applied}
            onApply={(next) => f.set(next)}
          />
          <SearchBox
            inputLabel="Buscar cobranças"
            value={f.values.q}
            onCommit={(value) => f.set({ q: value })}
          />
          {f.hasFilters && (
            <Button variant="link" size="sm" onClick={f.clear}>
              Limpar filtros
            </Button>
          )}
          <div className="ml-auto">
            <CsvButton path="/superadmin/invoices/export.csv" query={query} name="cobrancas" />
          </div>
        </Toolbar>
        <FilterChips
          className="-mt-2 mb-4"
          groups={GROUPS}
          value={f.values}
          onRemove={(key) => f.set({ [key]: null })}
        >
          {f.values.tenantId && (
            <Chip
              filter
              onRemove={() => f.set({ tenantId: null, tenantLabel: null })}
            >{`Escritório: ${tenantLabel || 'escritório selecionado'}`}</Chip>
          )}
          {due && (
            <Chip filter onRemove={() => f.set({ dueFrom: null, dueTo: null })}>{`Vencimento: ${due}`}</Chip>
          )}
          {paid && (
            <Chip
              filter
              onRemove={() => f.set({ paidFrom: null, paidTo: null })}
            >{`Pagamento: ${paid}`}</Chip>
          )}
        </FilterChips>
        {t && (
          <KpiRow label="Totais das cobranças filtradas" className="mb-5">
            <Kpi label="Total bruto" value={money(t.gross)} />
            <Kpi label="Total pago" value={money(t.paid)} />
            <Kpi label="Em aberto" value={money(t.open)} />
          </KpiRow>
        )}
        <Table<Invoice>
          caption="Cobranças"
          {...listing.table}
          rowKey={(r) => r.id}
          onRowClick={(r) => navigate(invoicePath(r.id))}
          rowLabel={(r) =>
            `Abrir cobrança: ${r.description ?? INVOICE_KIND_LABEL[r.kind]}${r.tenant ? ` · ${r.tenant.name}` : ''}`
          }
          columns={[
            {
              key: 'due',
              header: 'Vencimento',
              width: COLUMN_WIDTH.date,
              render: (r) => (
                <span className={r.status === 'OVERDUE' ? 'text-destructive' : undefined}>
                  {date(r.dueDate)}
                </span>
              ),
            },
            {
              key: 'tenant',
              header: 'Escritório',
              render: (r) => (
                <span className="font-medium">
                  <TenantLink tenant={r.tenant} />
                </span>
              ),
            },
            {
              key: 'desc',
              width: COLUMN_WIDTH.secondary,
              header: 'Descrição / tipo',
              render: (r) => (
                <div>
                  {r.description ?? INVOICE_KIND_LABEL[r.kind]}
                  {r.kind !== 'SUBSCRIPTION' && (
                    <>
                      {' '}
                      {/* O tipo da fatura (e não a situação): o selo com o tom direto, o mesmo da aba Cobrança do escritório. */}
                      <Badge tone="info">{INVOICE_KIND_LABEL[r.kind] ?? r.kind}</Badge>
                    </>
                  )}
                </div>
              ),
            },
            {
              key: 'value',
              header: 'Valor',
              width: 160,
              align: 'right',
              render: (r) => (
                <div>
                  {money(r.value)}
                  {r.receivedValue ? (
                    <Sub>recebido {money(r.receivedValue)}</Sub>
                  ) : (
                    r.netValue && <Sub>líquido {money(r.netValue)}</Sub>
                  )}
                </div>
              ),
            },
            {
              key: 'status',
              header: 'Status',
              width: COLUMN_WIDTH.status,
              render: (r) => (
                <StatusBadge
                  kind="invoice"
                  status={r.status}
                  label={
                    r.issuanceStatus === 'VERIFYING'
                      ? 'Emissão em verificação'
                      : r.issuanceStatus === 'FAILED'
                        ? 'Emissão não concluída'
                        : undefined
                  }
                />
              ),
            },
            {
              key: 'type',
              header: 'Forma',
              width: 96,
              render: (r) => billingTypeLabel(r.billingType),
            },
            {
              key: 'paid',
              header: 'Pago em',
              width: COLUMN_WIDTH.date,
              render: (r) => date(r.paidAt) || '—',
            },
          ]}
          actions={(r) => (
            <>
              {r.invoiceUrl && (
                <IconButton
                  label="Abrir link da fatura"
                  onClick={() => window.open(r.invoiceUrl!, '_blank', 'noopener')}
                >
                  <Icon name="external-link" />
                </IconButton>
              )}
              <CopyButton iconOnly text={r.invoiceUrl} label="Copiar link" message="Link copiado." />
              <RowMenu
                label="Mais ações"
                items={[
                  { label: 'Abrir', onClick: () => navigate(invoicePath(r.id)) },
                  ...invoiceMenu(r, (a) => setAct({ inv: r, a }), { canBilling: perms.canBilling, mode }),
                ]}
              />
            </>
          )}
        />
        {listing.pagination && <Pagination {...listing.pagination} />}
      </FilterSectionLayout>
      <InvoiceActionModal invoice={act?.inv ?? null} action={act?.a ?? null} onClose={() => setAct(null)} />
      {creating && <NewInvoiceModal onClose={() => setCreating(false)} />}
    </>
  );
}

type NewForm = z.input<typeof invoiceCreateSchema>;
const pendingInvoiceIntents = new Map<string, NewForm>();

function NewInvoiceModal({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const perms = useSaPerms();
  const intentKey = `sa.invoice-intent.${perms.userId}`;
  const [savedIntent] = useState<NewForm | null>(() => {
    try {
      const parsed = invoiceCreateSchema.safeParse(JSON.parse(sessionStorage.getItem(intentKey) ?? 'null'));
      return parsed.success ? parsed.data : (pendingInvoiceIntents.get(intentKey) ?? null);
    } catch {
      return pendingInvoiceIntents.get(intentKey) ?? null;
    }
  });
  const [operationId] = useState(() => savedIntent?.operationId ?? crypto.randomUUID());
  const [tenant, setTenant] = useState<AcOption | null>(
    savedIntent ? { id: savedIntent.tenantId, label: 'Escritório da emissão anterior' } : null,
  );
  const { register, control, handleSubmit, setError, setValue, formState } = useForm<NewForm>({
    resolver: zodResolver(invoiceCreateSchema),
    defaultValues: savedIntent ?? {
      operationId,
      tenantId: '',
      value: '',
      dueDate: todayIso(),
      description: '',
      billingType: DEFAULT_BILLING_TYPE,
    },
  });
  const e = formState.errors;
  const m = useMutation({
    mutationFn: (body: NewForm) => {
      const intent = { ...body, operationId };
      pendingInvoiceIntents.set(intentKey, intent);
      try {
        sessionStorage.setItem(intentKey, JSON.stringify(intent));
      } catch {
        /* private storage: retain the intent in memory */
      }
      return api.post<Invoice>('/superadmin/invoices', intent);
    },
    onMutate: () => toast.loading('Criando cobrança…'),
    onSuccess: (inv, _v, id) => {
      pendingInvoiceIntents.delete(intentKey);
      try {
        sessionStorage.removeItem(intentKey);
      } catch {
        /* no browser storage */
      }
      if (inv.issuanceStatus === 'VERIFYING')
        toast.warning('Emissão em verificação. Acompanhe esta mesma cobrança.', { id });
      else if (inv.issuanceStatus === 'FAILED')
        toast.error(inv.failureReason ?? 'Emissão recusada. Corrija os dados e tente uma nova emissão.', {
          id,
        });
      else toast.success('Cobrança criada.', { id });
      qc.invalidateQueries({ queryKey: ['sa', 'invoices'] });
      onClose();
      navigate(invoicePath(inv.id));
    },
    onError: (err, _v, id) => {
      if (
        err instanceof ApiError &&
        err.code === 'ISSUANCE_INTENT_CHANGED' &&
        typeof err.details?.invoiceId === 'string'
      ) {
        pendingInvoiceIntents.delete(intentKey);
        try {
          sessionStorage.removeItem(intentKey);
        } catch {
          /* no browser storage */
        }
        toast.warning(
          'Esta intenção já foi aceita. Abrindo a cobrança existente para conferir o resultado.',
          { id },
        );
        onClose();
        navigate(invoicePath(String(err.details.invoiceId)));
      } else applyApiErrors(err, setError, toast, id);
    },
  });
  return (
    <FormModal
      open
      onClose={onClose}
      title="Adicionar cobrança avulsa"
      confirmLabel="Criar cobrança"
      loading={m.isPending}
      onConfirm={handleSubmit((v) => m.mutate(v), onInvalid(toast))}
      size="medium"
    >
      {savedIntent && (
        <p role="status">
          Retomando a emissão anterior. A mesma identificação será reutilizada para evitar duplicidade.
        </p>
      )}
      <Field label="Escritório" required error={e.tenantId?.message}>
        <Autocomplete
          aria-label="Escritório"
          value={tenant}
          onChange={(o) => {
            setTenant(o);
            setValue('tenantId', o?.id ?? '', { shouldValidate: true });
          }}
          load={loadTenants}
          placeholder="Busque o escritório"
          invalid={!!e.tenantId}
        />
      </Field>
      <div className="grid-2">
        <Field label="Valor" required error={e.value?.message}>
          <Controller
            control={control}
            name="value"
            render={({ field }) => (
              <MoneyInput
                aria-label="Valor"
                value={field.value as string}
                onChange={(v) => field.onChange(v ?? '')}
                invalid={!!e.value}
              />
            )}
          />
        </Field>
        <Field label="Vencimento" required error={e.dueDate?.message}>
          <Controller
            control={control}
            name="dueDate"
            render={({ field }) => (
              <DateInput
                value={field.value || null}
                onChange={(v) => field.onChange(v ?? '')}
                invalid={!!e.dueDate}
              />
            )}
          />
        </Field>
      </div>
      <Field label="Forma de pagamento" required>
        <Select aria-label="Forma de pagamento" options={BILLING_TYPE_OPTIONS} {...register('billingType')} />
      </Field>
      <Field label="Descrição" required error={e.description?.message}>
        <Textarea
          aria-label="Descrição"
          maxLength={500}
          {...register('description')}
          invalid={!!e.description}
        />
      </Field>
    </FormModal>
  );
}
