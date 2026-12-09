import { Card, EmptyState, Table, type Column, COLUMN_WIDTH } from '@orvya/ui';
import { QueryState, StateDot, useData, when, type BoardState } from './common';

type Exit = {
  name: string;
  ip: string;
  ok: boolean;
  latencyMs: number | null;
  message: string;
  downUntil: string | null;
  lastError: string | null;
  requests: number;
  fallbacks: number;
  refusals: number;
  refusedBy: string[];
};
type Egress = {
  configured: boolean;
  fallback: boolean;
  forcedHosts: string[];
  stickyHosts: string[];
  refusedHosts: string[];
  exits: Exit[];
};

const number = (value: number) => value.toLocaleString('pt-BR');
const exitState = (exit: Exit): BoardState =>
  !exit.ok ? 'DOWN' : (exit.latencyMs ?? 0) > 3000 ? 'SLOW' : 'OPERATIONAL';
const list = (hosts: string[]) => (hosts.length ? hosts.join(', ') : 'Nenhum');

/** Saídas alternativas dos tribunais: as VMs da AWS, a reserva automática e os hosts de cada caso. */
export default function EgressPage() {
  const q = useData<Egress>('/egress');
  const d = q.data;
  const columns: Column<Exit>[] = [
    { key: 'name', header: 'Saída', render: (r) => <span className="font-medium">{r.name}</span> },
    {
      key: 'ip',
      header: 'IP',
      width: COLUMN_WIDTH.short,
      render: (r) => <span className="tabular-nums">{r.ip}</span>,
    },
    {
      key: 'state',
      header: 'Situação',
      width: COLUMN_WIDTH.status,
      render: (r) => <StateDot state={exitState(r)} title={r.message} />,
    },
    {
      key: 'latency',
      header: 'Resposta',
      width: COLUMN_WIDTH.short,
      align: 'right',
      render: (r) => (r.latencyMs != null ? `${number(r.latencyMs)} ms` : '—'),
    },
    {
      key: 'requests',
      header: 'Pedidos',
      width: COLUMN_WIDTH.short,
      align: 'right',
      render: (r) => number(r.requests),
    },
    {
      key: 'fallbacks',
      header: 'Reservas',
      width: COLUMN_WIDTH.short,
      align: 'right',
      render: (r) => number(r.fallbacks),
    },
    {
      key: 'refusals',
      header: 'Recusas',
      width: COLUMN_WIDTH.short,
      align: 'right',
      render: (r) => number(r.refusals),
    },
    {
      key: 'detail',
      header: 'Detalhe',
      render: (r) =>
        r.downUntil
          ? `Fora de uso até ${when(r.downUntil)} (${r.lastError ?? 'falha'}).`
          : r.refusedBy.length
            ? `${r.message} Recusada por ${r.refusedBy.join(', ')} (saindo pela outra VM).`
            : r.message,
    },
  ];
  return (
    <QueryState query={q}>
      {d && (
        <>
          <Card
            title="Saídas alternativas (AWS)"
            meta="Pedidos e reservas contam desde o último reinício do motor."
            flush
          >
            <Table
              caption="Saídas alternativas"
              columns={columns}
              rows={d.exits}
              rowKey={(r) => r.name}
              empty={<EmptyState compact title="Nenhuma saída configurada: tudo sai direto do servidor" />}
            />
          </Card>
          <Card
            title="Hosts"
            rows={[
              ['Sempre pela VM', list(d.forcedHosts)],
              [
                'Reserva automática',
                d.fallback
                  ? 'Ligada: 403 ou falha de conexão direta tenta uma vez pela VM (429 nunca).'
                  : 'Desligada',
              ],
              [
                'Troca de VM',
                'Falha de conexão ou 403 do tribunal por uma VM leva o pedido à outra; a recusada fica para trás por 30 min.',
              ],
              ['Pela VM agora (reserva)', list(d.stickyHosts)],
              ['Recusados também pela VM', list(d.refusedHosts)],
            ]}
          />
        </>
      )}
    </QueryState>
  );
}
