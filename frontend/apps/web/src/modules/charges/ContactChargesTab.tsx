import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { formatBRL } from '@orvya/shared';
import { Banner, Button, COLUMN_WIDTH, EmptyState, Sub, Table } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { api } from '@/lib/api';
import { date } from '@/lib/format';
import type { ContactCharges } from './api';
import { MirrorCoverage, MirrorNotice } from './MirrorNotice';
import { carnetStatusBadge, chargeStatusBadge } from './efi/EfiDetailModal';

type Row = ContactCharges['items'][number];

/**
 * Aba Cobranças do contato: as cobranças vinculadas a ele em todas as contas credenciadas (Asaas e Efí), inclusive as
 * emitidas fora do Orvya depois de vinculadas em Cobranças, da emissão mais recente para a mais antiga.
 */
export function ContactChargesTab({ contactId }: { contactId: string }) {
  const q = useQuery({
    queryKey: ['financial', 'charges', 'by-contact', contactId],
    queryFn: ({ signal }) =>
      api.get<ContactCharges>(`/financial/charges/contacts/${encodeURIComponent(contactId)}`, undefined, {
        signal,
      }),
    refetchInterval: ({ state }) =>
      state.data?.accounts.some((a) => a.mirror?.problem === 'BUSY') ? 15_000 : false,
  });
  const failed = q.data?.accounts.filter((a) => a.error) ?? [];
  // Contas Efí: a que ficou mais atrás na sincronização e a que começa mais tarde valem de aviso para a aba.
  const mirrors = (q.data?.accounts ?? []).flatMap((a) => (a.mirror ? [a.mirror] : []));
  const outdated = mirrors.find((m) => m.problem);
  const coverage = [...mirrors].sort((a, b) => (b.from ?? '').localeCompare(a.from ?? ''))[0];
  const manyAccounts = (q.data?.accounts.length ?? 0) > 1;
  return (
    <div className="flex flex-col gap-4">
      {/* Sem título: a aba do contato já se chama Cobranças (mesma barra das outras abas, com a ação à direita). */}
      <div className="flex justify-end">
        <Button variant="outline" asChild>
          <Link to="/app/charges">Abrir Cobranças</Link>
        </Button>
      </div>
      {failed.length > 0 && (
        <Banner
          tone="warning"
          title={
            failed.length === 1 ? `A conta ${failed[0].name} não respondeu` : 'Algumas contas não responderam'
          }
        >
          {failed.length === 1
            ? failed[0].error
            : `${failed.map((a) => a.name).join(', ')}: ${failed[0].error}`}
        </Banner>
      )}
      <MirrorNotice mirror={outdated} />
      <Table<Row>
        caption="Cobranças do contato"
        rows={q.data?.items ?? []}
        rowKey={(r) => `${r.accountId}:${r.id}`}
        loading={q.isLoading}
        error={q.isError ? <ErrorCard error={q.error} onRetry={() => q.refetch()} /> : undefined}
        columns={[
          {
            key: 'description',
            header: 'Descrição',
            render: (r) => (
              <>
                <span className="font-medium">{r.description || r.billingTypeLabel}</span>
                <Sub>
                  {[
                    r.kind === 'CARNET' && r.carnet
                      ? `Carnê · ${r.carnet.paid} de ${r.carnet.parcels} pagas`
                      : r.billingTypeLabel,
                    manyAccounts ? r.accountName : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </Sub>
              </>
            ),
          },
          {
            key: 'status',
            header: 'Situação',
            width: COLUMN_WIDTH.status,
            render: (r) =>
              r.kind === 'CARNET'
                ? carnetStatusBadge(String(r.status ?? ''), r.statusLabel ?? '')
                : chargeStatusBadge(r),
          },
          {
            key: 'due',
            header: 'Vencimento',
            width: COLUMN_WIDTH.date,
            render: (r) => <span className="whitespace-nowrap">{date(r.dueDate)}</span>,
          },
          {
            key: 'created',
            header: 'Emissão',
            width: COLUMN_WIDTH.date,
            hideBelow: 'md',
            render: (r) => <span className="whitespace-nowrap">{date(r.dateCreated)}</span>,
          },
          {
            key: 'value',
            header: 'Valor',
            width: COLUMN_WIDTH.money,
            align: 'right',
            render: (r) => <span className="whitespace-nowrap tabular-nums">{formatBRL(r.value)}</span>,
          },
        ]}
        empty={<EmptyState compact illustration="charges" title="Nenhuma cobrança vinculada" />}
      />
      <MirrorCoverage mirror={coverage} />
    </div>
  );
}
