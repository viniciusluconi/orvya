import { draftRegistry, useConfirm } from '@orvya/ui';
import { useSingleFlight } from '@/lib/useSingleFlight';
import {
  Banner,
  Button,
  DescriptionList,
  Disclosure,
  EmptyState,
  FormModal,
  Modal,
  Pagination,
  Table,
  COLUMN_WIDTH,
} from '@orvya/ui';
import {
  TableHeader as MatrixHeader,
  TableRow as MatrixRow,
  TableHead as MatrixHead,
  TableBody as MatrixBody,
  TableCell as MatrixCell,
} from '@orvya/ui/shadcn/table';
import { TableSurface } from '@orvya/ui';
import { useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Checkbox,
  DateInput,
  Field,
  RadioGroup,
  Select,
  Skeleton,
  TextInput,
  Textarea,
  useToast,
  type Column,
} from '@orvya/ui';
import { LIMIT_LABEL } from '@orvya/shared';
import { ApiError, api, errorMessage } from '@/lib/api';
import { dateTime, plural, todayIso } from '@/lib/format';
import { ErrorCard, useSaPerms, type AdminPage } from '../ui';

// Componentes compartilhados entre as telas de escritórios, usuários, auditoria e limites.

export interface AuditItem {
  id: string;
  createdAt: string;
  actor: { id: string; name: string; email?: string } | null;
  actorRole: string | null;
  impersonator: { id: string; name: string } | null;
  action: string;
  actionLabel?: string | null;
  summary?: string;
  entity: string | null;
  entityId: string | null;
  tenant: { id: string; name: string } | null;
  ip: string | null;
  reason: string | null;
}
interface AuditFull extends AuditItem {
  before: unknown;
  after: unknown;
  userAgent: string | null;
  requestId: string | null;
}

export const LIMIT_KEYS = ['maxUsers', 'monitoredLawsuits', 'publicationNames'] as const;
export type LimitKey = (typeof LIMIT_KEYS)[number];
export type Limits = Record<LimitKey, number>;

/** Limites são contagens (o armazenamento é ilimitado em todos os planos e não entra aqui). */
export const fmtLimit = (v: number | string | null | undefined) => Number(v ?? 0).toLocaleString('pt-BR');

function ActorCell({ a }: { a: AuditItem }) {
  if (!a.actor) return <span className="muted">Sistema</span>;
  return (
    <span>
      {a.actor.name}
      {a.impersonator && <span className="ml-2 text-sm text-muted-foreground">em acesso de atendimento</span>}
    </span>
  );
}

const flat = (v: unknown): Record<string, string> => {
  if (!v || typeof v !== 'object') return v === undefined || v === null ? {} : { valor: JSON.stringify(v) };
  return Object.fromEntries(
    Object.entries(v as Record<string, unknown>).map(([k, x]) => [
      k,
      typeof x === 'string' ? x : JSON.stringify(x),
    ]),
  );
};

