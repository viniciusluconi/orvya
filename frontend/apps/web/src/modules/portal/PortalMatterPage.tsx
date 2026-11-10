import { ErrorCard } from '@/components/ErrorCard';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import { MATTER_STATUS_LABEL, MATTER_TYPE_LABEL, MODALITY_LABEL } from '@orvya/shared';
import { Icon, Badge, Button, Card, DescriptionList, EmptyState, PageHeader, RichTextView, Skeleton } from '@orvya/ui';
import { api, ApiError } from '@/lib/api';
import { date, dateTime } from '@/lib/format';

/** Linha do tempo do portal: itens com filete à esquerda. */
const timeline = 'm-0 flex list-none flex-col gap-4 p-0';
const timelineItem = 'border-l-3 border-accent pl-3';
const muted = 'text-sm text-muted-foreground';

interface Detail {
  id: string;
  recordNumber: string;
  title: string;
  type: 'LAWSUIT' | 'CASE';
  status: 'ACTIVE' | 'CLOSED';
  cnjFormatted: string | null;
  actionType: string | null;
  court: string | null;
  subject: string | null;
  distributedAt: string | null;
  lastMovementAt: string | null;
  responsibleName: string | null;
  movements: { id: string; occurredAt: string; contentHtml: string }[];
  hearings: { id: string; title: string; startAt: string; location: string | null; modality: keyof typeof MODALITY_LABEL | null; courthouse: string | null; courtRoom: string | null; meetingUrl: string | null }[];
  documents: { id: string; kind: string; description: string; fileName: string | null; url: string | null; createdAt: string }[];
}

/** Portal: detalhe do processo — andamentos compartilhados, próximas audiências e documentos. */
export default function PortalMatterPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const q = useQuery({ queryKey: ['portal', 'matter', id], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<Detail>(`/portal/matters/${id}`, undefined, { signal }), retry: false });
  const back = (
    <Button variant="link" size="sm" icon={<Icon name="arrow_back" size={14} />} onClick={() => navigate('/portal')}>
      Meus processos
    </Button>
  );
  if (q.isLoading) return <Skeleton count={5} height={48} />;
  if (q.isError)
    return (
      <>
        <PageHeader title="Processo" back={back} />
        <ErrorCard onRetry={() => q.refetch()} error={q.error} title={q.error instanceof ApiError && q.error.status === 404 ? 'Processo não encontrado' : 'Não foi possível carregar o processo'} />
      </>
    );
  const d = q.data!;
  return (
    <>
      <PageHeader title={d.title} back={back} subtitle={<Badge tone={d.status === 'ACTIVE' ? 'success' : 'neutral'}>{MATTER_STATUS_LABEL[d.status]}</Badge>} />
      <div className="grid-main-side">
        <div className="stack">
          <Card title="Andamentos">
            {d.movements.length === 0 ? (
              <EmptyState compact illustration="history" title="Nenhum andamento compartilhado" description="O escritório compartilhará aqui as movimentações relevantes do seu processo." />
            ) : (
              <ul className={timeline}>
                {d.movements.map((m) => (
                  <li key={m.id} className={timelineItem}>
                    <div className={muted}>{dateTime(m.occurredAt)}</div>
                    <RichTextView html={m.contentHtml} />
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
        <div className="stack">
          <Card title="Dados do processo">
            <DescriptionList
              items={[
                ['Ficha', d.recordNumber],
                ['Tipo', MATTER_TYPE_LABEL[d.type]],
                ...(d.cnjFormatted ? ([['Número', d.cnjFormatted]] as [string, string][]) : []),
                ...(d.actionType ? ([['Ação', d.actionType]] as [string, string][]) : []),
                ...(d.court ? ([['Juízo', d.court]] as [string, string][]) : []),
                ...(d.distributedAt ? ([['Distribuído em', date(d.distributedAt)]] as [string, string][]) : []),
                ...(d.responsibleName ? ([['Advogado responsável', d.responsibleName]] as [string, string][]) : []),
              ]}
            />
          </Card>
          <Card title="Próximas audiências" icon={<Icon name="calendar_month" size={16} />}>
            {d.hearings.length === 0 ? (
              <EmptyState compact illustration="calendar" title="Nenhuma audiência agendada." />
            ) : (
              <ul className={timeline}>
                {d.hearings.map((h) => (
                  <li key={h.id} className={timelineItem}>
                    <strong>{h.title}</strong>
                    <div className={muted}>{dateTime(h.startAt)}</div>
                    <div className={muted}>{[h.modality ? MODALITY_LABEL[h.modality] : null, h.courthouse, h.courtRoom, h.location].filter(Boolean).join(' · ')}</div>
                    {h.meetingUrl && <a href={h.meetingUrl} target="_blank" rel="noopener noreferrer" className="inline-link">Acessar sala virtual</a>}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card title="Documentos">
            {d.documents.length === 0 ? (
              <EmptyState compact illustration="documents" title="Nenhum documento compartilhado." />
            ) : (
              <ul className={timeline}>
                {d.documents.map((doc) => (
                  <li key={doc.id} className={timelineItem}>
                    <a href={`/api/v1/portal/documents/${doc.id}/download`} target="_blank" rel="noopener noreferrer" className="row">
                      {doc.kind === 'LINK' ? <Icon name="open_in_new" size={14} aria-hidden /> : <Icon name="download" size={14} aria-hidden />}
                      {doc.description}
                    </a>
                    <div className={muted}>{date(doc.createdAt)}</div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
