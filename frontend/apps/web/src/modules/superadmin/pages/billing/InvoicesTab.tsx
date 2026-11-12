import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { Icon, Autocomplete, Banner, Button, DateInput, Disclosure, Dropdown, Field, FormModal, IconButton, Kpi, KpiRow, MoneyInput, Pagination, SearchBox, Select, Sub, Table, Textarea, Toolbar, useToast, type AcOption, COLUMN_WIDTH } from '@orvya/ui';
import { DEFAULT_BILLING_TYPE, INVOICE_KIND_LABEL, INVOICE_STATUS_LABEL, invoiceCreateSchema } from '@orvya/shared';
import { api, ApiError } from '@/lib/api';
import { date, money, todayIso } from '@/lib/format';
import { applyApiErrors, onInvalid } from '@/lib/forms';
import { adminListing, apiQuery, CsvButton, StatusBadge, TenantLink, useQueryFilters, useSaPerms, type AdminPage } from '../../ui';
import { InvoiceActionModal, invoiceMenu, type InvoiceAction } from '../../billing/InvoiceActions';
import { BILLING_TYPE_OPTIONS, billingTypeLabel, INVOICE_BILLING_TYPE_OPTIONS, CopyButton, FilterItem, type Invoice } from '../../billing/shared';
import { loadTenants } from '../../components/lookups';
import { invoicePath } from '../../paths';

// Cobranças da plataforma (provedor de pagamentos) — doc 06 §A.9.2.

const DEFAULTS = { status: '', tenantId: '', billingType: '', kind: '', dueFrom: '', dueTo: '', paidFrom: '', paidTo: '', q: '' };
const SHORTCUTS: [string, string][] = [
  ['Em aberto', 'PENDING,AWAITING_RISK_ANALYSIS,OVERDUE'],
  ['Vencidas', 'OVERDUE'],
  ['Pagas', 'CONFIRMED,RECEIVED,RECEIVED_IN_CASH'],
];

type InvoicePage = AdminPage<Invoice> & { totals?: { gross: string; paid: string; open: string }; mode?: string };

