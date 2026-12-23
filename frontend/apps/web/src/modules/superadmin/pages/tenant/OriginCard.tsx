import { useQuery } from '@tanstack/react-query';
import { Card, DescriptionList, Skeleton } from '@orvya/ui';
import { formatBRL } from '@orvya/shared';
import { api } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { ErrorCard } from '../../ui';

export interface TenantOrigin {
  attribution: null | {
    origin: Partial<Record<string, string>>;
    channel: 'EMAIL' | 'GOOGLE' | 'APPLE';
    clickType: string | null;
    signupAt: string | null;
    trialStartedAt: string | null;
    importedAt: string | null;
    importedMatters: number | null;
    firstTreatedAt: string | null;
    firstPaidAt: string | null;
    firstPaidCents: number | null;
  };
  howHeard: null | { sources: string[]; labels: string[]; other: string | null };
}

const CLICK: Record<string, string> = {
  gclid: 'Google Ads',
  gbraid: 'Google Ads (iPhone)',
  wbraid: 'Google Ads (iPhone)',
  fbclid: 'Meta',
  msclkid: 'Microsoft Ads',
};
const when = (value: string | null) => (value ? dateTime(value) : '—');

/** Origem do escritório (como chegou ao cadastro) e os marcos do funil, na visão geral do escritório no painel. */
export function OriginCard({ tenantId }: { tenantId: string }) {
  const q = useQuery({
    queryKey: ['sa', 'tenant', tenantId, 'attribution'],
    queryFn: ({ signal }) =>
      api.get<TenantOrigin>(`/superadmin/tenants/${tenantId}/attribution`, undefined, { signal }),
  });
  if (q.isError)
    return (
      <Card title="Origem">
        <ErrorCard error={q.error} onRetry={() => q.refetch()} />
      </Card>
    );
  if (!q.data)
    return (
      <Card title="Origem">
        <Skeleton count={3} />
      </Card>
    );
  const a = q.data.attribution;
  const o = a?.origin ?? {};
  const campaign = [o.utm_source, o.utm_medium, o.utm_campaign].filter(Boolean).join(' / ');
  const heard = q.data.howHeard;
  return (
    <Card
      title="Origem"
      meta={
        a
          ? a.channel === 'GOOGLE'
            ? 'Cadastro pelo Google'
            : a.channel === 'APPLE'
              ? 'Cadastro pela Apple'
              : 'Cadastro por e-mail'
          : 'Sem registro de origem'
      }
    >
      <DescriptionList
        items={[
          ['Campanha', campaign || '—'],
          ['Clique de anúncio', a?.clickType ? (CLICK[a.clickType] ?? a.clickType) : '—'],
          ['Página de entrada', o.lp ?? '—'],
          ['Referência', o.src ?? '—'],
          ['Chegada', when(o.ts ?? null)],
          [
            'Convênio, indicação ou cupom',
            [o.parceiro, o.indicacao, o.cupom].filter(Boolean).join(' · ') || '—',
          ],
          [
            'Como conheceu',
            heard?.labels.length
              ? `${heard.labels.join(', ')}${heard.other ? ` (${heard.other})` : ''}`
              : 'Não informado',
          ],
          ['Cadastro', when(a?.signupAt ?? null)],
          [
            'Processos importados',
            a?.importedAt ? `${a.importedMatters ?? 0} em ${dateTime(a.importedAt)}` : '—',
          ],
          ['Primeira publicação tratada', when(a?.firstTreatedAt ?? null)],
          [
            'Primeiro pagamento',
            a?.firstPaidAt
              ? `${formatBRL((a.firstPaidCents ?? 0) / 100)} em ${dateTime(a.firstPaidAt)}`
              : '—',
          ],
        ]}
      />
    </Card>
  );
}
