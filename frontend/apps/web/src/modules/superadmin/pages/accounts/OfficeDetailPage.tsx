import { useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BackLink, Badge, Banner, Button, Icon, RowMenu, Skeleton, Tabs } from '@orvya/ui';
import { LogIn, SquarePen } from '@orvya/ui/icons';
import { formatCpfCnpj, SUSPEND_REASON_LABEL } from '@orvya/shared';
import { date, dateTime, money } from '@/lib/format';
import { api } from '@/lib/api';
import { ErrorCard, useSaPerms } from '../../ui';
import { AdminCheckoutModal } from '../../billing/AdminCheckoutModal';
import { getTenantActions } from '../../components/tenantActions';
import { AuditList, ImpersonateModal, LimitsModal, StaleNotice } from '../../components/shared';
import {
  TenantActionModal,
  useExportTracker,
  type TenantDetail,
  type TenantModal,
} from '../../components/TenantActionModal';
import { TenantStatusBadge, trialActionLabel } from '../../components/tenant';
import { cycleLabel } from '../../format';
import { accountsPath, type OfficeTab } from '../../paths';
import { HeroHeader, useUrlTab } from '../../kit';
import { OverviewTab } from '../tenant/OverviewTab';
import { MembersTab } from '../tenant/MembersTab';
import { BillingTab } from '../tenant/BillingTab';
import { LimitsTab } from '../tenant/LimitsTab';
import { IntegrationsTab } from '../tenant/IntegrationsTab';
import { ExportsTab } from '../tenant/ExportsTab';

const TABS: readonly OfficeTab[] = [
  'overview',
  'members',
  'plan',
  'billing',
  'integrations',
  'activity',
  'exports',
];
const MODALS: TenantModal[] = [
  'edit',
  'changePlan',
  'trial',
  'suspend',
  'reactivate',
  'cancel',
  'transfer',
  'revokeSessions',
  'export',
  'delete',
  'restore',
];

/** Motivos do aviso de suspensão: os que a equipe escolhe e o que o próprio sistema grava. */
const SUSPENDED_BY: Record<string, string> = {
  ...SUSPEND_REASON_LABEL,
  PAYMENT_REQUIRED: 'Contratação sem pagamento',
};

/** Detalhe do escritório: cadastro, membros, plano e limites, assinatura e faturas, contas de cobrança, atividades e exportações. */
export default function OfficeDetailPage() {
  const { id = '' } = useParams();
  // Uma ficha por escritório: trocar de escritório não leva o texto, a página da lista nem a janela aberta do anterior.
  return <OfficeDetail key={id} id={id} />;
}

