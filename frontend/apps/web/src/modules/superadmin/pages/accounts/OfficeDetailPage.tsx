import { useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BackLink, Badge, Banner, Button, EntityIcon, PageHeader, RowMenu, Skeleton, Tabs } from '@orvya/ui';
import { Building2Icon, LogIn, Pencil } from '@orvya/ui/icons';
import { formatCpfCnpj, SUSPEND_REASON_LABEL } from '@orvya/shared';
import { date, dateTime } from '@/lib/format';
import { api } from '@/lib/api';
import { ErrorCard, useSaPerms } from '../../ui';
import { AdminCheckoutModal } from '../../billing/AdminCheckoutModal';
import { getTenantActions } from '../../components/tenantActions';
import { AuditList, ImpersonateModal, LimitsModal } from '../../components/shared';
import { TenantActionModal, useExportTracker, type TenantDetail, type TenantModal } from '../../components/TenantActionModal';
import { TenantStatusBadge } from '../../components/tenant';
import { cycleLabel } from '../../format';
import { accountsPath, type OfficeTab } from '../../paths';
import { useUrlTab } from '../../kit';
import { OverviewTab } from '../tenant/OverviewTab';
import { MembersTab } from '../tenant/MembersTab';
import { BillingTab } from '../tenant/BillingTab';
import { LimitsTab } from '../tenant/LimitsTab';
import { IntegrationsTab } from '../tenant/IntegrationsTab';
import { ExportsTab } from '../tenant/ExportsTab';
import { OfficeFeaturesCard } from './OfficeFeaturesCard';

const TABS: readonly OfficeTab[] = ['overview', 'members', 'plan', 'billing', 'integrations', 'activity', 'exports'];
const MODALS: TenantModal[] = ['edit', 'changePlan', 'trial', 'suspend', 'reactivate', 'cancel', 'transfer', 'revokeSessions', 'export', 'delete', 'restore'];