/** Detalhe do log de auditoria com diff before/after lado a lado (doc 05 §4.13). */
export function AuditDetailModal({
  id,
  path = '/superadmin/audit-logs',
  onClose,
}: {
  id: string | null;
  path?: string;
  onClose: () => void;
}) {
  const q = useQuery({
    queryKey: ['sa', 'audit', path, id],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<AuditFull>(`${path}/${id}`, undefined, { signal }),
    enabled: !!id,
  });
  const d = q.data;
  const b = flat(d?.before);
  const a = flat(d?.after);
  const [showUnchanged, setShowUnchanged] = useState(false);
  const keys = [...new Set([...Object.keys(b), ...Object.keys(a)])].filter(
    (key) => showUnchanged || b[key] !== a[key],
  );
  const fieldLabel = (key: string) =>
    (
      ({
        name: 'Nome',
        status: 'Situação',
        planCode: 'Plano',
        cycle: 'Ciclo',
        customPrice: 'Preço customizado',
        value: 'Valor',
        dueDate: 'Vencimento',
        reason: 'Motivo',
        email: 'E-mail',
        when: 'Vigência',
        enabled: 'Habilitado',
      }) as Record<string, string>
    )[key] ?? key;
  return (
    <Modal open={!!id} onClose={onClose} title="Detalhes do evento">
      {q.isError && <ErrorCard error={q.error} onRetry={q.refetch} />}
      {!d && !q.isError && <Skeleton count={6} />}
      {d && (
        <div className="stack-sm">
          <DescriptionList
            items={[
              ['Data e hora', dateTime(d.createdAt)],
              [
                'Quem fez',
                <>
                  <ActorCell a={d} />{' '}
                  {d.actor?.email ? <span className="muted">({d.actor.email})</span> : null}
                </>,
              ],
              ['Ação', d.actionLabel ?? d.action],
              ['Item alterado', d.entity ?? '—'],
              ['Escritório', d.tenant?.name ?? '—'],
              ['Motivo', d.reason ?? '—'],
            ]}
          />
          <Disclosure title="Dados técnicos da solicitação">
            <DescriptionList
              items={[
                ['Código da ação', <code>{d.action}</code>],
                ['Código do item', d.entityId ?? '—'],
                ['Perfil de quem fez', d.actorRole ?? '—'],
                ['IP', d.ip ?? '—'],
                ['Código da solicitação', d.requestId ?? '—'],
                ['Navegador', <span className="break-all">{d.userAgent ?? '—'}</span>],
              ]}
            />
          </Disclosure>
          <Checkbox
            label="Mostrar também os campos sem alteração"
            checked={showUnchanged}
            onCheckedChange={(checked) => setShowUnchanged(checked === true)}
          />
          {keys.length > 0 ? (
            <TableSurface compact caption="Alterações do registro">
              <MatrixHeader>
                <MatrixRow>
                  {['Campo', 'Antes', 'Depois'].map((h) => (
                    <MatrixHead scope="col" key={h}>
                      {h}
                    </MatrixHead>
                  ))}
                </MatrixRow>
              </MatrixHeader>
              <MatrixBody>
                {keys.map((k) => {
                  const changed = b[k] !== a[k];
                  return (
                    <MatrixRow key={k}>
                      <MatrixCell>{fieldLabel(k)}</MatrixCell>
                      <MatrixCell className={changed ? 'bg-muted break-all' : 'break-all'}>
                        {b[k] ?? '—'}
                      </MatrixCell>
                      <MatrixCell className={changed ? 'bg-muted break-all' : 'break-all'}>
                        {a[k] ?? '—'}
                      </MatrixCell>
                    </MatrixRow>
                  );
                })}
              </MatrixBody>
            </TableSurface>
          ) : (
            <p className="muted">Sem dados de antes e depois para este registro.</p>
          )}
        </div>
      )}
    </Modal>
  );
}

export const auditColumns = (withTenant = true): Column<AuditItem>[] => [
  {
    key: 'createdAt',
    header: 'Data/hora',
    width: COLUMN_WIDTH.dateTime,
    render: (r) => dateTime(r.createdAt),
  },
  { key: 'actor', header: 'Quem fez', width: COLUMN_WIDTH.person, render: (r) => <ActorCell a={r} /> },
  { key: 'action', header: 'Ação', render: (r) => r.summary ?? r.actionLabel ?? 'Ação administrativa' },
  { key: 'entity', header: 'Item alterado', render: (r) => r.entity ?? '—' },
  ...(withTenant
    ? [{ key: 'tenant', header: 'Escritório', render: (r: AuditItem) => r.tenant?.name ?? '—' }]
    : []),
];

/** A releitura falhou, mas o que já estava na tela continua: diz que pode estar desatualizado e tenta de novo. */
export function StaleNotice({ what, onRetry }: { what: string; onRetry: () => void }) {
  return (
    <Banner
      tone="warning"
      className="mb-4"
      action={
        <Button variant="link" className="underline" onClick={onRetry}>
          Tentar novamente
        </Button>
      }
    >
      Não foi possível atualizar {what}. Os dados abaixo são da última leitura.
    </Banner>
  );
}

