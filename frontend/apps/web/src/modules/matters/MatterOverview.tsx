import { useSearchParams } from 'react-router-dom';
import { Avatar, Banner, Button, Card, Dropdown, EmptyState } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { ACTIVITY_TYPE_LABEL } from '@orvya/shared';
import { usePerms } from '@/lib/auth';
import { date, dateTime, splitDateTime, todayIso } from '@/lib/format';
import type { QuickAddContext, QuickAddKind } from '@/app/quickAdd';
import { SectionAction } from '@/components/SectionAction';
import { MatterDataCard, type EditMatterGroup } from './MatterDataCard';
import {
  MatterAccessCard,
  MatterPartiesCard,
  MatterRelationships,
} from './MatterDataSections';
import { MatterConsultations } from './MatterConsultations';
import { MovementList, useMovementHearings } from './MatterHistoryTab';
import { MatterAiSummaryCard } from '@/modules/aiAnalysis/MatterAiSummaryCard';
import { MatterAiToolsCard } from '@/modules/aiAnalysis/MatterAiToolsCard';
import { useAiAnalysisEnabled } from '@/modules/aiAnalysis/api';
import { useMediaQuery } from './useMediaQuery';
import { instanceLabel, type Overview } from './types';

type Navigate = (tab: string, updates?: Record<string, string>) => void;
type Add = (kind: QuickAddKind, extra?: QuickAddContext) => void;
type NextActivity = Overview['nextActivities']['items'][number];

const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

function activityWhen(a: NextActivity) {
  if (a.startAt && !a.allDay) return dateTime(a.startAt);
  if (a.dueDate) return date(a.dueDate);
  return a.startAt ? date(a.startAt) : 'Sem data';
}

/** Proximidade da data: prazos vencidos em destaque, hoje/amanhã e a semana corrente. */
function activityHint(a: NextActivity, today: string) {
  const day = a.dueDate
    ? a.dueDate.slice(0, 10)
    : a.startAt
      ? a.allDay
        ? a.startAt.slice(0, 10)
        : splitDateTime(a.startAt).date
      : null;
  if (!day) return null;
  const diff = daysBetween(today, day);
  if (diff < 0) return a.dueDate ? { label: 'Vencida', late: true } : null;
  if (diff === 0) return { label: 'Hoje', soon: true };
  if (diff === 1) return { label: 'Amanhã', soon: true };
  return diff <= 7 ? { label: `Em ${diff} dias` } : null;
}

function UpcomingActivities({
  data,
  onAdd,
  onNavigate,
}: {
  data: Overview;
  onAdd: Add;
  onNavigate: Navigate;
}) {
  const perms = usePerms();
  const [, setParams] = useSearchParams();
  const { open, items } = data.nextActivities;
  const today = todayIso();
  const types = perms.readOnly
    ? []
    : (['DEADLINE', 'HEARING', 'TASK', 'EVENT'] as const).filter((t) => perms.canCreateActivity(t));
  const openActivity = (id: string) =>
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      next.set('activity', id);
      return next;
    });
  return (
    <Card
      title="Próximas atividades"
      action={
        (open > 0 || types.length > 0) && (
          <div className="flex flex-wrap items-center gap-1">
            {open > 0 && (
              // Na altura do texto, como o + ao lado (16 px), sem os 38 px dos botões.
              <Button variant="link" size="sm" className="h-auto" onClick={() => onNavigate('activities')}>
                Ver todas ({open})
              </Button>
            )}
            {types.length > 0 && (
              <Dropdown
                align="end"
                trigger={(p) => <SectionAction icon="plus" label="Adicionar atividade" {...p} />}
                items={types.map((t) => ({ label: ACTIVITY_TYPE_LABEL[t], onClick: () => onAdd(t) }))}
              />
            )}
          </div>
        )
      }
    >
      {items.length ? (
        <ul className="m-0 list-none divide-y divide-border p-0">
          {items.map((a) => {
            const late = activityHint(a, today)?.late;
            return (
              <li key={a.id} className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
                <div className="min-w-0 flex-1">
                  <Button
                    variant="link"
                    aria-label={`${ACTIVITY_TYPE_LABEL[a.type]}: ${a.title}`}
                    className="activity-title h-auto max-w-full text-sm! leading-5 justify-start p-0 text-left whitespace-normal [overflow-wrap:anywhere]"
                    onClick={() => openActivity(a.id)}
                  >
                    {a.title}
                  </Button>
                  <span
                    className={cn(
                      'mt-0.5 block text-sm text-muted-foreground tabular-nums',
                      late && 'font-normal text-destructive',
                    )}
                  >
                    {activityWhen(a)}
                  </span>
                </div>
                <Avatar name={a.responsibleName ?? 'Responsável'} size="sm" />
              </li>
            );
          })}
        </ul>
      ) : (
        <EmptyState compact illustration="tasks" title="Nenhuma atividade em aberto" />
      )}
    </Card>
  );
}

