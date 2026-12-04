import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent } from '@orvya/ui/shadcn/chart';
import { useMemo } from 'react';
import { Navigate } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts';
import { BackLink, Card, EmptyState, Kpi, KpiRow, PageHeader, Select, Skeleton, Table, Toolbar } from '@orvya/ui';
import { api } from '@/lib/api';
import { useMe } from '@/lib/auth';
import NotFoundPage from '@/pages/NotFoundPage';
import { supportPath, whatsappPath } from '../../paths';
import { ErrorCard, useQueryFilters, useSaPerms } from '../../ui';

interface Stats { count: number; average: number | null; median: number | null }
interface Agent { id: string | null; name: string; sessions: number; replies: number; firstReplies: number; firstResponseAvg: number | null; closed: number; ratingAvg: number | null; ratingCount: number }
export interface SupportReport {
  period: { days: number; from: string; to: string; timezone: string };
  channel: string | null;
  channels: { value: string; label: string }[];
  totals: { sessions: number; open: number; unanswered: number; resolved: number; resolvedWithoutTeam: number; inbound: number; replies: number; firstResponse: Stats; resolution: Stats };
  daily: { date: string; sessions: number; resolved: number; inbound: number; replies: number }[];
  firstResponseBuckets: { label: string; count: number }[];
  agents: Agent[];
  ratings: { count: number; average: number | null; requested: number; distribution: { score: number; count: number }[]; comments: { at: string; score: number; comment: string }[] };
}

/** Segundos em texto curto: `45 s`, `12 min`, `2 h 40 min`, `1 d 3 h`. */
export function duration(seconds: number | null | undefined) {
  if (seconds == null) return '—';
  if (seconds < 60) return `${Math.round(seconds)} s`;
  const min = Math.round(seconds / 60);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return min % 60 ? `${h} h ${min % 60} min` : `${h} h`;
  const d = Math.floor(h / 24);
  return h % 24 ? `${d} d ${h % 24} h` : `${d} d`;
}

const n = (v: number) => v.toLocaleString('pt-BR');
const score = (v: number | null) => (v == null ? '—' : v.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }));
/** `2026-11-19` → `19/11`. */
const dayLabel = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

/** Lê o valor de um token CSS (Recharts precisa da cor resolvida nos atributos SVG). */
function cssVar(name: string) {
  if (typeof window === 'undefined') return '';
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || 'currentColor';
}
const TOKENS = ['--primary', '--chart-4', '--chart-2', '--chart-1', '--chart-5', '--border', '--muted-foreground'];

export default function SupportReportsRoute() {
  const me = useMe();
  const { canClients } = useSaPerms();
  if (me.features?.support !== true) return <NotFoundPage />;
  return canClients ? <SupportReportsPage /> : <Navigate to={whatsappPath()} replace />;
}

/**
 * Super Admin › Atendimento › Relatórios, no método dos relatórios do Chatwoot: faixa de indicadores, atendimentos e
 * mensagens por dia, distribuição da primeira resposta, notas e volume por atendente. Período de 7, 30 ou 90 dias e
 * canal; os números vêm de `GET /superadmin/support/reports` (regras em SupportReportsService).
 */
