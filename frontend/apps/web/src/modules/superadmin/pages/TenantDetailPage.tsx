import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon, Banner, Button, Disclosure, Dropdown, PageHeader, Skeleton, Tabs } from '@orvya/ui';
import { SUSPEND_REASON_LABEL } from '@orvya/shared';
import { api } from '@/lib/api';
import { date, dateTime } from '@/lib/format';
import { AdminCheckoutModal } from '../billing/AdminCheckoutModal';
import { getTenantActions } from '../components/tenantActions';
import { ErrorCard, useSaPerms } from '../ui';
import { AuditList, ImpersonateModal, LimitsModal } from '../components/shared';
import { TenantActionModal, useExportTracker, type TenantDetail, type TenantModal } from '../components/TenantActionModal';
import { TenantStatusBadge } from '../components/tenant';
import { cycleLabel } from '../format';
import { OverviewTab } from './tenant/OverviewTab';
import { MembersTab } from './tenant/MembersTab';
import { BillingTab } from './tenant/BillingTab';
import { LimitsTab } from './tenant/LimitsTab';
import { IntegrationsTab } from './tenant/IntegrationsTab';
import { ExportsTab } from './tenant/ExportsTab';

type Tab = 'overview' | 'users' | 'billing' | 'limits' | 'integrations' | 'audit' | 'exports';
const TABS: { key: Tab; label: string }[] = [
  { key: 'overview', label: 'Resumo' },
  { key: 'users', label: 'Pessoas' },
  { key: 'billing', label: 'Assinatura e cobranças' },
  { key: 'limits', label: 'Uso' },
  { key: 'integrations', label: 'Integrações' },
  { key: 'audit', label: 'Histórico' },
  { key: 'exports', label: 'Exportações' },
];
const AREA_HISTORY_TABS: string[] = ['overview', 'users', 'billing', 'limits'];
const MODALS: TenantModal[] = ['edit', 'changePlan', 'trial', 'suspend', 'reactivate', 'cancel', 'transfer', 'revokeSessions', 'export', 'delete', 'restore'];

