import { CancelSubscriptionModal } from '../billing/CancelSubscriptionModal';
import { ChangePlanModal as SharedChangePlanModal } from '../billing/ChangePlanModal';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  Button,
  Checkbox,
  DescriptionList,
  Field,
  FormModal,
  FormRow,
  MaskedInput,
  RadioGroup,
  Select,
  TextInput,
  Textarea,
  useToast,
  type ToastId,
} from '@orvya/ui';
import { formatCpfCnpj, SUSPEND_REASON_LABEL } from '@orvya/shared';
import { api, ApiError, errorMessage } from '@/lib/api';
import { date } from '@/lib/format';
import { useOperationToast, type AdminPage, type OperationTracking } from '../ui';
import { CYCLE_OPTIONS } from '../format';
import { trialActionLabel, trialState } from './tenant';

// Modais das ações sobre o escritório (doc 05 §4.2.4–§4.2.5).

export interface TenantDetail {
  id: string;
  name: string;
  slug: string;
  document: string | null;
  oabNumber: string | null;
  ccm: string | null;
  email: string | null;
  phone: string | null;
  website: string | null;
  address: Record<string, string | null> | null;
  status: string;
  trialEndsAt: string | null;
  suspendedAt: string | null;
  suspendedReason: string | null;
  internalNotes: string | null;
  customLimits: Record<string, { value: number; expiresAt?: string | null }> | null;
  dunningPausedUntil: string | null;
  canceledAt: string | null;
  deletedAt: string | null;
  deletionReason: string | null;
  purgeScheduledAt: string | null;
  purgedAt?: string | null;
  createdAt: string;
  owner: { id: string; name: string; email: string } | null;
  subscription: {
    id: string;
    status: string;
    cycle: 'MONTHLY' | 'YEARLY';
    billingType: string | null;
    isComplimentary: boolean;
    customPrice: string | null;
    value: string | null;
    monthlyValue?: string | null;
    currentPeriodStart: string | null;
    currentPeriodEnd: string | null;
    cancelAt: string | null;
    pendingPlan: { code: string; name: string } | null;
    pendingCycle: string | null;
    pendingChangeAt: string | null;
    asaasCustomerId: string | null;
    asaasSubscriptionId: string | null;
    asaasStatus: string | null;
    dunningStage: number;
    pastDueSince: string | null;
    plan: { id: string; code: string; name: string };
  } | null;
  planLimits: Record<string, number> | null;
  limits: Record<string, number>;
  usage: Record<string, number>;
  limitSources: Record<string, 'PLAN' | 'CUSTOM'>;
  recentAudit: import('./shared').AuditItem[];
  billingSummary?: { nextDueAt: string | null; overdueDays: number; overdueValue: string };
  activeMembers: number;
  recentExport: { id: string; finishedAt: string; expiresAt: string } | null;
}

/** O endereço com o CEP no campo que o cadastro usa (`zipCode`); `postalCode` é o nome que esta tela gravava antes. */
export function officeAddress(t: Pick<TenantDetail, 'address'>): Record<string, string | null> {
  const { postalCode, ...address } = t.address ?? {};
  return address.zipCode || !postalCode ? address : { ...address, zipCode: postalCode };
}

export interface MemberRow {
  id: string;
  userId: string;
  name: string;
  email: string;
  profile: string;
  isAdmin: boolean;
  canAccessFinancial: boolean;
  canAccessHonoraries: boolean;
  status: string;
  isOwner: boolean;
  lastLoginAt: string | null;
}

export type TenantModal =
  | 'edit'
  | 'changePlan'
  | 'trial'
  | 'suspend'
  | 'reactivate'
  | 'cancel'
  | 'transfer'
  | 'revokeSessions'
  | 'export'
  | 'delete'
  | 'restore'
  | null;

