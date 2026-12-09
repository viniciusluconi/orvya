import {
  TableHeader as MatrixHeader,
  TableRow as MatrixRow,
  TableHead as MatrixHead,
  TableBody as MatrixBody,
  TableCell as MatrixCell,
} from '@orvya/ui/shadcn/table';
import { Button, Card, TableSurface } from '@orvya/ui';
import { LIMIT_LABEL } from '@orvya/shared';
import { date } from '@/lib/format';
import { useSaPerms } from '../../ui';
import { fmtLimit, LIMIT_KEYS } from '../../components/shared';
import type { TenantDetail } from '../../components/TenantActionModal';

/** Uso e limites de capacidade do escritório, com a origem do limite efetivo. */
export function LimitsTab({ t, onAdjust }: { t: TenantDetail; onAdjust: () => void }) {
  const perms = useSaPerms();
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
        <TableSurface compact caption="Limites do escritório">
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
                <MatrixCell>
                  {fmtLimit(t.usage[k])}
                  {k === 'monitoredLawsuits' && (
                    <span className="block text-xs text-muted-foreground">
                      {Number((t.usage as Record<string, unknown>).suspendedMonitorings ?? 0)} suspensos ·{' '}
                      {Math.max(0, Number(t.limits[k]) - Number(t.usage[k]))} vagas
                    </span>
                  )}
                </MatrixCell>
                <MatrixCell>{fmtLimit(t.limits[k])}</MatrixCell>
                <MatrixCell>
                  {t.limitSources?.[k] === 'CUSTOM'
                    ? `Exceção concedida${t.customLimits?.[k]?.expiresAt ? ` até ${date(t.customLimits[k].expiresAt)}` : ''}`
                    : 'Incluído no plano'}
                </MatrixCell>
              </MatrixRow>
            ))}
          </MatrixBody>
        </TableSurface>
      </Card>
    </div>
  );
}