function SupportReportsPage() {
  const f = useQueryFilters({ days: '30', channel: '' });
  const params = { days: f.values.days, ...(f.values.channel ? { channel: f.values.channel } : {}) };
  const q = useQuery({
    queryKey: ['sa', 'support', 'reports', params],
    queryFn: ({ signal }: { signal: AbortSignal }) => api.get<SupportReport>('/superadmin/support/reports', params, { signal }),
    placeholderData: keepPreviousData,
  });
  const colors = useMemo(() => Object.fromEntries(TOKENS.map((v) => [v, cssVar(v)])), []);
  const axis = { stroke: colors['--muted-foreground'], fontSize: 12, tickLine: false, axisLine: false };
  const data = q.data;
  const daily = useMemo(() => (data?.daily ?? []).map((d) => ({ ...d, label: dayLabel(d.date) })), [data]);
  const t = data?.totals;
  const r = data?.ratings;
  const answeredPct = r && r.requested > 0 ? Math.round((r.count / r.requested) * 100) : null;

  return (
    <>
      <PageHeader title="Relatórios do atendimento" back={<BackLink to={supportPath()} label="Atendimento" />} />
      <Toolbar>
        <Select
          aria-label="Período"
          value={f.values.days}
          onChange={(e) => f.set({ days: e.target.value })}
          options={[
            { value: '7', label: 'Últimos 7 dias' },
            { value: '30', label: 'Últimos 30 dias' },
            { value: '90', label: 'Últimos 90 dias' },
          ]}
        />
        <Select
          aria-label="Canal"
          value={f.values.channel}
          onChange={(e) => f.set({ channel: e.target.value || null })}
          options={[{ value: '', label: 'Todos os canais' }, ...(data?.channels ?? [])]}
        />
      </Toolbar>
      {q.isError ? (
        <ErrorCard error={q.error} onRetry={q.refetch} />
      ) : !data || !t || !r ? (
        <Skeleton height={300} />
      ) : (
        <div className="stack" aria-busy={q.isFetching}>
          <KpiRow>
            <Kpi label="Novos atendimentos" value={n(t.sessions)} hint={t.open ? `${n(t.open)} em aberto` : 'Nenhum em aberto'} />
            <Kpi
              label="Primeira resposta"
              value={duration(t.firstResponse.average)}
              hint={t.firstResponse.count ? `Mediana ${duration(t.firstResponse.median)} · ${n(t.firstResponse.count)} respondidos` : `${n(t.unanswered)} sem resposta da equipe`}
            />
            <Kpi label="Tempo de resolução" value={duration(t.resolution.average)} hint={t.resolution.count ? `Mediana ${duration(t.resolution.median)}` : 'Nenhum encerrado'} />
            <Kpi label="Encerrados" value={n(t.resolved)} hint={`${n(t.resolvedWithoutTeam)} sem a equipe`} />
            <Kpi label="Nota média" value={r.count ? `${score(r.average)} de 5` : '—'} hint={r.count ? `${n(r.count)} notas${answeredPct != null ? ` · ${answeredPct}% responderam` : ''}` : `${n(r.requested)} pedidos de nota`} />
          </KpiRow>

          <Card title="Atendimentos por dia">
            <div className="h-70">
              <ChartContainer config={{ sessions: { label: 'Novos' }, resolved: { label: 'Encerrados' } }} className="aspect-auto h-full w-full">
                <BarChart data={daily}>
                  <CartesianGrid vertical={false} stroke={colors['--border']} />
                  <XAxis dataKey="label" {...axis} minTickGap={16} />
                  <YAxis allowDecimals={false} width={32} {...axis} />
                  <ChartTooltip content={<ChartTooltipContent />} />
                  <ChartLegend content={<ChartLegendContent />} />
                  <Bar dataKey="sessions" name="Novos" fill={colors['--primary']} radius={[4, 4, 0, 0]} />
                  <Bar dataKey="resolved" name="Encerrados" fill={colors['--chart-2']} radius={[4, 4, 0, 0]} />
                </BarChart>
              </ChartContainer>
            </div>
          </Card>

          <Card title="Mensagens por dia">
            <div className="h-70">
              <ChartContainer config={{ inbound: { label: 'Recebidas' }, replies: { label: 'Respostas da equipe' } }} className="aspect-auto h-full w-full">
                <BarChart data={daily}>
                  <CartesianGrid vertical={false} stroke={colors['--border']} />
                  <XAxis dataKey="label" {...axis} minTickGap={16} />
                  <YAxis allowDecimals={false} width={32} {...axis} />
                  <ChartTooltip content={<ChartTooltipContent />} />
                  <ChartLegend content={<ChartLegendContent />} />
                  <Bar dataKey="inbound" name="Recebidas" fill={colors['--primary']} radius={[4, 4, 0, 0]} />
                  <Bar dataKey="replies" name="Respostas da equipe" fill={colors['--chart-5']} radius={[4, 4, 0, 0]} />
                </BarChart>
              </ChartContainer>
            </div>
          </Card>

          <div className="grid-2">
            <Card title="Tempo até a primeira resposta">
              {t.firstResponse.count === 0 ? (
                <EmptyState title="Nenhum atendimento respondido pela equipe" description="Aparece quando alguém da equipe responde a um atendimento aberto no período." />
              ) : (
                <div className="h-60">
                  <ChartContainer config={{ count: { label: 'Atendimentos' } }} className="aspect-auto h-full w-full">
                    <BarChart data={data.firstResponseBuckets}>
                      <CartesianGrid vertical={false} stroke={colors['--border']} />
                      <XAxis dataKey="label" {...axis} interval={0} />
                      <YAxis allowDecimals={false} width={32} {...axis} />
                      <ChartTooltip content={<ChartTooltipContent />} />
                      <Bar dataKey="count" name="Atendimentos" fill={colors['--primary']} radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ChartContainer>
                </div>
              )}
            </Card>
            <Card title="Notas do atendimento">
              {r.count === 0 ? (
                <EmptyState title="Nenhuma nota no período" description={r.requested ? `${n(r.requested)} pedidos de nota enviados, sem resposta ainda.` : 'A nota é pedida quando a equipe encerra o atendimento.'} />
              ) : (
                <div className="h-60">
                  <ChartContainer config={{ count: { label: 'Notas' } }} className="aspect-auto h-full w-full">
                    <BarChart data={r.distribution.map((d) => ({ ...d, label: `${d.score} ★` }))} layout="vertical">
                      <CartesianGrid horizontal={false} stroke={colors['--border']} />
                      <XAxis type="number" allowDecimals={false} {...axis} />
                      <YAxis type="category" dataKey="label" width={40} {...axis} />
                      <ChartTooltip content={<ChartTooltipContent />} />
                      <Bar dataKey="count" name="Notas" fill={colors['--chart-2']} radius={[0, 4, 4, 0]} />
                    </BarChart>
                  </ChartContainer>
                </div>
              )}
            </Card>
          </div>

          <Table<Agent>
            caption="Atendentes"
            rows={data.agents}
            rowKey={(a) => a.id ?? 'none'}
            empty={<EmptyState title="Nenhuma resposta da equipe no período" />}
            columns={[
              { key: 'name', header: 'Atendente', render: (a) => a.name },
              { key: 'sessions', header: 'Atendimentos', align: 'right', render: (a) => n(a.sessions) },
              { key: 'replies', header: 'Mensagens', align: 'right', render: (a) => n(a.replies) },
              { key: 'first', header: 'Primeira resposta', align: 'right', render: (a) => (a.firstReplies ? `${duration(a.firstResponseAvg)} · ${n(a.firstReplies)}` : '—') },
              { key: 'closed', header: 'Encerrou', align: 'right', render: (a) => n(a.closed) },
              { key: 'rating', header: 'Nota média', align: 'right', render: (a) => (a.ratingCount ? `${score(a.ratingAvg)} · ${n(a.ratingCount)}` : '—') },
            ]}
          />

          {r.comments.length > 0 && (
            <Card title="Comentários das notas">
              <ul className="m-0 list-none space-y-3 p-0">
                {r.comments.map((c) => (
                  <li key={`${c.at}-${c.comment}`} className="text-sm">
                    <span className="font-medium">{c.score} ★</span> <span className="text-muted-foreground">· {new Date(c.at).toLocaleDateString('pt-BR')}</span>
                    <p className="m-0">{c.comment}</p>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      )}
    </>
  );
}