/** Detalhe do escritório: visão geral, membros, plano e limites, cobranças, integrações, atividades e exportações. */
export default function OfficeDetailPage() {
  const { id = '' } = useParams();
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
  const q = useQuery({ queryKey: ['sa', 'tenant', id], queryFn: ({ signal }) => api.get<TenantDetail>(`/superadmin/tenants/${id}`, undefined, { signal }) });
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
    setParams((previous) => { const next = new URLSearchParams(previous); next.delete('action'); return next; }, { replace: true });
  }, [params, setParams, q.data, perms]);

  if (q.isError) return <><BackLink to={accountsPath('offices')} label="Contas e usuários" /><ErrorCard error={q.error} onRetry={q.refetch} /></>;
  const t = q.data;
  if (!t) return <><BackLink to={accountsPath('offices')} label="Contas e usuários" /><Skeleton height={120} /><div className="mt-6"><Skeleton height={20} count={6} /></div></>;

  const deleted = !!t.deletedAt;
  const s = t.subscription;
  const a = getTenantActions(t, perms);
  const menu = [
    { label: 'Alterar plano', onClick: () => setModal('changePlan'), ...a.changePlan },
    { label: 'Prorrogar avaliação', onClick: () => setModal('trial'), ...a.trial },
    { label: 'Conceder exceção de capacidade', onClick: () => setLimits(true), hidden: deleted || !perms.canBilling },
    { label: 'Cancelar assinatura', onClick: () => setModal('cancel'), ...a.cancel },
    { separator: true },
    { label: 'Suspender', onClick: () => setModal('suspend'), ...a.suspend },
    { label: 'Reativar', onClick: () => setModal('reactivate'), ...a.reactivate },
    { label: 'Transferir titularidade', onClick: () => setModal('transfer'), ...a.transfer },
    { label: 'Encerrar sessões de todos', onClick: () => setModal('revokeSessions'), ...a.revokeSessions },
    { label: 'Exportar dados', onClick: () => setModal('export'), ...a.export },
    { label: 'Ver usuários na lista geral', onClick: () => navigate(accountsPath('users', { tenantId: t.id, tenantName: t.name })), hidden: !perms.canClients },
    { separator: true },
    ...(deleted && !a.restore.disabled ? [{ label: 'Restaurar', onClick: () => setModal('restore'), ...a.restore }] : []),
    { label: deleted ? 'Concluir exclusão' : 'Excluir escritório', danger: true, onClick: () => setModal('delete'), ...a.delete },
  ];
  const meta = [
    t.email, t.document ? formatCpfCnpj(t.document) : null,
    `cliente desde ${date(t.createdAt)}`,
    t.owner ? `titular: ${t.owner.name}` : 'titular pendente',
  ].filter(Boolean).join(' · ');
  return (
    <>
      {unavailable && <div className="mb-4"><Banner tone="warning">{unavailable}</Banner></div>}
      <PageHeader
        back={<BackLink to={accountsPath('offices')} label="Contas e usuários" />}
        media={<EntityIcon size="lg" active={!deleted}><Building2Icon /></EntityIcon>}
        title={t.name}
        badges={<>
          <TenantStatusBadge t={t} />
          {s && <Badge tone="info">{s.plan.name} · {cycleLabel(s.cycle).toLowerCase()}</Badge>}
          {s?.isComplimentary && <Badge tone="neutral">Cortesia</Badge>}
        </>}
        subtitle={meta}
        alert={deleted
          ? `Excluído em ${dateTime(t.deletedAt)}. ${t.purgedAt ? `Exclusão definitiva concluída em ${dateTime(t.purgedAt)}.` : 'Exclusão definitiva pendente.'}`
          : t.status === 'SUSPENDED'
            ? `Suspenso em ${dateTime(t.suspendedAt)}. Motivo: ${SUSPEND_REASON_LABEL[t.suspendedReason ?? ''] ?? t.suspendedReason ?? 'não informado'}.`
            : undefined}
        actions={<>
          {!deleted && perms.canClients && <Button variant="outline" icon={<LogIn />} onClick={() => setImpersonate(true)}>Acessar para atendimento</Button>}
          {!a.edit.hidden && <Button variant="outline" icon={<Pencil />} disabled={a.edit.disabled} onClick={() => setModal('edit')}>Editar</Button>}
          {perms.canBilling && !deleted && s?.status === 'TRIAL' && <Button onClick={() => setCheckout(true)}>Enviar contratação</Button>}
          {(perms.canWrite || perms.canBilling) && <RowMenu items={menu} label="Mais ações" />}
        </>}
      />
      <Tabs<OfficeTab>
        ariaLabel="Seções do escritório"
        className="mb-5"
        value={tab}
        onChange={setTab}
        items={[
          { key: 'overview', label: 'Visão geral' },
          { key: 'members', label: 'Membros', count: t.activeMembers },
          { key: 'plan', label: 'Plano e limites' },
          { key: 'billing', label: 'Cobranças' },
          { key: 'integrations', label: 'Integrações' },
          { key: 'activity', label: 'Atividades' },
          { key: 'exports', label: 'Exportações' },
        ]}
      />
      {tab === 'overview' && <OverviewTab t={t} onEdit={() => setModal('edit')} />}
      {tab === 'members' && <MembersTab t={t} />}
      {tab === 'plan' && (
        <div className="space-y-6">
          <LimitsTab t={t} onAdjust={() => setLimits(true)} />
          <OfficeFeaturesCard tenantId={t.id} />
        </div>
      )}
      {tab === 'billing' && (
        <>
          <p className="mt-0 mb-4 text-sm text-muted-foreground">Assinatura do Orvya e cobranças da plataforma a este escritório. As cobranças que o escritório emite aos próprios clientes ficam em Integrações.</p>
          <BillingTab t={t} />
        </>
      )}
      {tab === 'integrations' && (
        <>
          <p className="mt-0 mb-4 text-sm text-muted-foreground">Contas que o escritório conectou (Asaas ou Efí) para cobrar os próprios clientes. Credenciais ficam com o escritório e aparecem mascaradas.</p>
          <IntegrationsTab id={t.id} />
        </>
      )}
      {tab === 'activity' && <AuditList path={`/superadmin/tenants/${t.id}/audit`} withTenant={false} />}
      {tab === 'exports' && <ExportsTab t={t} onRequest={() => setModal('export')} />}
      {checkout && s && <AdminCheckoutModal subscriptionId={s.id} tenant={{ name: t.name, document: t.document, email: t.email ?? t.owner?.email ?? null }} currentPlan={s.plan.code} currentBillingType={s.billingType} onClose={() => setCheckout(false)} onDone={() => { void qc.invalidateQueries({ queryKey: ['sa', 'tenant', t.id] }); }} />}
      {modal && <TenantActionModal t={t} modal={modal} onClose={() => setModal(null)} trackExport={trackExport} />}
      {impersonate && <ImpersonateModal tenant={{ id: t.id, name: t.name }} onClose={() => setImpersonate(false)} />}
      {limits && <LimitsModal tenant={{ id: t.id, name: t.name }} planLimits={t.planLimits ?? undefined} custom={t.customLimits} onClose={() => setLimits(false)} />}
    </>
  );
}

