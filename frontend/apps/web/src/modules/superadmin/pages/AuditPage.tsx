import { useMemo, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Icon, Autocomplete, Button, Checkbox, DateInput, Disclosure, Field, IconButton, PageHeader, Select, TextInput, Toolbar } from '@orvya/ui';
import { api } from '@/lib/api';
import { AdminTable, CsvButton, useQueryFilters, type AdminPage } from '../ui';
import { auditColumns, AuditDetailModal, type AuditItem } from '../components/shared';
import { loadTenants, loadUsers, withoutLabels } from '../components/lookups';

const iso = (d: Date) => d.toISOString().slice(0, 10);
const DEFAULTS = { from: iso(new Date(Date.now() - 7 * 86400000)), to: iso(new Date()), actorId: '', actorLabel: '', action: '', tenantId: '', tenantLabel: '', entity: '', entityId: '', platformOnly: '', impersonationOnly: '' };
const AREAS = [
  { value: 'tenant.', label: 'Escritórios' },
  { value: 'user.', label: 'Usuários' },
  { value: 'superadmin.', label: 'Administradores' },
  { value: 'plan.', label: 'Planos' },
  { value: 'subscription.', label: 'Assinaturas' },
  { value: 'invoice.', label: 'Cobranças' },
  { value: 'billing.', label: 'Cobrança automática e notificações' },
  { value: 'coupon.', label: 'Cupons' },
  { value: 'setting.', label: 'Configurações' },
  { value: 'integration.', label: 'Integrações' },
  { value: 'featureflag.', label: 'Recursos em teste' },
  { value: 'export.', label: 'Exportações' },
  { value: 'auth.', label: 'Login e acessos' },
  { value: 'ops.', label: 'Servidores' },
  { value: 'docker.', label: 'Contêineres' },
];

export default function AuditPage() {
  const f = useQueryFilters(DEFAULTS);
  const [open, setOpen] = useState<string | null>(null);
  const [entity, setEntity] = useState(f.values.entity);
  const [entityId, setEntityId] = useState(f.values.entityId);
  const query = useMemo(() => withoutLabels(f.values as Record<string, string>), [f.values]);
  const q = useQuery({ queryKey: ['sa', 'audit-logs', query], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<AdminPage<AuditItem>>('/superadmin/audit-logs', query, { signal }), placeholderData: keepPreviousData });
  return (
    <>
      <PageHeader title="Histórico de alterações" subtitle="Quem fez o quê no painel e nos escritórios." actions={<CsvButton path="/superadmin/audit-logs/export.csv" query={query} name="historico" />} />
      <Toolbar>
        <div className="row gap-2">
          <span className="muted">Período</span>
          <div className="w-38">
            <DateInput aria-label="De" value={f.values.from || null} onChange={(v) => f.set({ from: v })} />
          </div>
          <div className="w-38">
            <DateInput aria-label="Até" value={f.values.to || null} onChange={(v) => f.set({ to: v })} />
          </div>
        </div>
        <div className="w-56">
          <Autocomplete
            aria-label="Quem fez"
            placeholder="Quem fez"
            minChars={2}
            value={f.values.actorId ? { id: f.values.actorId, label: f.values.actorLabel || f.values.actorId } : null}
            onChange={(o) => f.set({ actorId: o?.id ?? null, actorLabel: o?.label ?? null })}
            load={loadUsers}
          />
        </div>
        <Select aria-label="Área" value={f.values.action} onChange={(e) => f.set({ action: e.target.value })} placeholder="Todas as áreas" options={AREAS} className="w-56" />
        <div className="w-56">
          <Autocomplete
            aria-label="Escritório"
            placeholder="Escritório"
            minChars={2}
            value={f.values.tenantId ? { id: f.values.tenantId, label: f.values.tenantLabel || f.values.tenantId } : null}
            onChange={(o) => f.set({ tenantId: o?.id ?? null, tenantLabel: o?.label ?? null })}
            load={loadTenants}
          />
        </div>
        <Checkbox label="Somente plataforma" checked={f.values.platformOnly === '1'} onCheckedChange={(checked) => f.set({ platformOnly: (checked === true) ? '1' : null })} />
        <Checkbox label="Somente acessos de atendimento" checked={f.values.impersonationOnly === '1'} onCheckedChange={(checked) => f.set({ impersonationOnly: (checked === true) ? '1' : null })} />
        {f.hasFilters && (
          <Button
            variant="link"
            onClick={() => {
              setEntity('');
              setEntityId('');
              f.clear();
            }}
          >
            Limpar filtros
          </Button>
        )}
      </Toolbar>
      <Disclosure title="Localizar um item específico" defaultOpen={!!(f.values.entity || f.values.entityId)} className="mb-4">
        <form
          className="row items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            f.set({ entity: entity.trim() || null, entityId: entityId.trim() || null });
          }}
        >
          <Field label="Tipo do item" hint="Ex.: Tenant, User, Plan"><TextInput aria-label="Tipo do item" value={entity} onChange={(e) => setEntity(e.target.value)} className="w-48" /></Field>
          <Field label="Código do item"><TextInput aria-label="Código do item" value={entityId} onChange={(e) => setEntityId(e.target.value)} className="w-56" /></Field>
          <Button type="submit" variant="outline">Aplicar</Button>
        </form>
      </Disclosure>
      <AdminTable
        caption="Histórico de alterações"
        query={q}
        columns={auditColumns(true)}
        rowKey={(r) => r.id}
        onRowClick={(r) => setOpen(r.id)}
        filters={f}
        emptyText="Nenhuma alteração registrada no período."
        actions={(r) => (
          <IconButton label="Ver detalhes" onClick={() => setOpen(r.id)}>
            <Icon name="visibility" size={16} />
          </IconButton>
        )}
      />
      <AuditDetailModal id={open} onClose={() => setOpen(null)} />
    </>
  );
}