/** Lista paginada local de auditoria (abas de escritório e usuário). */
export function AuditList({
  path,
  query,
  withTenant,
}: {
  path: string;
  query?: Record<string, string>;
  withTenant?: boolean;
}) {
  const perms = useSaPerms();
  const tenantAudit = /^\/superadmin\/tenants\/[^/]+\/audit$/.test(path);
  const detailAllowed = tenantAudit || perms.canPlatform;
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(30);
  const [open, setOpen] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ['sa', path, query, page, pageSize],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<AdminPage<AuditItem>>(path, { ...query, page, pageSize }, { signal }),
    placeholderData: keepPreviousData,
  });
  if (q.isError && !q.data) return <ErrorCard error={q.error} onRetry={q.refetch} />;
  if (!q.data) return <Skeleton count={6} height={20} />;
  if (q.data.total === 0)
    return <EmptyState compact illustration="history" title="Nenhum registro no histórico" />;
  return (
    <>
      {q.isError && <StaleNotice what="o histórico" onRetry={() => void q.refetch()} />}
      <Table
        caption="Histórico de alterações"
        columns={auditColumns(withTenant)}
        rows={q.data.data}
        rowKey={(r) => r.id}
        refreshing={q.isPlaceholderData}
        onRowClick={detailAllowed ? (r) => setOpen(r.id) : undefined}
        rowLabel={(r) => `Ver detalhes: ${r.summary ?? r.actionLabel ?? r.action}`}
        empty={<EmptyState compact illustration="history" title="Nenhum registro no histórico" />}
      />
      <Pagination
        page={page}
        pageSize={pageSize}
        total={q.data.total}
        onPage={setPage}
        onPageSize={(size) => {
          setPageSize(size);
          setPage(1);
        }}
      />
      <AuditDetailModal id={open} path={tenantAudit ? path : undefined} onClose={() => setOpen(null)} />
    </>
  );
}

