import { useState, type ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button, Card, DescriptionList, Disclosure, EmptyState, Textarea, useToast } from '@orvya/ui';
import { BILLING_TYPE_LABEL, formatCpfCnpj, LIMIT_LABEL } from '@orvya/shared';
import { useEditorGuard } from '@/lib/useEditorGuard';
import { api, errorMessage } from '@/lib/api';
import { date, dateTime, money } from '@/lib/format';
import { StatusBadge, UsageBar, useSaPerms } from '../../ui';
import { fmtLimit, LIMIT_KEYS } from '../../components/shared';
import { TenantStatusBadge } from '../../components/tenant';
import type { TenantDetail } from '../../components/TenantActionModal';
import { cycleLabel } from '../../format';

type Row = [ReactNode, ReactNode];

export function OverviewTab({ t, onEdit }: { t: TenantDetail; onEdit: () => void }) {
  const perms = useSaPerms();
  const toast = useToast();
  const qc = useQueryClient();
  const [notes, setNotes] = useState(t.internalNotes ?? '');
  const saveNotes = useMutation({
    mutationFn: () => api.patch(`/superadmin/tenants/${t.id}`, { internalNotes: notes }),
    onMutate: () => toast.loading('Salvando observações…'),
    onSuccess: (_r, _v, id) => {
      editor.commit();
      toast.success('Observações salvas.', { id });
      qc.invalidateQueries({ queryKey: ['sa', 'tenant', t.id] });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const editor = useEditorGuard(notes, saveNotes.isPending);
  const a = t.address ?? {};
  const addr = [a.street, a.number, a.complement, a.district, a.city && `${a.city}${a.state ? `/${a.state}` : ''}`, a.postalCode].filter(Boolean).join(', ');
  const s = t.subscription;
  const subscription: Row[] = s ? [
    ['Acesso', <TenantStatusBadge t={t} />],
    ['Plano', `${s.plan.name} (${s.plan.code})`],
    ['Ciclo', cycleLabel(s.cycle)],
    ['Pagamento', <StatusBadge status={s.status} kind="subscription" />],
    ['Valor', s.isComplimentary ? 'Cortesia' : s.value ? money(s.value) : '—'],
    ['Próximo vencimento', date(t.billingSummary?.nextDueAt ?? s.currentPeriodEnd) || '—'],
    ...(t.billingSummary?.overdueDays ? [['Pagamento vencido', `${money(t.billingSummary.overdueValue)} em atraso há ${t.billingSummary.overdueDays} dias`] as Row] : []),
    ['Forma de pagamento', s.billingType ? BILLING_TYPE_LABEL[s.billingType as keyof typeof BILLING_TYPE_LABEL] ?? s.billingType : '—'],
    ...(t.status === 'TRIAL' ? [['Em avaliação até', date(t.trialEndsAt)] as Row] : []),
    ...(s.pendingPlan ? [['Mudança agendada', `${s.pendingPlan.code} em ${date(s.pendingChangeAt)}`] as Row] : []),
    ...(s.cancelAt ? [['Cancelamento em', date(s.cancelAt)] as Row] : []),
    ...(t.dunningPausedUntil ? [['Cobrança automática pausada até', date(t.dunningPausedUntil)] as Row] : []),
  ] : [];
  return (
    <div className="grid-main-side">
      <div className="stack">
        <Card
          title="Dados do escritório"
          action={
            perms.canWrite && !t.deletedAt ? (
              <Button variant="link" onClick={onEdit}>
                Editar
              </Button>
            ) : undefined
          }
        >
          <div className="stack-sm">
            <DescriptionList items={[['Titular', t.owner?.name ?? 'Responsável pendente'], ['Contato do titular', t.owner?.email ?? '—'], ['Nome', t.name]]} />
            <Disclosure title="Dados adicionais do cadastro">
              <DescriptionList items={[
                ['Identificador dos links', t.slug],
                ['E-mail', t.email],
                ['Telefone', t.phone],
                ['Endereço', addr || '—'],
                ['Site', t.website],
                ['CPF/CNPJ', t.document ? formatCpfCnpj(t.document) : '—'],
                ['CCM', t.ccm],
                ['OAB', t.oabNumber],
                ['Fuso horário', t.timezone],
              ]} />
            </Disclosure>
          </div>
        </Card>
        <Card title="Uso e limites">
          <div className="stack-sm">
            {LIMIT_KEYS.map((k) => (
              <div key={k}>
                <UsageBar
                  used={Number(t.usage[k] ?? 0)}
                  max={Number(t.limits[k] ?? 0)}
                  label={
                    <span>
                      {LIMIT_LABEL[k]}: {fmtLimit(k, t.usage[k])} de {fmtLimit(k, t.limits[k])}{' '}
                      <span className="muted">
                        ({t.limitSources?.[k] === 'CUSTOM' ? `Exceção concedida${t.customLimits?.[k]?.expiresAt ? ` até ${date(t.customLimits[k].expiresAt)}` : ''}` : 'Incluído no plano'})
                      </span>
                    </span>
                  }
                />
              </div>
            ))}
          </div>
        </Card>
        <Card title="Últimos eventos">
          {t.recentAudit.length === 0 ? (
            <EmptyState compact illustration="finance" title="Nenhum evento." />
          ) : (
            <ul className="stack-sm m-0 list-none p-0">
              {t.recentAudit.map((x) => (
                <li key={x.id}>
                  <strong>{x.summary ?? x.actionLabel ?? 'Ação administrativa'}</strong>
                  <div className="muted">{dateTime(x.createdAt)}</div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      <div className="stack">
        <Card title="Assinatura">
          {s ? (
            <div className="stack-sm">
              <DescriptionList items={subscription} />
              <Disclosure title="Informações do provedor">
                <DescriptionList items={[['Situação no provedor', s.asaasStatus ?? '—']]} />
              </Disclosure>
            </div>
          ) : (
            <p className="muted">Sem assinatura.</p>
          )}
        </Card>
        <Card title="Observações internas">
          <Textarea aria-label="Observações internas" rows={5} value={notes} onChange={(e) => setNotes(e.target.value)} disabled={!perms.canWrite} maxLength={2000} />
          {perms.canWrite && (
            <div className="mt-3 text-right">
              <Button size="sm" loading={saveNotes.isPending} onClick={() => saveNotes.mutate()} disabled={notes === (t.internalNotes ?? '')}>
                Salvar
              </Button>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
