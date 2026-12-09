/** Mesma disponibilidade na lista, no detalhe e na entrada por URL; API revalida ao executar. */
export function getTenantActions(
  t: {
    status: string;
    deletedAt?: string | null;
    suspendedReason?: string | null;
    subscription?: unknown;
    subscriptionStatus?: string | null;
    plan?: unknown;
    activeMembers?: number;
    purgeScheduledAt?: string | null;
    purgedAt?: string | null;
  },
  p: { canClients: boolean; canWrite: boolean; canDeleteTenants: boolean; canBilling?: boolean },
) {
  const write = p.canClients && p.canWrite;
  const alive = !t.deletedAt;
  const can = (
    eligible: boolean,
    reason = 'Esta ação não está disponível no estado atual do escritório.',
  ) => ({ hidden: !write, disabled: !eligible, reason: eligible ? undefined : reason });
  const subscription = t.subscription as { status?: string; cancelAt?: string | null } | undefined;
  const pending = (subscription?.status ?? t.subscriptionStatus) === 'PENDING_PAYMENT';
  const commercial = (action: ReturnType<typeof can>) => ({
    ...action,
    hidden: action.hidden || !p.canBilling,
  });
  return {
    edit: can(alive),
    changePlan: commercial(
      can(
        alive && !pending && !subscription?.cancelAt && !!(t.subscription ?? t.plan),
        'Conclua a contratação pendente ou desfaça o cancelamento antes de trocar o plano.',
      ),
    ),
    trial: commercial(
      can(
        alive &&
          (t.status === 'TRIAL' || (t.status === 'SUSPENDED' && t.suspendedReason === 'TRIAL_EXPIRED')),
        'Só escritórios em teste grátis, ou com o teste grátis encerrado, podem receber mais dias de teste.',
      ),
    ),
    suspend: can(alive && ['TRIAL', 'ACTIVE', 'PAST_DUE'].includes(t.status)),
    reactivate: commercial(can(alive && ['SUSPENDED', 'CANCELED'].includes(t.status))),
    cancel: commercial(
      can(
        alive &&
          !pending &&
          !subscription?.cancelAt &&
          ['TRIAL', 'ACTIVE', 'PAST_DUE', 'SUSPENDED'].includes(t.status),
      ),
    ),
    transfer: can(alive && (t.activeMembers === undefined || t.activeMembers >= 2)),
    revokeSessions: can(alive),
    export: can(alive),
    delete: { ...can(!t.purgedAt), hidden: !write || !p.canDeleteTenants },
    restore: can(
      !!t.deletedAt && !t.purgedAt && !!t.purgeScheduledAt && new Date(t.purgeScheduledAt) > new Date(),
    ),
  };
}