/** Faturas da assinatura Orvya (cobrança da plataforma aos escritórios). `?new=invoice` abre a cobrança avulsa. */
export function InvoicesTab() {
  const f = useQueryFilters(DEFAULTS);
  const perms = useSaPerms();
  const navigate = useNavigate();
  const [act, setAct] = useState<{ inv: Invoice; a: InvoiceAction } | null>(null);
  const [params, setParams] = useSearchParams();
  const creating = params.get('new') === 'invoice';
  const setCreating = (open: boolean) => setParams((previous) => { const next = new URLSearchParams(previous); if (open) next.set('new', 'invoice'); else next.delete('new'); return next; }, { replace: true });
  const query = apiQuery({ ...f.values });
  const q = useQuery({ queryKey: ['sa', 'invoices', query], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<InvoicePage>('/superadmin/invoices', query, { signal }), placeholderData: keepPreviousData });
  const status = useQuery({ queryKey: ['sa', 'asaas-status'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<{ mode: string }>('/superadmin/billing/asaas/webhook-status', undefined, { signal }), staleTime: 60_000, retry: false });
  const mode = q.data?.mode ?? status.data?.mode;
  const [tenantOpt, setTenantOpt] = useState<AcOption | null>(null);

  const statusOptions = useMemo(() => Object.entries(INVOICE_STATUS_LABEL).map(([value, label]) => ({ value, label })), []);
  const t = q.data?.totals;
  const listing = adminListing(q, f, { title: 'Nenhuma cobrança emitida ainda.', illustration: 'invoice' });

  return (
    <>
      {mode === 'SIMULATED' && <Banner tone="info" title="Ambiente de testes">Os pagamentos são fictícios e servem para conferir os fluxos.</Banner>}
      {mode === 'DISCONNECTED' && <Banner tone="warning" title="Cobrança desconectada">Reconecte o Asaas da plataforma em Integrações para emitir novas cobranças. O histórico está preservado.</Banner>}
      <div className="row mb-4">
        {SHORTCUTS.map(([label, v]) => (
          <Button key={label} size="sm" aria-pressed={f.values.status === v} variant={f.values.status === v ? 'default' : 'outline'} onClick={() => f.set({ status: f.values.status === v ? null : v })}>
            {label}
          </Button>
        ))}
      </div>
      <Toolbar className="items-end">
        <FilterItem label="Status">
          <Select aria-label="Status" placeholder="Todos" value={SHORTCUTS.some(([, v]) => v === f.values.status) ? '' : f.values.status} onChange={(e) => f.set({ status: e.target.value })} options={statusOptions} />
        </FilterItem>
        <FilterItem label="Escritório" width={220}>
          <Autocomplete
            aria-label="Escritório"
            value={tenantOpt ?? (f.values.tenantId ? { id: f.values.tenantId, label: 'Escritório selecionado' } : null)}
            onChange={(o) => {
              setTenantOpt(o);
              f.set({ tenantId: o?.id ?? null });
            }}
            load={loadTenants}
            placeholder="Todos"
          />
        </FilterItem>
        <FilterItem label="Forma">
          <Select aria-label="Forma" placeholder="Todas" value={f.values.billingType} onChange={(e) => f.set({ billingType: e.target.value })} options={INVOICE_BILLING_TYPE_OPTIONS} />
        </FilterItem>
        <FilterItem label="Tipo" width={150}>
          <Select aria-label="Tipo" placeholder="Todos" value={f.values.kind} onChange={(e) => f.set({ kind: e.target.value })} options={Object.entries(INVOICE_KIND_LABEL).map(([value, label]) => ({ value, label }))} />
        </FilterItem>
        <SearchBox type="search" inputLabel="Buscar cobranças" value={f.values.q} onCommit={(value) => f.set({ q: value })} />
        {f.hasFilters && (
          <Button variant="link" onClick={() => { setTenantOpt(null); f.clear(); }}>
            Limpar filtros
          </Button>
        )}
        <div className="ml-auto"><CsvButton path="/superadmin/invoices/export.csv" query={query} name="cobrancas" /></div>
      </Toolbar>
      <Disclosure keepMounted defaultOpen={!!(f.values.dueFrom || f.values.dueTo || f.values.paidFrom || f.values.paidTo)} title="Filtrar por período" className="mb-4">
        <Toolbar className="mb-0 items-end">
          <FilterItem label="Vencimento de" width={150}>
            <DateInput value={f.values.dueFrom || null} onChange={(v) => f.set({ dueFrom: v })} placeholder="dd/mm/aaaa" />
          </FilterItem>
          <FilterItem label="até" width={150}>
            <DateInput value={f.values.dueTo || null} onChange={(v) => f.set({ dueTo: v })} placeholder="dd/mm/aaaa" />
          </FilterItem>
          <FilterItem label="Pago de" width={150}>
            <DateInput value={f.values.paidFrom || null} onChange={(v) => f.set({ paidFrom: v })} placeholder="dd/mm/aaaa" />
          </FilterItem>
          <FilterItem label="até" width={150}>
            <DateInput value={f.values.paidTo || null} onChange={(v) => f.set({ paidTo: v })} placeholder="dd/mm/aaaa" />
          </FilterItem>
        </Toolbar>
      </Disclosure>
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
        rowLabel={(r) => `Abrir cobrança: ${r.description ?? INVOICE_KIND_LABEL[r.kind]}${r.tenant ? ` · ${r.tenant.name}` : ''}`}
        columns={[
          { key: 'due', header: 'Vencimento', width: COLUMN_WIDTH.date, render: (r) => <span className={r.status === 'OVERDUE' ? 'text-destructive' : undefined}>{date(r.dueDate)}</span> },
          { key: 'tenant', header: 'Escritório', render: (r) => <TenantLink tenant={r.tenant} /> },
          {
            key: 'desc',
            header: 'Descrição / tipo',
            render: (r) => (
              <div>
                {r.description ?? INVOICE_KIND_LABEL[r.kind]}
                {r.kind !== 'SUBSCRIPTION' && (
                  <>
                    {' '}
                    <StatusBadge kind="generic" status="QUEUED" label={INVOICE_KIND_LABEL[r.kind]} />
                  </>
                )}
              </div>
            ),
          },
          {
            key: 'value',
            header: 'Valor', width: COLUMN_WIDTH.money,
            align: 'right',
            render: (r) => (
              <div>
                {money(r.value)}
                {r.netValue && <Sub>líquido {money(r.netValue)}</Sub>}
              </div>
            ),
          },
          { key: 'status', header: 'Status', width: COLUMN_WIDTH.status, render: (r) => <StatusBadge kind="invoice" status={r.status} label={r.issuanceStatus === 'VERIFYING' ? 'Emissão em verificação' : r.issuanceStatus === 'FAILED' ? 'Emissão não concluída' : undefined} /> },
          { key: 'type', header: 'Forma', width: COLUMN_WIDTH.short, render: (r) => billingTypeLabel(r.billingType) },
          { key: 'paid', header: 'Pago em', width: COLUMN_WIDTH.date, render: (r) => date(r.paidAt) || '—' },
        ]}
        actions={(r) => (
          <>
            {r.invoiceUrl && (
              <IconButton label="Abrir link da fatura" onClick={() => window.open(r.invoiceUrl!, '_blank', 'noopener')}>
                <Icon name="open_in_new" />
              </IconButton>
            )}
            <CopyButton text={r.invoiceUrl} label="Copiar link" />
            <Dropdown
              align="end"
              trigger={(p) => (
                <IconButton label="Mais ações" {...p}>
                  <Icon name="more_vert" />
                </IconButton>
              )}
              items={[{ label: 'Abrir', onClick: () => navigate(invoicePath(r.id)) }, ...invoiceMenu(r, (a) => setAct({ inv: r, a }), { canBilling: perms.canBilling, mode })]}
            />
          </>
        )}
      />
      {listing.pagination && <Pagination {...listing.pagination} />}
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
    try { const parsed = invoiceCreateSchema.safeParse(JSON.parse(sessionStorage.getItem(intentKey) ?? 'null')); return parsed.success ? parsed.data : pendingInvoiceIntents.get(intentKey) ?? null; } catch { return pendingInvoiceIntents.get(intentKey) ?? null; }
  });
  const [operationId] = useState(() => savedIntent?.operationId ?? crypto.randomUUID());
  const [tenant, setTenant] = useState<AcOption | null>(savedIntent ? { id: savedIntent.tenantId, label: 'Escritório da emissão anterior' } : null);
  const { register, control, handleSubmit, setError, setValue, formState } = useForm<NewForm>({
    resolver: zodResolver(invoiceCreateSchema),
    defaultValues: savedIntent ?? { operationId, tenantId: '', value: '', dueDate: todayIso(), description: '', billingType: DEFAULT_BILLING_TYPE },
  });
  const e = formState.errors;
  const m = useMutation({
    mutationFn: (body: NewForm) => { const intent = { ...body, operationId }; pendingInvoiceIntents.set(intentKey, intent); try { sessionStorage.setItem(intentKey, JSON.stringify(intent)); } catch { /* private storage: retain the intent in memory */ } return api.post<Invoice>('/superadmin/invoices', intent); },
    onMutate: () => toast.loading('Criando cobrança…'),
    onSuccess: (inv, _v, id) => {
      pendingInvoiceIntents.delete(intentKey);
      try { sessionStorage.removeItem(intentKey); } catch { /* no browser storage */ }
      if (inv.issuanceStatus === 'VERIFYING') toast.warning('Emissão em verificação. Acompanhe esta mesma cobrança.', { id });
      else if (inv.issuanceStatus === 'FAILED') toast.error(inv.failureReason ?? 'Emissão recusada. Corrija os dados e tente uma nova emissão.', { id });
      else toast.success('Cobrança criada.', { id });
      qc.invalidateQueries({ queryKey: ['sa', 'invoices'] });
      onClose();
      navigate(invoicePath(inv.id));
    },
    onError: (err, _v, id) => {
      if (err instanceof ApiError && err.code === 'ISSUANCE_INTENT_CHANGED' && typeof err.details?.invoiceId === 'string') {
        pendingInvoiceIntents.delete(intentKey);
        try { sessionStorage.removeItem(intentKey); } catch { /* no browser storage */ }
        toast.warning('Esta intenção já foi aceita. Abrindo a cobrança existente para conferir o resultado.', { id });
        onClose(); navigate(invoicePath(String(err.details.invoiceId)));
      } else applyApiErrors(err, setError, toast, id);
    },
  });
  return (
    <FormModal open onClose={onClose} title="Adicionar cobrança avulsa" confirmLabel="Criar cobrança" loading={m.isPending} onConfirm={handleSubmit((v) => m.mutate(v), onInvalid(toast))} width={560}>
      {savedIntent && <p role="status">Retomando a emissão anterior. A mesma identificação será reutilizada para evitar duplicidade.</p>}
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
          <Controller control={control} name="value" render={({ field }) => <MoneyInput aria-label="Valor" value={field.value as string} onChange={(v) => field.onChange(v ?? '')} invalid={!!e.value} />} />
        </Field>
        <Field label="Vencimento" required error={e.dueDate?.message}>
          <Controller control={control} name="dueDate" render={({ field }) => <DateInput value={field.value || null} onChange={(v) => field.onChange(v ?? '')} invalid={!!e.dueDate} />} />
        </Field>
      </div>
      <Field label="Forma de pagamento" required>
        <Select aria-label="Forma de pagamento" options={BILLING_TYPE_OPTIONS} {...register('billingType')} />
      </Field>
      <Field label="Descrição" required error={e.description?.message}>
        <Textarea aria-label="Descrição" maxLength={500} {...register('description')} invalid={!!e.description} />
      </Field>
    </FormModal>
  );
}
