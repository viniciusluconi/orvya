import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { TableHeader as MatrixHeader, TableRow as MatrixRow, TableHead as MatrixHead, TableBody as MatrixBody, TableCell as MatrixCell } from '@orvya/ui/shadcn/table';
import { Button, Card, Select, Skeleton, TableSurface, useToast } from '@orvya/ui';
import { LIMIT_LABEL } from '@orvya/shared';
import { crmText } from '@/lib/crm';
import { api, errorMessage } from '@/lib/api';
import { bytes, date } from '@/lib/format';
import { ErrorCard, useSaPerms } from '../../ui';
import { fmtLimit, LIMIT_KEYS } from '../../components/shared';
import type { TenantDetail } from '../../components/TenantActionModal';

interface FlagRow {
  key: string;
  description: string | null;
  enabledGlobal: boolean;
  plans: string[];
  overrides: { tenantId: string; tenantName: string; enabled: boolean }[];
}

export function LimitsTab({ t, onAdjust }: { t: TenantDetail; onAdjust: () => void }) {
  const perms = useSaPerms();
  const toast = useToast();
  const qc = useQueryClient();
  const flags = useQuery({ queryKey: ['sa', 'flags'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<FlagRow[]>('/superadmin/feature-flags', undefined, { signal }), enabled: perms.canOperations });
  const set = useMutation({
    mutationFn: ({ key, enabled }: { key: string; enabled: boolean | null }) => api.put(`/superadmin/feature-flags/${encodeURIComponent(key)}/tenants/${t.id}`, { enabled }),
    onMutate: () => toast.loading('Atualizando exceção…'),
    onSuccess: (_r, _v, id) => {
      toast.success('Exceção atualizada.', { id });
      qc.invalidateQueries({ queryKey: ['sa', 'flags'] });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  return (
    <div className="stack">
      <Card
        title="Limites"
        action={
          perms.canBilling ? (
            <Button variant="outline" size="sm" onClick={onAdjust}>
              Conceder exceção
            </Button>
          ) : undefined
        }
      >
        <TableSurface compact caption="Limites do escritório" >
          <MatrixHeader>
            <MatrixRow>
              {['Limite', 'Uso', 'Limite efetivo', 'Origem'].map((h) => (
                <MatrixHead scope="col" key={h}>
                  {h}
                </MatrixHead>
              ))}
            </MatrixRow>
          </MatrixHeader>
          <MatrixBody>
            {LIMIT_KEYS.map((k) => (
              <MatrixRow key={k}>
                <MatrixCell>{LIMIT_LABEL[k]}</MatrixCell>
                <MatrixCell>{k === 'storageBytes' ? bytes(Number(t.usage[k] ?? 0)) : fmtLimit(k, t.usage[k])}{k==='monitoredLawsuits'&&<span className="block text-xs text-muted-foreground">{Number((t.usage as Record<string,unknown>).suspendedMonitorings??0)} suspensos · {Math.max(0,Number(t.limits[k])-Number(t.usage[k]))} vagas</span>}</MatrixCell>
                <MatrixCell>{fmtLimit(k, t.limits[k])}</MatrixCell>
                <MatrixCell>
                  {t.limitSources?.[k] === 'CUSTOM' ? `Exceção concedida${t.customLimits?.[k]?.expiresAt ? ` até ${date(t.customLimits[k].expiresAt)}` : ''}` : 'Incluído no plano'}
                </MatrixCell>
              </MatrixRow>
            ))}
          </MatrixBody>
        </TableSurface>
      </Card>
      {perms.canOperations && <Card title="Recursos em teste (operação técnica)">
        {flags.isError ? (
          <ErrorCard error={flags.error} onRetry={flags.refetch} />
        ) : !flags.data ? (
          <Skeleton count={4} />
        ) : (
          <TableSurface compact caption="Recursos em teste do escritório">
            <MatrixHeader>
              <MatrixRow>
                {['Recurso', 'Padrão', 'Exceção'].map((h) => (
                  <MatrixHead scope="col" key={h}>
                    {h}
                  </MatrixHead>
                ))}
              </MatrixRow>
            </MatrixHeader>
            <MatrixBody>
              {flags.data.map((f) => {
                const o = f.overrides.find((x) => x.tenantId === t.id);
                return (
                  <MatrixRow key={f.key}>
                    <MatrixCell>
                      {crmText(f.description ?? '') || <code>{crmText(f.key)}</code>}
                      {f.description && <div className="muted"><code>{crmText(f.key)}</code></div>}
                    </MatrixCell>
                    <MatrixCell>{f.enabledGlobal ? 'Ligado' : 'Desligado'}</MatrixCell>
                    <MatrixCell style={{ width: 180 }}>
                      <Select
                        aria-label={`Exceção de ${crmText(f.key)}`}
                        disabled={!perms.canWrite}
                        value={o ? (o.enabled ? 'on' : 'off') : 'inherit'}
                        onChange={(e) => set.mutate({ key: f.key, enabled: e.target.value === 'inherit' ? null : e.target.value === 'on' })}
                        options={[
                          { value: 'inherit', label: 'Seguir padrão' },
                          { value: 'on', label: 'Ligado' },
                          { value: 'off', label: 'Desligado' },
                        ]}
                      />
                    </MatrixCell>
                  </MatrixRow>
                );
              })}
            </MatrixBody>
          </TableSurface>
        )}
      </Card>}
    </div>
  );
}
