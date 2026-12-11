import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Badge, Banner, Button, Card } from '@orvya/ui';
import { Shimmer } from '@/components/ai-elements/shimmer';
import { CaptainMark } from '@/modules/captain/icons';
import { api, errorMessage } from '@/lib/api';
import { date, dateTime } from '@/lib/format';
import {
  LEVEL_LABEL,
  useCaptainFeature,
  type CaptainFeature,
  type CaptainTaskResponse,
  type MatterCaptainResult,
  type PublicationCaptainResult,
} from './api';
import { CaptainChatLink } from './CaptainChatButton';

const URGENCY_TONE = { ALTA: 'danger', MEDIA: 'warning', BAIXA: 'neutral' } as const;

function CaptainTitle({ children }: { children?: ReactNode }) {
  return (
    <span className="flex items-center gap-2">
      <CaptainMark size={18} /> <span className="captain-text">Captain</span>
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
          ? `Triagem automática do Captain${data.at ? `, ${dateTime(data.at)}` : ''}. Confira antes de usar.`
          : 'Gerado pelo Captain. Confira antes de usar.'}
      </p>
    </>
  );
}

/**
 * Pedido de uma tarefa do Captain (publicação ou processo): o resultado fica na sessão (cache do React Query) e só
 * é pedido de novo no "Refazer". Cada pedido conta uma ação do Captain. Com `storedPath` (a publicação), a análise já
 * guardada — automática ou de um pedido anterior — é lida ao abrir, sem gastar resposta.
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
    }
  };
  return { feature: f, data: cached.data ?? null, loading: cached.isLoading, busy, error, run };
}

/**
 * Captain na página da publicação: resumo, ato, providência, prazo e audiência sugeridos (o vencimento vem calculado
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
      title={
        <CaptainTitle>
          {r && (
            <span className="ml-1 flex flex-wrap items-center gap-2">
              <Badge tone={URGENCY_TONE[r.urgency]}>Urgência {LEVEL_LABEL[r.urgency].toLowerCase()}</Badge>
              <Badge
                tone={r.confidence === 'ALTA' ? 'success' : r.confidence === 'MEDIA' ? 'caution' : 'warning'}
              >
                Confiança {LEVEL_LABEL[r.confidence].toLowerCase()}
              </Badge>
            </span>
          )}
        </CaptainTitle>
      }
      action={
        r ? (
          <Button
            variant="ghost"
            size="sm"
            className="captain-link"
            loading={t.busy}
            onClick={() => void t.run()}
          >
            Refazer
          </Button>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-3 [overflow-wrap:anywhere]">
        {t.error && <Banner tone="danger">{t.error}</Banner>}
        {t.busy && r && (
          <Shimmer as="p" className="text-sm">
            Refazendo com os dados mais recentes…
          </Shimmer>
        )}
        {!r && t.loading && (
          <Shimmer as="p" className="text-sm">
            Procurando a triagem desta publicação…
          </Shimmer>
        )}
        {!r && !t.loading && (
          <div className="flex flex-wrap items-center gap-3">
            <Button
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

/** Captain na visão geral do processo: resumo, situação atual, linha do tempo, próximos passos e pontos de atenção. */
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
    <Card
      className="captain-card"
      title={<CaptainTitle />}
      action={
        r ? (
          <Button
            variant="ghost"
            size="sm"
            className="captain-link"
            loading={t.busy}
            onClick={() => void t.run()}
          >
            Refazer
          </Button>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-3 [overflow-wrap:anywhere]">
        {t.error && <Banner tone="danger">{t.error}</Banner>}
        {t.busy && r && (
          <Shimmer as="p" className="text-sm">
            Refazendo com os dados mais recentes…
          </Shimmer>
        )}
        {secret ? (
          <p className="m-0 text-sm text-muted-foreground">
            Processo em segredo de justiça: o Captain fica desligado para ele.
          </p>
        ) : !r ? (
          <div className="flex flex-wrap items-center gap-3">
            <Button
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