function useTenantMutation<T>(
  fn: (body: T) => Promise<unknown>,
  loading: string,
  success: string | ((result: unknown, toastId: ToastId) => void),
  onDone: () => void,
) {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: fn,
    onMutate: () => toast.loading(loading),
    onSuccess: (r, _v, id) => {
      if (typeof success === 'string') toast.success(success, { id });
      else success(r, id);
      qc.invalidateQueries({ queryKey: ['sa'] });
      onDone();
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
}

/** Acompanha uma exportação já aceita pela API. */
type TrackExport = (exportId: string, toastId: ToastId) => void;

/**
 * A exportação roda no servidor: o aviso "processando" do pedido segue o status real (polling) até o desfecho
 * enquanto a página do escritório estiver aberta. Ao sair antes, o aviso deixa de girar e indica onde acompanhar.
 */
export function useExportTracker(tenantId: string): TrackExport {
  const toast = useToast();
  const qc = useQueryClient();
  const [tracking, setTracking] = useState<OperationTracking | null>(null);
  const q = useQuery({
    queryKey: ['sa', 'tenant', tenantId, 'exports'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<{ id: string; status: string; progressPct: number }[]>(
        `/superadmin/tenants/${tenantId}/exports`,
        undefined,
        { signal },
      ),
    enabled: !!tracking,
    refetchInterval: tracking ? 3000 : false,
  });
  useOperationToast(tracking, tracking ? q.data?.find((e) => e.id === tracking.key) : undefined, {
    describe: (row) => {
      if (row.status === 'QUEUED' || row.status === 'RUNNING')
        return {
          running:
            row.status === 'RUNNING' && row.progressPct > 0
              ? `Exportando dados do escritório… ${row.progressPct}%`
              : 'Exportando dados do escritório…',
        };
      return row.status === 'DONE'
        ? { tone: 'success', message: 'Exportação concluída. O arquivo está disponível na aba Exportações.' }
        : { tone: 'error', message: 'Não foi possível concluir a exportação. Consulte a aba Exportações.' };
    },
    whenLeaving: 'Exportação em andamento. Você receberá um e-mail quando terminar.',
    onSettled: () => {
      setTracking(null);
      qc.invalidateQueries({ queryKey: ['sa', 'tenant', tenantId] });
    },
  });
  return (exportId, toastId) => {
    if (tracking && tracking.toastId !== toastId)
      toast.info('Exportação em andamento. Acompanhe na aba Exportações.', { id: tracking.toastId });
    toast.loading('Exportando dados do escritório…', { id: toastId });
    setTracking({ key: exportId, toastId });
  };
}

function EditModal({ t, onClose }: { t: TenantDetail; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [v, setV] = useState({
    name: t.name,
    slug: t.slug,
    document: t.document ? formatCpfCnpj(t.document) : '',
    oabNumber: t.oabNumber ?? '',
    ccm: t.ccm ?? '',
    email: t.email ?? '',
    phone: t.phone ?? '',
    website: t.website ?? '',
  });
  const [addr, setAddr] = useState<Record<string, string>>(() =>
    Object.fromEntries(Object.entries(officeAddress(t)).map(([k, x]) => [k, x ?? ''])),
  );
  const [errs, setErrs] = useState<Record<string, string>>({});
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) =>
    setV((o) => ({ ...o, [k]: e.target.value }));
  const m = useMutation({
    mutationFn: () => api.patch(`/superadmin/tenants/${t.id}`, { ...v, address: addr }),
    onMutate: () => toast.loading('Salvando dados do escritório…'),
    onSuccess: (_r, _v, id) => {
      toast.success('Dados do escritório atualizados.', { id });
      qc.invalidateQueries({ queryKey: ['sa'] });
      onClose();
    },
    onError: (e, _v, id) => {
      if (e instanceof ApiError) {
        if (e.code === 'SLUG_TAKEN') setErrs({ slug: 'Este identificador já está em uso.' });
        else setErrs(e.fieldErrors);
      }
      toast.error(errorMessage(e), { id });
    },
  });
  const a = (k: string, label: string, mask?: 'cep') => (
    <Field label={label} htmlFor={`addr-${k}`} error={errs[`address.${k}`]}>
      {mask ? (
        <MaskedInput
          id={`addr-${k}`}
          mask={mask}
          value={addr[k] ?? ''}
          onChange={(x) => setAddr((o) => ({ ...o, [k]: x }))}
          invalid={!!errs[`address.${k}`]}
        />
      ) : (
        <TextInput
          id={`addr-${k}`}
          value={addr[k] ?? ''}
          onChange={(e) =>
            setAddr((o) => ({ ...o, [k]: k === 'state' ? e.target.value.toUpperCase() : e.target.value }))
          }
          maxLength={k === 'state' ? 2 : undefined}
          invalid={!!errs[`address.${k}`]}
        />
      )}
    </Field>
  );
  return (
    <FormModal
      open
      onClose={onClose}
      title="Editar escritório"
      confirmLabel="Salvar alterações"
      onConfirm={() => m.mutate()}
      loading={m.isPending}
    >
      <Field label="Nome" required error={errs.name} htmlFor="e-name">
        <TextInput id="e-name" value={v.name} onChange={set('name')} maxLength={120} invalid={!!errs.name} />
      </Field>
      <Field
        label="Identificador dos links"
        required
        error={errs.slug}
        hint="Alterar o identificador muda os links públicos do portal."
        htmlFor="e-slug"
      >
        <TextInput id="e-slug" value={v.slug} onChange={set('slug')} invalid={!!errs.slug} />
      </Field>
      <FormRow cols={3}>
        <Field label="CPF/CNPJ" error={errs.document} htmlFor="e-doc">
          <MaskedInput
            id="e-doc"
            mask="cpfCnpj"
            value={v.document}
            onChange={(x) => setV((o) => ({ ...o, document: x }))}
            invalid={!!errs.document}
          />
        </Field>
        <Field label="OAB" error={errs.oabNumber} htmlFor="e-oab">
          <TextInput id="e-oab" value={v.oabNumber} onChange={set('oabNumber')} invalid={!!errs.oabNumber} />
        </Field>
        <Field label="CCM" error={errs.ccm} htmlFor="e-ccm">
          <TextInput id="e-ccm" value={v.ccm} onChange={set('ccm')} invalid={!!errs.ccm} />
        </Field>
      </FormRow>
      <FormRow cols={3}>
        <Field label="Telefone" error={errs.phone} htmlFor="e-phone">
          <MaskedInput
            id="e-phone"
            mask="phone"
            value={v.phone}
            onChange={(x) => setV((o) => ({ ...o, phone: x }))}
            invalid={!!errs.phone}
          />
        </Field>
        <Field label="E-mail" error={errs.email} htmlFor="e-email">
          <TextInput
            id="e-email"
            type="email"
            value={v.email}
            onChange={set('email')}
            invalid={!!errs.email}
          />
        </Field>
        <Field label="Site" error={errs.website} htmlFor="e-site">
          <TextInput id="e-site" value={v.website} onChange={set('website')} invalid={!!errs.website} />
        </Field>
      </FormRow>
      <FormRow cols={3}>
        {a('zipCode', 'CEP', 'cep')}
        {a('street', 'Rua')}
        {a('number', 'Número')}
      </FormRow>
      <FormRow cols={3}>
        {a('complement', 'Complemento')}
        {a('district', 'Bairro')}
        {a('city', 'Cidade')}
      </FormRow>
      <FormRow>
        {a('state', 'UF')}
        {a('country', 'País')}
      </FormRow>
    </FormModal>
  );
}

function ChangePlanModal({ t, onClose }: { t: TenantDetail; onClose: () => void }) {
  const qc = useQueryClient();
  return (
    <SharedChangePlanModal
      endpoint={`/superadmin/tenants/${t.id}/change-plan`}
      current={{
        tenantId: t.id,
        planCode: t.subscription?.plan.code,
        cycle: t.subscription?.cycle,
        customPrice: t.subscription?.customPrice,
      }}
      onClose={onClose}
      onDone={() => {
        void qc.invalidateQueries({ queryKey: ['sa'] });
      }}
    />
  );
}

const TRIAL_CHOICES = ['7', '15', '30'];
const DAY_MS = 86_400_000;

/**
 * Teste grátis: estende o teste em andamento (os dias somam ao fim atual) ou renova o que já terminou (os dias contam a
 * partir de hoje, e o escritório volta a usar normalmente). Escolhas rápidas de 7, 15 ou 30 dias, ou outro número até
 * 90, com a nova data de fim calculada pela mesma regra do servidor. Durante o teste, também é possível encerrá-lo.
 */
function TrialModal({ t, onClose }: { t: TenantDetail; onClose: () => void }) {
  const state = trialState(t);
  const finished = state === 'finished';
  const [choice, setChoice] = useState('7');
  const [custom, setCustom] = useState('');
  const [reason, setReason] = useState('');
  const days = choice === 'other' ? Number(custom) : Number(choice);
  const valid = Number.isInteger(days) && days >= 1 && days <= 90;
  const label = trialActionLabel(t);
  const m = useTenantMutation(
    () => api.post(`/superadmin/tenants/${t.id}/trial-extension`, { days, reason: reason || null }),
    finished ? 'Renovando o teste grátis…' : 'Estendendo o teste grátis…',
    finished ? 'Teste grátis renovado.' : 'Teste grátis estendido.',
    onClose,
  );
  const [reviewEnd, setReviewEnd] = useState(false);
  const end = useTenantMutation(
    () => api.post(`/superadmin/tenants/${t.id}/trial-end`, { reason: reason || null }),
    'Encerrando o teste grátis…',
    'Teste grátis encerrado. O acesso segue as regras da assinatura.',
    onClose,
  );
  if (reviewEnd)
    return (
      <FormModal
        open
        onClose={() => setReviewEnd(false)}
        title={`Encerrar o teste grátis de ${t.name}?`}
        danger
        confirmLabel="Encerrar teste grátis"
        onConfirm={() => end.mutate(undefined)}
        loading={end.isPending}
      >
        <p className="m-0">
          O fim do teste é antecipado para agora. Administradores podem contratar um plano; o acesso dos
          demais usuários segue as regras do escritório.
        </p>
        <Field label="Motivo">
          <TextInput value={reason} onChange={(event) => setReason(event.target.value)} />
        </Field>
      </FormModal>
    );
  const current = t.trialEndsAt ? new Date(t.trialEndsAt) : null;
  // Mesma regra do servidor: em andamento, soma ao fim atual; encerrado, conta a partir de agora.
  const base = state === 'running' && current ? current : new Date();
  const nextEnd = valid ? new Date(base.getTime() + days * DAY_MS) : null;
  const left = current && !finished ? Math.max(0, Math.ceil((current.getTime() - Date.now()) / DAY_MS)) : 0;
  return (
    <FormModal
      open
      onClose={onClose}
      title={`${label} · ${t.name}`}
      confirmLabel={finished ? 'Renovar teste' : 'Estender teste'}
      onConfirm={() => m.mutate(undefined)}
      loading={m.isPending}
      disabled={!valid}
      footerStart={
        state === 'running' && (
          <Button variant="outline" disabled={m.isPending} onClick={() => setReviewEnd(true)}>
            Encerrar teste agora
          </Button>
        )
      }
    >
      <DescriptionList
        inline
        divided
        items={[
          [
            'Teste grátis',
            finished ? (
              <span key="s" className="text-destructive">
                Encerrado{current ? ` em ${date(current.toISOString())}` : ''}
              </span>
            ) : (
              `Em andamento até ${date(t.trialEndsAt) || '—'} (${left} ${left === 1 ? 'dia' : 'dias'})`
            ),
          ],
          ['Plano do teste', t.subscription ? t.subscription.plan.name : '—'],
        ]}
      />
      <Field label={finished ? 'Dias do novo teste' : 'Dias a mais'} required>
        <RadioGroup
          ariaLabel={finished ? 'Dias do novo teste' : 'Dias a mais'}
          value={choice}
          onChange={setChoice}
          options={[
            ...TRIAL_CHOICES.map((value) => ({ value, label: `${value} dias` })),
            { value: 'other', label: 'Outro' },
          ]}
        />
      </Field>
      {choice === 'other' && (
        <Field
          label="Quantos dias (1 a 90)"
          htmlFor="tr-days"
          error={custom && !valid ? 'Informe de 1 a 90 dias.' : undefined}
        >
          <TextInput
            id="tr-days"
            type="number"
            min={1}
            max={90}
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
            className="w-32"
          />
        </Field>
      )}
      <p className="m-0 text-sm" role="status">
        {nextEnd ? (
          <>
            Novo fim do teste: <strong>{date(nextEnd.toISOString())}</strong>
            {finished ? ' — o escritório volta a usar normalmente.' : '.'}
          </>
        ) : (
          'Escolha os dias para ver o novo fim do teste.'
        )}
      </p>
      <Field label="Motivo" htmlFor="tr-reason">
        <TextInput
          id="tr-reason"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          maxLength={500}
        />
      </Field>
    </FormModal>
  );
}

function SuspendModal({ t, onClose }: { t: TenantDetail; onClose: () => void }) {
  const [reason, setReason] = useState('');
  const [detail, setDetail] = useState('');
  const [notify, setNotify] = useState(true);
  // Suspender só muda o acesso: a assinatura no provedor continua gerando cobrança.
  const charging =
    !!t.subscription &&
    !t.subscription.isComplimentary &&
    !t.subscription.cancelAt &&
    ['ACTIVE', 'PAST_DUE'].includes(t.subscription.status);
  const m = useTenantMutation(
    () => api.post(`/superadmin/tenants/${t.id}/suspend`, { reason, detail: detail || null, notify }),
    'Suspendendo escritório…',
    'Escritório suspenso.',
    onClose,
  );
  return (
    <FormModal
      open
      onClose={onClose}
      title="Suspender escritório?"
      danger
      confirmLabel="Suspender"
      onConfirm={() => m.mutate(undefined)}
      loading={m.isPending}
      disabled={!reason}
    >
      <p className="m-0">
        Administradores do escritório passam a acessar em somente leitura; os demais usuários ficam bloqueados
        e têm as sessões revogadas.
      </p>
      {charging && (
        <p className="m-0">A cobrança da assinatura continua. Para encerrá-la, use Cancelar assinatura.</p>
      )}
      <Field label="Motivo" required htmlFor="su-reason">
        <Select
          id="su-reason"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Selecione"
          options={['DELINQUENCY', 'ABUSE', 'CUSTOMER_REQUEST', 'OTHER'].map((v) => ({
            value: v,
            label: SUSPEND_REASON_LABEL[v],
          }))}
        />
      </Field>
      <Field label="Detalhe" htmlFor="su-detail">
        <Textarea
          id="su-detail"
          rows={2}
          value={detail}
          onChange={(e) => setDetail(e.target.value)}
          maxLength={1000}
        />
      </Field>
      <Checkbox
        label="Notificar administradores por e-mail"
        checked={notify}
        onCheckedChange={(checked) => setNotify(checked === true)}
      />
    </FormModal>
  );
}

function ReactivateModal({ t, onClose }: { t: TenantDetail; onClose: () => void }) {
  const plans = useQuery({
    queryKey: ['sa', 'options', 'plans'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<{ code: string; name: string; isActive: boolean }[]>('/superadmin/options/plans', undefined, {
        signal,
      }),
    enabled: t.status === 'CANCELED',
  });
  const [grace, setGrace] = useState('7');
  const [planCode, setPlanCode] = useState(t.subscription?.plan.code ?? '');
  const [cycle, setCycle] = useState<'MONTHLY' | 'YEARLY'>(t.subscription?.cycle ?? 'MONTHLY');
  const canceled = t.status === 'CANCELED';
  const m = useTenantMutation(
    () =>
      api.post(`/superadmin/tenants/${t.id}/reactivate`, {
        graceDays: Number(grace) || 0,
        ...(canceled ? { planCode, cycle } : {}),
      }),
    'Reativando escritório…',
    'Escritório reativado.',
    onClose,
  );
  return (
    <FormModal
      open
      onClose={onClose}
      title="Reativar escritório?"
      confirmLabel="Reativar"
      onConfirm={() => m.mutate(undefined)}
      loading={m.isPending}
    >
      {t.subscription?.status === 'TRIAL' && (
        <p className="m-0">
          O escritório volta ao teste grátis com o prazo que já tinha. Se o teste terminou, renove-o depois de
          reativar.
        </p>
      )}
      {canceled && !t.subscription?.isComplimentary && (
        <p className="m-0">
          Uma nova fatura do plano escolhido é emitida. Se o escritório não tem dados de cobrança, use “Enviar
          contratação”.
        </p>
      )}
      {!canceled && t.subscription?.cancelAt && (
        <p className="m-0">
          O cancelamento agendado para {date(t.subscription.cancelAt)} continua valendo. Para desfazê-lo, abra
          “Assinatura e faturas”.
        </p>
      )}
      <Field
        label="Carência (dias)"
        htmlFor="re-grace"
        hint="Se houver faturas vencidas, a suspensão automática fica pausada durante a carência."
      >
        <TextInput
          id="re-grace"
          type="number"
          min={0}
          max={60}
          value={grace}
          onChange={(e) => setGrace(e.target.value)}
          style={{ width: 120 }}
        />
      </Field>
      {canceled && (
        <FormRow>
          <Field label="Plano da nova assinatura" htmlFor="re-plan">
            <Select
              id="re-plan"
              value={planCode}
              placeholder={plans.isError ? 'Não foi possível carregar' : undefined}
              disabled={plans.isError}
              onChange={(e) => setPlanCode(e.target.value)}
              options={(plans.data ?? [])
                .filter((p) => p.isActive)
                .map((p) => ({ value: p.code, label: `${p.name} (${p.code})` }))}
            />
          </Field>
          <Field label="Ciclo">
            <RadioGroup
              value={cycle}
              onChange={setCycle}
              options={CYCLE_OPTIONS as { value: 'MONTHLY' | 'YEARLY'; label: string }[]}
            />
          </Field>
        </FormRow>
      )}
    </FormModal>
  );
}

function CancelModal({ t, onClose }: { t: TenantDetail; onClose: () => void }) {
  const qc = useQueryClient();
  return (
    <CancelSubscriptionModal
      endpoint={`/superadmin/tenants/${t.id}/cancel`}
      name={t.name}
      periodEnd={t.subscription?.currentPeriodEnd}
      onClose={onClose}
      onDone={() => {
        void qc.invalidateQueries({ queryKey: ['sa'] });
      }}
    />
  );
}

function TransferModal({ t, onClose }: { t: TenantDetail; onClose: () => void }) {
  const members = useQuery({
    queryKey: ['sa', 'tenant', t.id, 'members', 'all'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<AdminPage<MemberRow>>(`/superadmin/tenants/${t.id}/members`, { pageSize: 100 }, { signal }),
  });
  const [userId, setUserId] = useState('');
  const m = useTenantMutation(
    () => api.post(`/superadmin/tenants/${t.id}/transfer-ownership`, { newOwnerUserId: userId }),
    'Transferindo titularidade…',
    'Titularidade transferida.',
    onClose,
  );
  const opts = (members.data?.data ?? [])
    .filter((x) => x.status === 'ACTIVE' && !x.isOwner)
    .map((x) => ({ value: x.userId, label: `${x.name} (${x.email})` }));
  return (
    <FormModal
      open
      onClose={onClose}
      title="Transferir titularidade?"
      confirmLabel="Transferir"
      onConfirm={() => m.mutate(undefined)}
      loading={m.isPending}
      disabled={!userId}
    >
      <p className="m-0">
        O novo titular será promovido a Coordenador e Administrador com acesso ao financeiro e honorários.
      </p>
      <Field label="Novo titular" required htmlFor="tf-user">
        <Select
          id="tf-user"
          value={userId}
          onChange={(e) => setUserId(e.target.value)}
          placeholder={
            members.isLoading
              ? 'Carregando…'
              : members.isError
                ? 'Não foi possível carregar'
                : opts.length
                  ? 'Selecione'
                  : 'Nenhum outro membro ativo'
          }
          options={opts}
        />
      </Field>
    </FormModal>
  );
}

function SimpleModal({
  t,
  onClose,
  kind,
  trackExport,
}: {
  t: TenantDetail;
  onClose: () => void;
  kind: 'revokeSessions' | 'export' | 'restore';
  trackExport?: TrackExport;
}) {
  const toast = useToast();
  const [includeFiles, setIncludeFiles] = useState(true);
  const cfg = {
    revokeSessions: {
      title: 'Desconectar todos os usuários?',
      text: 'Todas as pessoas do escritório, inclusive em acesso de atendimento, serão desconectadas.',
      label: 'Desconectar todos',
      loading: 'Desconectando usuários…',
      ok: 'Usuários desconectados.',
      run: () => api.post(`/superadmin/tenants/${t.id}/sessions/revoke`),
    },
    export: {
      title: 'Exportar dados do escritório?',
      text: 'Será gerado um arquivo compactado com os dados do escritório. Você receberá um e-mail quando terminar.',
      label: 'Solicitar exportação',
      loading: 'Solicitando exportação…',
      ok: 'Exportação solicitada.',
      run: () => api.post(`/superadmin/tenants/${t.id}/exports`, { includeFiles }),
    },
    restore: {
      title: 'Restaurar escritório?',
      text: 'O escritório volta com status Cancelado e exige reativação explícita da assinatura.',
      label: 'Restaurar',
      loading: 'Restaurando escritório…',
      ok: 'Escritório restaurado.',
      run: () => api.post(`/superadmin/tenants/${t.id}/restore`),
    },
  }[kind];
  // A exportação aceita ainda não terminou: o mesmo aviso segue o andamento real até o desfecho.
  const onExport = (r: unknown, id: ToastId) => {
    const exportId = (r as { id?: string } | null)?.id;
    if (trackExport && exportId) trackExport(exportId, id);
    else toast.info('Exportação iniciada. Você receberá um e-mail quando terminar.', { id });
  };
  const m = useTenantMutation(() => cfg.run(), cfg.loading, kind === 'export' ? onExport : cfg.ok, onClose);
  return (
    <FormModal
      open
      onClose={onClose}
      title={cfg.title}
      confirmLabel={cfg.label}
      onConfirm={() => m.mutate(undefined)}
      loading={m.isPending}
    >
      <p className="m-0">{cfg.text}</p>
      {kind === 'export' && (
        <Checkbox
          label="Incluir arquivos (documentos/anexos)"
          checked={includeFiles}
          onCheckedChange={(checked) => setIncludeFiles(checked === true)}
        />
      )}
    </FormModal>
  );
}

function DeleteModal({
  t,
  onClose,
  trackExport,
}: {
  t: TenantDetail;
  onClose: () => void;
  trackExport?: TrackExport;
}) {
  const navigate = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const [typed, setTyped] = useState('');
  const [reason, setReason] = useState('');
  const [skip, setSkip] = useState(false);
  const recentExport =
    t.recentExport &&
    Date.now() <=
      Math.min(
        new Date(t.recentExport.expiresAt).getTime(),
        new Date(t.recentExport.finishedAt).getTime() + 7 * 86400000,
      )
      ? t.recentExport
      : null;
  const exp = useMutation({
    mutationFn: () =>
      api.post<{ id?: string }>(`/superadmin/tenants/${t.id}/exports`, { includeFiles: true }),
    onMutate: () => toast.loading('Solicitando exportação…'),
    // O mesmo aviso acompanha a exportação; ao concluir, ela aparece aqui para baixar antes de excluir.
    onSuccess: (r, _v, id) => {
      if (trackExport && r?.id) trackExport(r.id, id);
      else
        toast.info('Exportação iniciada. Aguarde a conclusão para excluir sem marcar a opção abaixo.', {
          id,
        });
      qc.invalidateQueries({ queryKey: ['sa'] });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const m = useMutation({
    mutationFn: () =>
      api.del<{ purgedAt: string }>(`/superadmin/tenants/${t.id}`, {
        confirmName: typed.trim(),
        reason: reason.trim(),
        skipExport: !recentExport && skip,
      }),
    onMutate: () => toast.loading('Excluindo escritório…'),
    onSuccess: (_r, _v, id) => {
      toast.success('Escritório excluído definitivamente.', { id });
      onClose();
      navigate('/superadmin/tenants', { replace: true });
      qc.invalidateQueries({ queryKey: ['sa'] });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const ok = typed.trim() === t.name && reason.trim().length >= 10 && (!!recentExport || skip);
  return (
    <FormModal
      open
      onClose={onClose}
      title="Excluir escritório?"
      danger
      confirmLabel="Excluir escritório"
      onConfirm={() => m.mutate()}
      loading={m.isPending}
      disabled={!ok}
      size="medium"
    >
      <p className="m-0">
        O escritório <strong>{t.name}</strong> e todos os seus dados (processos, contatos, atividades,
        documentos, financeiro) serão <strong>apagados definitivamente agora</strong>. Esta ação não pode ser
        desfeita. Baixe a exportação antes de confirmar, caso queira guardar uma cópia.
      </p>
      {recentExport ? (
        <div className="row">
          <span>Exportação disponível de {date(recentExport.finishedAt)}</span>
          <Button
            variant="link"
            onClick={() =>
              toast
                .promise(
                  api.download(
                    `/superadmin/exports/${recentExport.id}/download`,
                    undefined,
                    'exportacao.zip',
                  ),
                  { loading: 'Preparando o download da exportação…', success: 'Exportação baixada.' },
                )
                .catch(() => undefined)
            }
          >
            Baixar
          </Button>
        </div>
      ) : (
        <div className="stack-sm">
          <div>
            <Button variant="outline" size="sm" loading={exp.isPending} onClick={() => exp.mutate()}>
              Exportar antes
            </Button>
          </div>
          <Checkbox
            label="Excluir sem exportação prévia"
            checked={skip}
            onCheckedChange={(checked) => setSkip(checked === true)}
          />
        </div>
      )}
      <Field label="Motivo" required htmlFor="del-reason" hint="Mínimo de 10 caracteres.">
        <Textarea
          id="del-reason"
          rows={2}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          maxLength={500}
        />
      </Field>
      <Field
        label={
          <span>
            Digite <strong>{t.name}</strong> para confirmar
          </span>
        }
        required
        htmlFor="del-confirm"
      >
        <TextInput
          id="del-confirm"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          autoComplete="off"

          invalid={typed.length > 0 && typed.trim() !== t.name}
        />
      </Field>
    </FormModal>
  );
}

/** Renderiza o modal de ação selecionado. */
export function TenantActionModal({
  t,
  modal,
  onClose,
  trackExport,
}: {
  t: TenantDetail;
  modal: TenantModal;
  onClose: () => void;
  trackExport?: TrackExport;
}) {
  switch (modal) {
    case 'edit':
      return <EditModal t={t} onClose={onClose} />;
    case 'changePlan':
      return <ChangePlanModal t={t} onClose={onClose} />;
    case 'trial':
      return <TrialModal t={t} onClose={onClose} />;
    case 'suspend':
      return <SuspendModal t={t} onClose={onClose} />;
    case 'reactivate':
      return <ReactivateModal t={t} onClose={onClose} />;
    case 'cancel':
      return <CancelModal t={t} onClose={onClose} />;
    case 'transfer':
      return <TransferModal t={t} onClose={onClose} />;
    case 'delete':
      return <DeleteModal t={t} onClose={onClose} trackExport={trackExport} />;
    case 'revokeSessions':
    case 'export':
    case 'restore':
      return <SimpleModal t={t} onClose={onClose} kind={modal} trackExport={trackExport} />;
    default:
      return null;
  }
}
