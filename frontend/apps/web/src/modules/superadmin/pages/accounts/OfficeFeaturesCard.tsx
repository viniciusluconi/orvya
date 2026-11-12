import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Card, Select, Skeleton, useToast } from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { ErrorCard, useSaPerms } from '../../ui';
import { FEATURE_SOURCE_LABEL, type OfficeFeature } from '../features/types';

/**
 * Funcionalidades efetivas deste escritório, com a origem de cada decisão. A exceção do escritório (ligar/desligar)
 * só existe para funcionalidades controladas por chave; as do plano mudam em Planos.
 */
export function OfficeFeaturesCard({ tenantId }: { tenantId: string }) {
  const perms = useSaPerms();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['sa', 'features', 'tenant', tenantId],
    queryFn: ({ signal }) => api.get<OfficeFeature[]>(`/superadmin/features/tenants/${tenantId}`, undefined, { signal }),
    enabled: perms.canOperations,
  });
  const override = useMutation({
    mutationFn: ({ key, enabled }: { key: string; enabled: boolean | null }) => api.put(`/superadmin/feature-flags/${encodeURIComponent(key)}/tenants/${tenantId}`, { enabled }),
    onMutate: () => toast.loading('Salvando exceção…'),
    onSuccess: (_r, _v, id) => { toast.success('Exceção do escritório atualizada.', { id }); void qc.invalidateQueries({ queryKey: ['sa', 'features'] }); },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  if (!perms.canOperations) return null;
  return (
    <Card
      title="Funcionalidades do escritório"
      flush
      footer={<p className="m-0 text-xs text-muted-foreground">Funcionalidade ligada não dá acesso por si: o que cada pessoa pode fazer continua definido pelo perfil e pelas permissões no escritório.</p>}
    >
      {q.isError ? <div className="px-5"><ErrorCard error={q.error} onRetry={q.refetch} /></div> : !q.data ? <div className="px-5"><Skeleton count={4} /></div> : (
        <ul className="m-0 list-none divide-y divide-border p-0">
          {q.data.map((f) => (
            <li key={f.key} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
              <div className="min-w-0">
                <p className="m-0 font-semibold">{f.label}</p>
                <p className="m-0 text-xs text-muted-foreground">{FEATURE_SOURCE_LABEL[f.source]}{f.planName && f.source === 'plan' ? ` (${f.planName})` : ''}</p>
              </div>
              <div className="flex items-center gap-3">
                <Badge tone={f.enabled ? 'success' : 'neutral'}>{f.enabled ? 'Ligada' : 'Desligada'}</Badge>
                {f.overridable && (
                  <div className="w-44">
                    <Select
                      aria-label={`Exceção para ${f.label}`}
                      value={f.override === null ? '' : f.override ? 'on' : 'off'}
                      disabled={!perms.canWrite || override.isPending}
                      onChange={(event) => override.mutate({ key: f.key, enabled: event.target.value === '' ? null : event.target.value === 'on' })}
                      options={[{ value: '', label: 'Herdar' }, { value: 'on', label: 'Ligar só aqui' }, { value: 'off', label: 'Desligar só aqui' }]}
                    />
                  </div>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
