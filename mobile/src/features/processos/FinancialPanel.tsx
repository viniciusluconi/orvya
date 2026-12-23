import { formatBRL } from '@orvya/shared';
import { Card, Details } from '@/components/Card';
import { ScrollScreen } from '@/components/Screen';
import { MatterFeesSection } from '@/features/honorarios/FeesPanel';
import { usePerms } from '@/lib/auth';
import { useRefreshAreas } from '@/lib/refresh';
import { EditAction } from './cards';
import { DemandsCard } from './DemandsCard';
import { contextOf, editMatter } from './links';
import type { MatterDetail } from './types';

/** Seção "Financeiro": o que o web divide em três partes fica numa página só, na mesma ordem. */
export function FinancialPanel({ matter }: { matter: MatterDetail }) {
  const perms = usePerms();
  const refresh = useRefreshAreas();
  const canEdit = matter.permissions.canEdit && !perms.readOnly;
  const amount = (value: string | null) => (value === null ? 'Não informado' : formatBRL(value));
  return (
    <ScrollScreen onRefresh={() => refresh('matters', 'billing')}>
      {matter.type === 'LAWSUIT' && (
        <Card
          title="Valores cadastrais"
          action={
            canEdit && (
              <EditAction label="Editar valores cadastrais" onPress={() => editMatter(matter.id, 'values')} />
            )
          }
        >
          <Details
            items={[
              { label: 'Valor da causa', value: amount(matter.claimValue) },
              { label: 'Valor da condenação', value: amount(matter.convictionValue) },
            ]}
          />
        </Card>
      )}
      <DemandsCard matterId={matter.id} canEdit={canEdit} />
      {perms.can('honoraries.access') && (
        <MatterFeesSection
          matter={{ id: matter.id, label: matter.title }}
          client={contextOf(matter).contact}
        />
      )}
    </ScrollScreen>
  );
}