/** Modal "Entrar como escritório" (doc 05 §4.2.5/§4.2.6). */
export function ImpersonateModal({
  tenant,
  onClose,
}: {
  tenant: { id: string; name: string } | null;
  onClose: () => void;
}) {
  const perms = useSaPerms();
  const toast = useToast();
  const confirm = useConfirm();
  const flight = useSingleFlight();
  const [reason, setReason] = useState('Conferir cadastro e orientar cliente');
  const [mode, setMode] = useState<'READ_WRITE' | 'READ_ONLY'>('READ_ONLY');
  const [minutes, setMinutes] = useState('60');
  const [err, setErr] = useState<string | null>(null);
  const m = useMutation({
    mutationFn: () =>
      api.post<{ redirectTo: string }>(`/superadmin/tenants/${tenant!.id}/impersonate`, {
        reason: reason.trim(),
        mode,
        minutes: Number(minutes),
      }),
    onMutate: () => toast.loading('Entrando como escritório…'),
    onSuccess: (r, _v, id) => {
      toast.success('Acesso liberado. Abrindo o escritório…', { id });
      window.location.href = r.redirectTo || '/app/workspace';
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const submit = () =>
    void flight(async () => {
      if (reason.trim().length < 10) return setErr('Informe o motivo (mín. 10 caracteres).');
      if (!(await draftRegistry.requestExit(confirm))) return;
      draftRegistry.discardAll();
      setErr(null);
      await m.mutateAsync().catch(() => undefined);
    });
  return (
    <FormModal
      open={!!tenant}
      onClose={onClose}
      title={`Entrar como "${tenant?.name ?? ''}"?`}
      confirmLabel="Entrar como escritório"
      onConfirm={submit}
      loading={m.isPending}
    >
      <p className="m-0">
        Você acessará o app do escritório com um aviso de acesso de atendimento. Todas as ações ficam
        registradas no histórico.
      </p>
      <Field label="Motivo do atendimento">
        <Select
          aria-label="Motivo do atendimento"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          options={[
            'Conferir cadastro e orientar cliente',
            'Investigar dificuldade relatada pelo cliente',
            'Conferir assinatura e acesso do cliente',
            'Apoiar configuração solicitada pelo cliente',
          ].map((value) => ({ value, label: value }))}
        />
      </Field>
      <Disclosure keepMounted title="Detalhar motivo (opcional)">
        <Field label="Detalhes" error={err} htmlFor="imp-reason">
          <Textarea
            id="imp-reason"
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Ex.: chamado 4821 — conferir configuração de impostos"
            maxLength={500}
            invalid={!!err}
          />
        </Field>
      </Disclosure>
      <Field label="Modo">
        <RadioGroup
          vertical
          value={mode}
          onChange={setMode}
          options={[
            {
              value: 'READ_WRITE',
              label: 'Administrador (leitura e escrita)',
              disabled: !perms.canImpersonateRW,
            },
            { value: 'READ_ONLY', label: 'Somente leitura' },
          ]}
        />
      </Field>
      <Field label="Duração" htmlFor="imp-min">
        <Select
          id="imp-min"
          value={minutes}
          onChange={(e) => setMinutes(e.target.value)}
          options={['15', '30', '60', '90', '120'].map((v) => ({ value: v, label: `${v} minutos` }))}
        />
      </Field>
    </FormModal>
  );
}

/** Limite digitado: inteiro, com ou sem o ponto de milhar que a própria tela escreve; o resto é ambíguo (null). */
function parseLimit(text: string): number | null {
  if (!/^(\d+|[1-9]\d{0,2}(\.\d{3})+)$/.test(text)) return null;
  const value = Number(text.replaceAll('.', ''));
  return Number.isSafeInteger(value) ? value : null;
}

/** Modal "Conceder exceção de capacidade" (doc 05 §4.2.5). `custom` = Tenant.customLimits. */
export function LimitsModal({
  tenant,
  planLimits,
  custom,
  limits,
  usage,
  onClose,
}: {
  tenant: { id: string; name: string } | null;
  planLimits?: Partial<Limits>;
  custom?: Record<string, { value: number; expiresAt?: string | null }> | null;
  /** Limites em vigor e uso atual: gravar abaixo do uso pede confirmação. */
  limits: Partial<Limits>;
  usage: Record<string, number>;
  onClose: () => void;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const today = todayIso();
  const init = () =>
    Object.fromEntries(
      LIMIT_KEYS.map((k) => {
        // A exceção vencida já não vale: a linha abre como limite do plano.
        const until = custom?.[k]?.expiresAt?.slice(0, 10);
        const c = until && until < today ? undefined : custom?.[k];
        const v = c ? String(c.value) : '';
        return [
          k,
          {
            usePlan: !c,
            value: v,
            expiresAt: c ? (until ?? null) : null,
          },
        ];
      }),
    ) as Record<LimitKey, { usePlan: boolean; value: string; expiresAt: string | null }>;
  const [state, setState] = useState(init);
  const [reason, setReason] = useState('');
  const [errs, setErrs] = useState<Record<string, string>>({});
  const m = useMutation({
    mutationFn: (values: Record<LimitKey, { value: number; expiresAt: string | null } | null>) =>
      api.put(`/superadmin/tenants/${tenant!.id}/limits`, { limits: values, reason: reason || null }),
    onMutate: () => toast.loading('Salvando limites…'),
    onSuccess: (_r, _v, id) => {
      toast.success('Limites atualizados.', { id });
      qc.invalidateQueries({ queryKey: ['sa'] });
      onClose();
    },
    onError: (e, _v, id) => {
      if (e instanceof ApiError) setErrs(e.fieldErrors);
      toast.error(errorMessage(e), { id });
    },
  });
  /** Linhas em que o novo limite fica abaixo do que o escritório já usa. */
  const reductions = (values: Parameters<typeof m.mutate>[0]) =>
    LIMIT_KEYS.flatMap((k) => {
      const next = values[k]?.value ?? planLimits?.[k];
      const now = limits[k] ?? 0;
      const used = (usage[k] ?? 0) + (k === 'monitoredLawsuits' ? (usage.suspendedMonitorings ?? 0) : 0);
      if (next === undefined || next >= used || next >= now) return [];
      const lost = Math.min(used, now) - next;
      const effect =
        k === 'monitoredLawsuits'
          ? `Ao salvar, ${plural(lost, 'processo deixa de ser acompanhado', 'processos deixam de ser acompanhados')}.`
          : 'O que já existe continua, mas nada novo pode ser incluído.';
      return [`${LIMIT_LABEL[k]}: ${fmtLimit(used)} em uso e novo limite de ${fmtLimit(next)}. ${effect}`];
    });
  const submit = async () => {
    const found: Record<string, string> = {};
    const values = Object.fromEntries(
      LIMIT_KEYS.map((k) => {
        const s = state[k];
        if (s.usePlan) return [k, null];
        const value = parseLimit(s.value);
        if (value === null)
          found[`limits.${k}.value`] = s.value
            ? 'Informe um número inteiro, como 1500 ou 1.500.'
            : 'Informe o valor ou marque "Usar do plano".';
        if (s.expiresAt && s.expiresAt < today)
          found[`limits.${k}.expiresAt`] = 'Escolha hoje ou uma data futura.';
        return [k, { value: value ?? 0, expiresAt: s.expiresAt || null }];
      }),
    ) as Parameters<typeof m.mutate>[0];
    setErrs(found);
    if (Object.keys(found).length) return;
    const below = reductions(values);
    if (
      below.length &&
      !(await confirm({
        title: 'Salvar limite abaixo do uso atual?',
        message: below.map((text) => (
          <p key={text} className="m-0">
            {text}
          </p>
        )),
        confirmLabel: 'Salvar limites',
        danger: true,
      }))
    )
      return;
    m.mutate(values);
  };
  return (
    <FormModal
      open={!!tenant}
      onClose={onClose}
      title={`Limites de "${tenant?.name ?? ''}"`}
      confirmLabel="Salvar limites"
      onConfirm={() => void submit()}
      loading={m.isPending}
    >
      <TableSurface compact caption="Limites personalizados">
        <MatrixHeader>
          <MatrixRow>
            {['Limite', 'Usar do plano', 'Valor', 'Válido até'].map((h) => (
              <MatrixHead scope="col" key={h}>
                {h}
              </MatrixHead>
            ))}
          </MatrixRow>
        </MatrixHeader>
        <MatrixBody>
          {LIMIT_KEYS.map((k) => {
            const s = state[k];
            const set = (p: Partial<typeof s>) => setState((o) => ({ ...o, [k]: { ...o[k], ...p } }));
            return (
              <MatrixRow key={k}>
                <MatrixCell>
                  {LIMIT_LABEL[k]}
                  {planLimits?.[k] !== undefined && (
                    <div className="muted">Plano: {fmtLimit(planLimits[k])}</div>
                  )}
                </MatrixCell>
                <MatrixCell>
                  <Checkbox
                    aria-label={`Usar do plano — ${LIMIT_LABEL[k]}`}
                    checked={s.usePlan}
                    onCheckedChange={(checked) => set({ usePlan: checked === true })}
                  />
                </MatrixCell>
                <MatrixCell>
                  <Field error={s.usePlan ? undefined : errs[`limits.${k}.value`]}>
                    <TextInput
                      aria-label={`Valor — ${LIMIT_LABEL[k]}`}
                      inputMode="decimal"
                      disabled={s.usePlan}
                      value={s.value}
                      onChange={(e) => set({ value: e.target.value.replace(/[^\d.,]/g, '') })}
                      className="w-28"
                    />
                  </Field>
                </MatrixCell>
                <MatrixCell>
                  <Field error={s.usePlan ? undefined : errs[`limits.${k}.expiresAt`]}>
                    <DateInput
                      aria-label={`Validade — ${LIMIT_LABEL[k]}`}
                      value={s.expiresAt}
                      onChange={(v) => set({ expiresAt: v })}
                      disabled={s.usePlan}
                    />
                  </Field>
                </MatrixCell>
              </MatrixRow>
            );
          })}
        </MatrixBody>
      </TableSurface>
      <Field label="Motivo" htmlFor="lim-reason">
        <TextInput
          id="lim-reason"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          maxLength={500}
        />
      </Field>
    </FormModal>
  );
}
