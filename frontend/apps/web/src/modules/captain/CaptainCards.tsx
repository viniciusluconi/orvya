import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Badge, Banner, Button, Card } from '@orvya/ui';
import { Shimmer } from '@/components/ai-elements/shimmer';
import { CaptainMark } from '@/modules/captain/icons';
import { api, errorMessage } from '@/lib/api';
import { date, dateTime, money } from '@/lib/format';
import {
  STATUS_KEY,
  useCaptainFeature,
  type CaptainFeature,
  type CaptainTaskResponse,
  type ContactInsights,
  type MatterCaptainResult,
  type PublicationCaptainResult,
} from './api';
import { CaptainChatLink } from './CaptainChatButton';

function CaptainTitle({ children }: { children?: ReactNode }) {
  return (
    <span className="flex items-center gap-2">
      <CaptainMark size={16} /> <span className="captain-text">Assistente</span>
      {children}
    </span>
  );
}

function List({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <div>
      <strong className="text-sm">{title}</strong>
      <ul className="m-0 mt-1 list-disc space-y-0.5 pl-5 text-sm">
        {items.map((t, i) => (
          <li key={i}>{t}</li>
        ))}
      </ul>
    </div>
  );
}

function Footer({ data }: { data: CaptainTaskResponse<unknown> }) {
  return (
    <>
      {data.notes.length > 0 && (
        <ul className="m-0 list-none space-y-0.5 p-0 text-xs text-muted-foreground">
          {data.notes.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ul>
      )}
      <p className="m-0 text-xs text-muted-foreground">
        {data.automatic
          ? `Triagem automática do Assistente${data.at ? `, ${dateTime(data.at)}` : ''}. Confira antes de usar.`
          : 'Gerado pelo Assistente. Confira antes de usar.'}
      </p>
    </>
  );
}

/**
 * Pedido de uma tarefa do Assistente (publicação ou processo): o resultado fica na sessão (cache do React Query) e só
 * é pedido pelo botão de analisar (o "Refazer" saiu em 11/12/2026). Cada pedido conta uma ação do Assistente. Com
 * `storedPath` (a publicação), a análise já guardada — automática ou de um pedido anterior — é lida ao abrir, sem gastar
 * resposta.
 */
function useCaptainTask<T>(
  feature: CaptainFeature,
  path: string,
  key: readonly unknown[],
  storedPath?: string,
) {
  const qc = useQueryClient();
  const f = useCaptainFeature(feature);
  const cached = useQuery({
    queryKey: key,
    queryFn: async () =>
      storedPath
        ? (await api.get<{ triage: CaptainTaskResponse<T> | null }>(storedPath)).triage
        : (null as CaptainTaskResponse<T> | null),
    enabled: !!storedPath && f.visible,
    staleTime: Infinity,
    gcTime: 30 * 60_000,
    retry: false,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      qc.setQueryData(key, await api.post<CaptainTaskResponse<T>>(path, {}));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
      // O saldo de créditos do cabeçalho principal muda a cada análise.
      void qc.invalidateQueries({ queryKey: STATUS_KEY });
    }
  };
  return { feature: f, data: cached.data ?? null, loading: cached.isLoading, busy, error, run };
}

/**
 * Assistente na página da publicação: resumo, ato, providência, prazo e audiência sugeridos (o vencimento vem calculado
 * pelo servidor, com os feriados do escritório) e pontos de atenção. "Adicionar atividades" abre o formulário de
 * sempre com as sugestões preenchidas; nada é criado sem salvar.
 */
export function PublicationCaptainCard({
  publicationId,
  label,
  canAssign,
  onAssign,
}: {
  publicationId: string;
  label?: string;
  canAssign: boolean;
  onAssign: (r: PublicationCaptainResult) => void;
}) {
  const t = useCaptainTask<PublicationCaptainResult>(
    'publications',
    `/captain/tasks/publications/${publicationId}`,
    ['captain', 'publication', publicationId],
    `/captain/publications/${publicationId}/triage`,
  );
  if (!t.feature.visible) return null;
  const r = t.data?.result;
  return (
    <Card
      className="captain-card"
      compact
      // Sem os selos de urgência e confiança (removidos em 11/12/2026).
      title={<CaptainTitle />}
    >
      <div className="flex flex-col gap-2 [overflow-wrap:anywhere]">
        {t.error && <Banner tone="danger">{t.error}</Banner>}
        {!r && t.loading && (
          <Shimmer as="p" className="text-sm">
            Procurando a triagem desta publicação…
          </Shimmer>
        )}
        {!r && !t.loading && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <Button
              size="sm"
              loading={t.busy}
              disabled={!t.feature.usable}
              title={t.feature.usable ? undefined : (t.feature.reason ?? undefined)}
              onClick={() => void t.run()}
            >
              Resumir e sugerir prazo
            </Button>
            {t.busy ? (
              <Shimmer as="span" className="text-sm">
                Lendo a publicação e conferindo o prazo…
              </Shimmer>
            ) : (
              <span className="text-sm text-muted-foreground">
                {t.feature.usable
                  ? 'Resumo, providência e prazo sugerido, para você conferir.'
                  : t.feature.reason}
              </span>
            )}
          </div>
        )}
        {r && t.data && (
          <>
            {r.actDescription && <p className="m-0 text-sm font-medium">{r.actDescription}</p>}
            {r.summary && <p className="m-0 text-sm">{r.summary}</p>}
            {r.action && (
              <p className="m-0 text-sm">
                <strong>Providência: </strong>
                {r.action}
              </p>
            )}
            {r.suggestions.length > 0 && (
              <div>
                <strong className="text-sm">Sugestões para a agenda</strong>
                <ul className="m-0 mt-1 list-none space-y-1 p-0 text-sm">
                  {r.suggestions.map((s, i) => (
                    <li key={i}>
                      {s.title}
                      {s.dueDate
                        ? ` · vence em ${date(s.dueDate)}`
                        : s.startAt
                          ? ` · ${dateTime(s.startAt)}`
                          : ''}
                      {s.reason && <span className="block text-xs text-muted-foreground">{s.reason}</span>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <List title="Pontos de atenção" items={r.attention} />
            {canAssign && r.suggestions.length > 0 && (
              <Button size="sm" className="self-start" onClick={() => onAssign(r)}>
                {r.suggestions.length > 1 ? 'Adicionar atividades' : 'Adicionar atividade'}
              </Button>
            )}
            <CaptainChatLink
              prefill={{ mention: { type: 'publication', id: publicationId, label: label ?? 'Publicação' } }}
            >
              Conversar sobre esta publicação
            </CaptainChatLink>
            <Footer data={t.data} />
          </>
        )}
      </div>
    </Card>
  );
}

/** Assistente na visão geral do processo: resumo, situação atual, linha do tempo, próximos passos e pontos de atenção. */
export function MatterCaptainCard({
  matterId,
  title,
  secret,
}: {
  matterId: string;
  title?: string;
  secret?: boolean;
}) {
  const t = useCaptainTask<MatterCaptainResult>('matters', `/captain/tasks/matters/${matterId}`, [
    'captain',
    'matter',
    matterId,
  ]);
  if (!t.feature.visible) return null;
  const r = t.data?.result;
  return (
    <Card className="captain-card" compact title={<CaptainTitle />}>
      <div className="flex flex-col gap-2 [overflow-wrap:anywhere]">
        {t.error && <Banner tone="danger">{t.error}</Banner>}
        {secret ? (
          <p className="m-0 text-sm text-muted-foreground">
            Processo em segredo de justiça: o Assistente fica desligado para ele.
          </p>
        ) : !r ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <Button
              size="sm"
              loading={t.busy}
              disabled={!t.feature.usable}
              title={t.feature.usable ? undefined : (t.feature.reason ?? undefined)}
              onClick={() => void t.run()}
            >
              Resumir processo
            </Button>
            {t.busy ? (
              <Shimmer as="span" className="text-sm">
                Lendo os andamentos e as publicações…
              </Shimmer>
            ) : (
              <span className="text-sm text-muted-foreground">
                {t.feature.usable
                  ? 'Situação, linha do tempo e próximos passos, a partir dos andamentos e publicações.'
                  : t.feature.reason}
              </span>
            )}
          </div>
        ) : (
          t.data && (
            <>
              {r.summary && <p className="m-0 text-sm">{r.summary}</p>}
              {r.current && (
                <p className="m-0 text-sm">
                  <strong>Situação atual: </strong>
                  {r.current}
                </p>
              )}
              {r.timeline.length > 0 && (
                <div>
                  <strong className="text-sm">Linha do tempo</strong>
                  <ol className="m-0 mt-1 list-none space-y-1 border-l pl-3 text-sm">
                    {r.timeline.map((e, i) => (
                      <li key={i}>
                        <span className="text-muted-foreground">{e.date ? date(e.date) : 'Sem data'}</span> ·{' '}
                        {e.event}
                      </li>
                    ))}
                  </ol>
                </div>
              )}
              <List title="Próximos passos" items={r.nextSteps} />
              <List title="Pontos de atenção" items={r.attention} />
              <CaptainChatLink
                prefill={{ mention: { type: 'matter', id: matterId, label: title ?? 'Processo' } }}
              >
                Conversar sobre este processo
              </CaptainChatLink>
              <Footer data={t.data} />
            </>
          )
        )}
      </div>
    </Card>
  );
}

/**
 * Assistente na ficha do contato: de 3 a 6 tópicos para falar com o cliente, cada um com a ação sugerida e as fontes
 * (processo, atendimento ou atividade). Gerado sob demanda (uma ação do Assistente) e guardado por pessoa; "Refazer" gera
 * de novo. Pendências e cobranças vencidas vêm da leitura, sem gastar resposta.
 */
export function ContactCaptainCard({ contactId }: { contactId: string }) {
  const f = useCaptainFeature('matters');
  const qc = useQueryClient();
  const key = ['captain', 'contact-insights', contactId];
  const stored = useQuery({
    queryKey: key,
    queryFn: ({ signal }) =>
      api.get<ContactInsights>(`/captain/contacts/${contactId}/insights`, undefined, { signal }),
    enabled: f.visible,
    retry: false,
  });
  const run = useMutation({
    mutationFn: () => api.post<ContactInsights>(`/captain/tasks/contacts/${contactId}`, {}),
    onSuccess: (data) => qc.setQueryData(key, data),
    onSettled: () => void qc.invalidateQueries({ queryKey: STATUS_KEY }),
  });
  if (!f.visible) return null;
  const data = stored.data;
  const insight = data?.insight ?? null;
  const pending = data?.pending ?? [];
  const charges = data?.overdueCharges ?? [];
  const button = (label: string, variant?: 'link') => (
    <Button
      variant={variant}
      size="sm"
      loading={run.isPending}
      disabled={!f.usable}
      title={f.usable ? undefined : (f.reason ?? undefined)}
      onClick={() => run.mutate()}
    >
      {label}
    </Button>
  );
  return (
    <Card className="captain-card" compact title={<CaptainTitle />}>
      <div className="flex flex-col gap-2 [overflow-wrap:anywhere]">
        {run.isError && <Banner tone="danger">{errorMessage(run.error)}</Banner>}
        {stored.isError && <Banner tone="danger">{errorMessage(stored.error)}</Banner>}
        {!insight ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            {button('Gerar insights do cliente')}
            {run.isPending ? (
              <Shimmer as="span" className="text-sm">
                Lendo os processos, atendimentos e atividades…
              </Shimmer>
            ) : (
              <span className="text-sm text-muted-foreground">
                {!f.usable
                  ? f.reason
                  : data?.stale
                    ? 'Os processos ou atendimentos deste cliente mudaram desde a última vez. Gere de novo.'
                    : 'Tópicos para falar com o cliente, com a ação sugerida e a fonte.'}
              </span>
            )}
          </div>
        ) : (
          <>
            <ol className="m-0 flex list-none flex-col gap-2 p-0">
              {insight.topics.map((t, i) => (
                <li key={i} className="text-sm">
                  <strong>{t.title}</strong>
                  {t.detail && <p className="m-0 mt-0.5">{t.detail}</p>}
                  {t.action && (
                    <p className="m-0 mt-0.5">
                      <strong>Ação sugerida: </strong>
                      {t.action}
                    </p>
                  )}
                  {t.sources.length > 0 && (
                    <p className="m-0 mt-0.5 flex flex-wrap gap-x-3 text-xs">
                      {t.sources.map((s) => (
                        <Link key={`${s.type}:${s.id}`} to={s.link} className="text-primary hover:underline">
                          {s.label}
                        </Link>
                      ))}
                    </p>
                  )}
                </li>
              ))}
            </ol>
            {insight.notes.length > 0 && (
              <ul className="m-0 list-none space-y-0.5 p-0 text-xs text-muted-foreground">
                {insight.notes.map((n, i) => (
                  <li key={i}>{n}</li>
                ))}
              </ul>
            )}
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span>
                Gerado pelo Assistente{insight.at ? ` em ${dateTime(insight.at)}` : ''}. Confira antes de usar.
              </span>
              {button('Refazer', 'link')}
            </div>
          </>
        )}
        {pending.length > 0 && (
          <div>
            <strong className="text-sm">Pendências</strong>
            <ul className="m-0 mt-1 list-none space-y-1 p-0 text-sm">
              {pending.slice(0, 8).map((p) => (
                <li key={p.id} className="flex flex-wrap items-center gap-2">
                  <Link to={p.link} className="hover:underline">
                    {p.title}
                  </Link>
                  {p.date && <span className="text-muted-foreground">{date(p.date)}</span>}
                  {p.overdue && <Badge tone="danger">Vencida</Badge>}
                </li>
              ))}
            </ul>
          </div>
        )}
        {charges.length > 0 && (
          <div>
            <strong className="text-sm">Cobranças vencidas</strong>
            <ul className="m-0 mt-1 list-none space-y-1 p-0 text-sm">
              {charges.map((b) => (
                <li key={b.id}>
                  <Link to={b.link} className="hover:underline">
                    Fatura {b.number}
                  </Link>{' '}
                  · {money(b.value)}
                  {b.dueDate ? ` · venceu em ${date(b.dueDate)}` : ''}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Card>
  );
}