function OfficeDetail({ id }: { id: string }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const perms = useSaPerms();
  const [tab, setTab] = useUrlTab<OfficeTab>(TABS, 'overview');
  const [params, setParams] = useSearchParams();
  const [modal, setModal] = useState<TenantModal>(null);
  const [unavailable, setUnavailable] = useState<string | null>(null);
  const [impersonate, setImpersonate] = useState(false);
  const [checkout, setCheckout] = useState(false);
  const [limits, setLimits] = useState(false);
  const q = useQuery({
    queryKey: ['sa', 'tenant', id],
    queryFn: ({ signal }) => api.get<TenantDetail>(`/superadmin/tenants/${id}`, undefined, { signal }),
  });
  const trackExport = useExportTracker(id);

  // Ações vindas da listagem (`?action=`): abrem a mesma confirmação, se o estado e o acesso permitirem.
  useEffect(() => {
    const action = params.get('action') as TenantModal;
    if (!action || !q.data) return;
    if (MODALS.includes(action)) {
      const availability = getTenantActions(q.data, perms)[action as Exclude<TenantModal, null>];
      if (availability && !availability.hidden && !availability.disabled) setModal(action);
      else setUnavailable(availability?.reason ?? 'Seu acesso não permite esta ação.');
    }
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.delete('action');
        return next;
      },
      { replace: true },
    );
  }, [params, setParams, q.data, perms]);

  // Só sem dados: uma releitura que falha não pode fechar a janela que a pessoa está preenchendo.
  if (q.isError && !q.data)
    return (
      <>
        <BackLink to={accountsPath('offices')} label="Contas e usuários" />
        <ErrorCard error={q.error} onRetry={q.refetch} />
      </>
    );
  const t = q.data;
  if (!t)
    return (
      <>
        <BackLink to={accountsPath('offices')} label="Contas e usuários" />
        <Skeleton height={120} />
        <div className="mt-6">
          <Skeleton height={20} count={6} />
        </div>
      </>
    );

  const deleted = !!t.deletedAt;
  const s = t.subscription;
  const a = getTenantActions(t, perms);
  const menu = [
    { label: 'Alterar plano', onClick: () => setModal('changePlan'), ...a.changePlan },
    { label: trialActionLabel(t), onClick: () => setModal('trial'), ...a.trial },
    {
      label: 'Conceder exceção de capacidade',
      onClick: () => setLimits(true),
      hidden: deleted || !perms.canBilling,
    },
    { label: 'Cancelar assinatura', onClick: () => setModal('cancel'), ...a.cancel },
    { separator: true },
    { label: 'Suspender', onClick: () => setModal('suspend'), ...a.suspend },
    { label: 'Reativar', onClick: () => setModal('reactivate'), ...a.reactivate },
    { label: 'Transferir titularidade', onClick: () => setModal('transfer'), ...a.transfer },
    { label: 'Encerrar sessões de todos', onClick: () => setModal('revokeSessions'), ...a.revokeSessions },
    { label: 'Exportar dados', onClick: () => setModal('export'), ...a.export },
    {
      label: 'Ver usuários na lista geral',
      onClick: () => navigate(accountsPath('users', { tenantId: t.id, tenantName: t.name })),
      hidden: !perms.canClients,
    },
    { separator: true },
    ...(deleted && !a.restore.disabled
      ? [{ label: 'Restaurar', onClick: () => setModal('restore'), ...a.restore }]
      : []),
    {
      label: deleted ? 'Concluir exclusão' : 'Excluir escritório',
      danger: true,
      onClick: () => setModal('delete'),
      ...a.delete,
    },
  ];
  const monthly = s?.monthlyValue ?? s?.value ?? null;
  const trialing = s?.status === 'TRIAL';
  return (
    <>
      {q.isError && <StaleNotice what="esta ficha" onRetry={() => void q.refetch()} />}
      {unavailable && (
        <div className="mb-4">
          <Banner tone="warning">{unavailable}</Banner>
        </div>
      )}
      <HeroHeader
        back={<BackLink to={accountsPath('offices')} label="Contas e usuários" />}
        title={t.name}
        badges={
          <>
            <TenantStatusBadge t={t} />
            {s && (
              <Badge tone="info">
                {s.plan.name} · {cycleLabel(s.cycle).toLowerCase()}
              </Badge>
            )}
            {s?.isComplimentary && <Badge tone="neutral">Cortesia</Badge>}
          </>
        }
        details={[
          ...(t.email ? [{ icon: 'envelope' as const, text: t.email }] : []),
          ...(t.document ? [{ icon: 'id-card' as const, text: formatCpfCnpj(t.document) }] : []),
          { icon: 'calendar' as const, text: `cliente desde ${date(t.createdAt)}` },
          { icon: 'user' as const, text: t.owner ? `titular: ${t.owner.name}` : 'titular pendente' },
        ]}
        alert={
          deleted
            ? `Excluído em ${dateTime(t.deletedAt)}. ${t.purgedAt ? `Exclusão definitiva concluída em ${dateTime(t.purgedAt)}.` : 'Exclusão definitiva pendente.'}`
            : t.status === 'SUSPENDED'
              ? `Suspenso em ${dateTime(t.suspendedAt)}. Motivo: ${SUSPENDED_BY[t.suspendedReason ?? ''] ?? 'não informado'}.`
              : undefined
        }
        actions={
          <>
            {!deleted && perms.canClients && (
              <Button variant="outline" icon={<LogIn />} onClick={() => setImpersonate(true)}>
                Acessar para atendimento
              </Button>
            )}
            {!a.edit.hidden && (
              <Button
                variant="outline"
                icon={<SquarePen />}
                disabled={a.edit.disabled}
                onClick={() => setModal('edit')}
              >
                Editar
              </Button>
            )}
            {!a.trial.hidden && !a.trial.disabled && (
              <Button variant="outline" onClick={() => setModal('trial')}>
                {trialActionLabel(t)}
              </Button>
            )}
            {perms.canBilling && !deleted && (s?.status === 'TRIAL' || s?.status === 'CANCELED') && (
              <Button onClick={() => setCheckout(true)}>Enviar contratação</Button>
            )}
            {(perms.canWrite || perms.canBilling) && <RowMenu items={menu} label="Mais ações" />}
          </>
        }
        facts={[
          { icon: 'layer-group', label: 'Plano', value: s?.plan.name ?? 'Sem plano', tone: 'text-primary' },
          {
            icon: 'users',
            label: 'Membros ativos',
            value: t.activeMembers.toLocaleString('pt-BR'),
            tone: 'text-success',
          },
          {
            icon: 'wallet',
            label: 'Mensalidade',
            value: s?.isComplimentary ? 'Cortesia' : monthly ? money(monthly) : '—',
            tone: 'text-warning',
          },
          trialing
            ? { icon: 'clock', label: 'Teste grátis até', value: t.trialEndsAt ? date(t.trialEndsAt) : '—' }
            : {
                icon: 'calendar-check',
                label: 'Próximo vencimento',
                value: t.billingSummary?.nextDueAt ? date(t.billingSummary.nextDueAt) : '—',
              },
        ]}
      />
      <Tabs<OfficeTab>
        ariaLabel="Seções do escritório"
        className="mb-5"
        value={tab}
        onChange={setTab}
        items={[
          { key: 'overview', label: 'Cadastro', icon: <Icon name="id-card" /> },
          { key: 'members', label: 'Membros', icon: <Icon name="users" />, count: t.activeMembers },
          { key: 'plan', label: 'Plano e limites', icon: <Icon name="layer-group" /> },
          { key: 'billing', label: 'Assinatura e faturas', icon: <Icon name="receipt" /> },
          { key: 'integrations', label: 'Contas de cobrança', icon: <Icon name="wallet" /> },
          { key: 'activity', label: 'Atividades', icon: <Icon name="history" /> },
          { key: 'exports', label: 'Exportações', icon: <Icon name="download" /> },
        ]}
      />
      {tab === 'overview' && <OverviewTab t={t} onEdit={() => setModal('edit')} />}
      {tab === 'members' && <MembersTab t={t} />}
      {tab === 'plan' && <LimitsTab t={t} onAdjust={() => setLimits(true)} />}
      {tab === 'billing' && <BillingTab t={t} />}
      {tab === 'integrations' && <IntegrationsTab id={t.id} />}
      {tab === 'activity' && <AuditList path={`/superadmin/tenants/${t.id}/audit`} withTenant={false} />}
      {tab === 'exports' && <ExportsTab t={t} onRequest={() => setModal('export')} />}
      {checkout && s && (
        <AdminCheckoutModal
          subscriptionId={s.id}
          tenant={{ name: t.name, document: t.document, email: t.email ?? t.owner?.email ?? null }}
          currentPlan={s.plan.code}
          currentBillingType={s.billingType}
          onClose={() => setCheckout(false)}
          onDone={() => {
            void qc.invalidateQueries({ queryKey: ['sa', 'tenant', t.id] });
          }}
        />
      )}
      {modal && (
        <TenantActionModal t={t} modal={modal} onClose={() => setModal(null)} trackExport={trackExport} />
      )}
      {impersonate && (
        <ImpersonateModal tenant={{ id: t.id, name: t.name }} onClose={() => setImpersonate(false)} />
      )}
      {limits && (
        <LimitsModal
          tenant={{ id: t.id, name: t.name }}
          planLimits={t.planLimits ?? undefined}
          custom={t.customLimits}
          limits={t.limits}
          usage={t.usage}
          onClose={() => setLimits(false)}
        />
      )}
    </>
  );
}