/** Últimas movimentações na própria capa, no mesmo formato da aba Andamentos (como a prévia do e-SAJ). */
export function RecentMovements({ data, onAdd, onNavigate }: { data: Overview; onAdd: Add; onNavigate: Navigate }) {
  const perms = usePerms();
  const { total, items } = data.movements;
  const movementHearings = useMovementHearings(data.matter);
  const instances = new Map(
    data.matter.instances.map((i) => [
      i.id,
      `${i.kind === 'APPEAL' ? 'Recurso' : 'Desdobramento'} · ${instanceLabel(i.instance)}`,
    ]),
  );
  return (
    <Card
      title="Últimos andamentos"
      action={
        <div className="flex flex-wrap items-center gap-1">
          {total > 0 && (
            // Na altura do texto, como o + ao lado (16 px), sem os 38 px dos botões.
            <Button variant="link" size="sm" className="h-auto" onClick={() => onNavigate('events')}>
              Ver todos ({total.toLocaleString('pt-BR')})
            </Button>
          )}
          {/* O + fica sempre por último, à direita. */}
          {!perms.readOnly && (
            <SectionAction icon="plus" label="Adicionar andamento manual" onClick={() => onAdd('MOVEMENT')} />
          )}
        </div>
      }
    >
      {items.length ? (
        <MovementList
          items={items}
          caption="Últimos andamentos"
          instanceOf={(mv) => (mv.instanceId ? instances.get(mv.instanceId) ?? null : null)}
          // O resumo não traz as permissões de cada andamento: editar e excluir ficam na aba Andamentos.
          onCreateActivity={(mv, kind) => onAdd(kind, { movementId: mv.id })}
          rowExtra={movementHearings}
        />
      ) : (
        <EmptyState
          compact
          illustration="history"
          title="Nenhum andamento registrado"
          description={
            data.matter.isMonitored
              ? 'Os andamentos do tribunal aparecem aqui após a coleta automática.'
              : 'Adicione andamentos manuais ou vincule o processo ao tribunal.'
          }
        />
      )}
    </Card>
  );
}

/**
 * Visão geral: capa (dados, partes, últimos andamentos e assunto) na coluna principal e,
 * ao lado, o que o escritório acompanha — agenda, responsável, IA, vínculos e atendimentos.
 */
export function MatterOverview({
  data,
  onEdit,
  onAdd,
  onNavigate,
}: {
  data: Overview;
  onEdit: EditMatterGroup;
  onAdd: Add;
  onNavigate: Navigate;
}) {
  const m = data.matter;
  const wide = useMediaQuery('(min-width: 1280px)');
  const ai = useAiAnalysisEnabled();
  const perms = usePerms();
  const overdue = data.nextActivities.overdue;
  // Em telas estreitas a agenda vem antes da capa, para os prazos não ficarem no fim da página.
  const upcoming = <UpcomingActivities data={data} onAdd={onAdd} onNavigate={onNavigate} />;
  return (
    <div className="space-y-5">
      {overdue > 0 && (
        <Banner
          tone="danger"
          title={overdue === 1 ? '1 atividade atrasada neste processo' : `${overdue} atividades atrasadas neste processo`}
          action={
            <Button
              variant="destructive"
              size="sm"
              onClick={() => onNavigate('activities', { activityStatus: 'OVERDUE' })}
            >
              Ver atividades atrasadas
            </Button>
          }
        />
      )}
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,22.5rem)]">
        <div className="min-w-0 space-y-5">
          {!wide && upcoming}
          <MatterDataCard matter={m} onEdit={onEdit} />
          <MatterPartiesCard matter={m} onEdit={onEdit} />
          {/* Sem "Últimos andamentos" e sem "Assunto e observações" na visão geral (desde 29/11/2026): os andamentos ficam
              na aba própria e o assunto e as observações, na edição do processo. */}
        </div>
        <div className="min-w-0 space-y-5">
          {wide && upcoming}
          <MatterAccessCard matter={m} onEdit={onEdit} />
          {/* IA na coluna lateral, depois do responsável: os cards só têm os botões, e os resultados abrem em gaveta. */}
          {ai && <MatterAiSummaryCard matterId={m.id} />}
          {ai && <MatterAiToolsCard matterId={m.id} readOnly={perms.readOnly} />}
          <MatterRelationships data={data} onAdd={onAdd} />
          <MatterConsultations matterId={m.id} onAdd={() => onAdd('CONSULTATION')} />
        </div>
      </div>
    </div>
  );
}