export default function TenantDetailPage() {
  const { id = '', tab: requestedTab = 'overview' } = useParams();
  const navigate = useNavigate();
  const tab = ['overview', 'users', 'billing', 'limits', 'integrations', 'audit', 'exports'].includes(requestedTab) ? requestedTab : 'overview';
  const [sp, setSp] = useSearchParams();
  const perms = useSaPerms();
  const [modal, setModal] = useState<TenantModal>(null);
  const [unavailable, setUnavailable] = useState<string | null>(null);
  const [imp, setImp] = useState(false);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const qc = useQueryClient();
  const [limitsOpen, setLimitsOpen] = useState(false);
  const q = useQuery({ queryKey: ['sa', 'tenant', id], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<TenantDetail>(`/superadmin/tenants/${id}`, undefined, { signal }) });
  const trackExport = useExportTracker(id);

  useEffect(() => {
    const a = sp.get('action') as TenantModal;
    if (a && MODALS.includes(a) && q.data) {
      const availability = getTenantActions(q.data, perms)[a];
      if (!availability.hidden && !availability.disabled) setModal(a); else setUnavailable(availability.reason ?? 'Seu acesso não permite esta ação.');
      sp.delete('action');
      setSp(sp, { replace: true });
    }
  }, [sp, setSp, perms.canWrite, q.data]);

  if (q.isError) return <ErrorCard error={q.error} onRetry={q.refetch} />;
  const t = q.data;
  if (!t)
    return (
      <>
        <Skeleton height={32} width={320} />
        <div className="mt-6">
          <Skeleton height={20} count={8} />
        </div>
      </>
    );
  const deleted = !!t.deletedAt;
  const st = t.status;
  const s = t.subscription;
  const availability = getTenantActions(t, perms);
  const menu = [
    { label: 'Editar dados', onClick: () => setModal('edit'), ...availability.edit},
    { label: 'Alterar plano', onClick: () => setModal('changePlan'), ...availability.changePlan},
    { label: 'Prorrogar avaliação', onClick: () => setModal('trial'), ...availability.trial},
    { label: 'Conceder exceção de capacidade', onClick: () => setLimitsOpen(true), hidden: deleted || !perms.canBilling },
    { label: 'Suspender', onClick: () => setModal('suspend'), ...availability.suspend},
    { label: 'Reativar', onClick: () => setModal('reactivate'), ...availability.reactivate},
    { label: 'Cancelar assinatura', onClick: () => setModal('cancel'), ...availability.cancel},
    { label: 'Transferir titularidade', onClick: () => setModal('transfer'), ...availability.transfer},
    { label: 'Revogar sessões de todos', onClick: () => setModal('revokeSessions'), ...availability.revokeSessions },
    { label: 'Exportar dados', onClick: () => setModal('export'), ...availability.export },
    { separator: true },
    { label: deleted ? 'Concluir exclusão' : 'Excluir', danger: true, onClick: () => setModal('delete'), ...availability.delete },
    ...(deleted && !availability.restore.disabled ? [{ label: 'Restaurar', onClick: () => setModal('restore'), ...availability.restore }] : []),
  ];
  return (
    <>
      {unavailable && <div className="mb-4"><Banner tone="warning">{unavailable}</Banner></div>}
      <PageHeader
        back={
          <Link to="/superadmin/tenants">
            <Icon name="arrow_back" size={14} /> Escritórios
          </Link>
        }
        title={
          <span className="row">
            {t.name} <TenantStatusBadge t={t} />
          </span>
        }
        subtitle={
          <span>
            {s ? `${s.plan.name} · ${cycleLabel(s.cycle).toLowerCase()}${s.isComplimentary ? ' · Cortesia' : ''}` : 'Sem assinatura'} · Criado em {date(t.createdAt)}
            {t.owner ? ` · Titular: ${t.owner.name}` : ''}
          </span>
        }
        actions={
          <>
            {!deleted && perms.canClients && (
              <Button icon={<Icon name="login" size={16} />} onClick={() => setImp(true)}>
                Acessar para atendimento
              </Button>
            )}
            {!availability.edit.hidden && <Button variant="outline" onClick={() => setModal('edit')}>Editar cadastro</Button>}
            {perms.canBilling && !deleted && s?.status === 'TRIAL' && <Button onClick={() => setCheckoutOpen(true)}>Enviar contratação</Button>}
            {perms.canBilling && !deleted && <Button variant="outline" onClick={() => navigate(`/superadmin/tenants/${id}/billing`)}>Gerenciar assinatura</Button>}
            {(perms.canWrite || perms.canBilling) && (
              <Dropdown
                align="end"
                trigger={(p) => (
                  <Button variant="outline" iconRight={<Icon name="keyboard_arrow_down" size={14} />} {...p}>
                    Ações
                  </Button>
                )}
                items={menu}
              />
            )}
          </>
        }
      />
      {deleted && (
        <div className="mb-5">
          <Banner tone="danger" title="Escritório excluído">
            Excluído em {dateTime(t.deletedAt)}. {t.purgedAt ? `Exclusão definitiva concluída em ${dateTime(t.purgedAt)}.` : 'Exclusão definitiva pendente.'} Motivo: {t.deletionReason ?? '—'}
          </Banner>
        </div>
      )}
      {st === 'SUSPENDED' && !deleted && (
        <div className="mb-5">
          <Banner tone="warning" title="Escritório suspenso">
            Suspenso em {dateTime(t.suspendedAt)}. Motivo: {SUSPEND_REASON_LABEL[t.suspendedReason ?? ''] ?? t.suspendedReason ?? 'não informado'}.
          </Banner>
        </div>
      )}
      <Tabs items={TABS} value={tab as Tab} renderLink={(item, props) => <Link to={`/superadmin/tenants/${id}/${item.key}`} {...props}>{item.label}{item.badge}</Link>} ariaLabel="Seções do escritório" />
      <div className="mt-6">
        {tab === 'overview' && <OverviewTab t={t} onEdit={() => setModal('edit')} />}
        {tab === 'users' && <MembersTab t={t} />}
        {tab === 'billing' && <BillingTab t={t} />}
        {tab === 'limits' && <LimitsTab t={t} onAdjust={() => setLimitsOpen(true)} />}
        {tab === 'integrations' && <IntegrationsTab id={t.id} />}
        {tab === 'audit' && <AuditList path={`/superadmin/tenants/${t.id}/audit`} withTenant={false} />}
        {tab === 'exports' && <ExportsTab t={t} onRequest={() => setModal('export')} />}
        {AREA_HISTORY_TABS.includes(tab) && <TenantHistory id={t.id} area={tab} />}
      </div>
      {checkoutOpen && s && <AdminCheckoutModal subscriptionId={s.id} tenant={{ name: t.name, document: t.document, email: t.email ?? t.owner?.email ?? null }} currentPlan={s.plan.code} currentBillingType={s.billingType} onClose={() => setCheckoutOpen(false)} onDone={() => { void qc.invalidateQueries({ queryKey: ['sa', 'tenant', t.id] }); }} />}
      {modal && <TenantActionModal t={t} modal={modal} onClose={() => setModal(null)} trackExport={trackExport} />}
      {imp && <ImpersonateModal tenant={{ id: t.id, name: t.name }} onClose={() => setImp(false)} />}
      {limitsOpen && <LimitsModal tenant={{ id: t.id, name: t.name }} planLimits={t.planLimits ?? undefined} custom={t.customLimits} onClose={() => setLimitsOpen(false)} />}
    </>
  );
}

function TenantHistory({ id, area }: { id: string; area: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Disclosure className="mt-5" title="Histórico desta área" open={open} onOpenChange={setOpen}>
      {open && <AuditList path={`/superadmin/tenants/${id}/audit`} query={{ area }} withTenant={false} />}
    </Disclosure>
  );
}
