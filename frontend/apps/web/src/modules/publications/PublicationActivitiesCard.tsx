import { useSearchParams } from 'react-router-dom';
import { ACTIVITY_TYPE_LABEL, type ActivityType, type PublicationSuggestion } from '@orvya/shared';
import { Badge, Button, Card, Dropdown, Skeleton } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { ActivityTypeIcon } from '@/components/ActivityTypeIcon';
import { SectionAction } from '@/components/SectionAction';
import { TYPE_COLOR } from '@/lib/activityAppearance';
import { date, dateTime, todayIso } from '@/lib/format';
import type { PublicationActivity, PublicationDetail } from './types';

export type SuggestionItem = PublicationSuggestion;

const AGENDA_TYPES = ['DEADLINE', 'HEARING', 'TASK', 'EVENT'] as const;

/** Quando: o vencimento (prazo e tarefa) ou o início (audiência e evento), como nas listas de atividades. */
function when(item: {
  type: ActivityType;
  dueDate?: string | null;
  startAt?: string | null;
  allDay?: boolean;
}): string {
  if ((item.type === 'HEARING' || item.type === 'EVENT') && item.startAt)
    return item.allDay ? date(item.startAt) : dateTime(item.startAt).replace(', ', ' às ');
  if (item.dueDate && item.type === 'DEADLINE')
    return `${item.dueDate.slice(0, 10) < todayIso() ? 'Venceu' : 'Vence'} em ${date(item.dueDate)}`;
  if (item.dueDate) return `Até ${date(item.dueDate)}`;
  return 'Sem data';
}

function TypeBadge({ type }: { type: ActivityType }) {
  return (
    <span
      aria-hidden
      className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full"
      style={{
        color: TYPE_COLOR[type],
        backgroundColor: `color-mix(in srgb, ${TYPE_COLOR[type]} 12%, transparent)`,
      }}
    >
      <ActivityTypeIcon type={type} size="xs" />
    </span>
  );
}

/**
 * Atividades da publicação. Recebida: os prazos e as audiências que o texto indica (regras do servidor) e "Revisar e criar atividades", o formulário de sempre, que conclui a publicação ao salvar. Em todas, as
 * atividades já criadas a partir dela e o + para uma atividade avulsa, ligada à publicação, sem concluí-la.
 */
export function PublicationActivitiesCard({
  publication: p,
  suggestions,
  loadingSuggestions,
  readOnly,
  canCreate,
  onReview,
  onAdd,
}: {
  publication: PublicationDetail;
  suggestions: SuggestionItem[];
  loadingSuggestions: boolean;
  readOnly: boolean;
  canCreate: (type: ActivityType) => boolean;
  onReview: () => void;
  onAdd: (type: (typeof AGENDA_TYPES)[number]) => void;
}) {
  const [, setParams] = useSearchParams();
  const received = p.status === 'RECEIVED';
  const types = readOnly || p.status === 'REJECTED' ? [] : AGENDA_TYPES.filter(canCreate);
  const hidden = Math.max(0, p.activitiesCount - p.activities.length);
  const openActivity = (id: string) =>
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      next.set('activity', id);
      return next;
    });

  return (
    <Card
      title="Atividades"
      action={
        types.length > 0 && (
          <Dropdown
            align="end"
            trigger={(props) => (
              <SectionAction
                icon="plus"
                label={received ? 'Adicionar atividade sem concluir a publicação' : 'Adicionar atividade'}
                {...props}
              />
            )}
            items={types.map((type) => ({ label: ACTIVITY_TYPE_LABEL[type], onClick: () => onAdd(type) }))}
          />
        )
      }
    >
      <div className="stack-sm">
        {received && (
          <section aria-label="Sugestões a partir do texto" className="stack-sm">
            {/* Sem sugestões, o título também sai: fica só o botão de criar. */}
            {(loadingSuggestions || suggestions.length > 0) && (
              <h4 className="m-0 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                Sugestões a partir do texto
              </h4>
            )}
            {loadingSuggestions ? (
              <Skeleton count={2} height={36} />
            ) : suggestions.length ? (
              <ul className="m-0 list-none divide-y divide-border p-0">
                {suggestions.map((s, index) => (
                  <li
                    key={`${s.type}-${s.dueDate ?? s.startAt ?? ''}-${index}`}
                    className="flex items-start gap-3 py-2.5 first:pt-0"
                  >
                    <TypeBadge type={s.type} />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="text-sm text-foreground [overflow-wrap:anywhere]">{s.title}</span>
                      </div>
                      <div
                        className={cn(
                          'text-xs tabular-nums',
                          s.type === 'DEADLINE' ? 'text-destructive' : 'text-muted-foreground',
                        )}
                      >
                        {ACTIVITY_TYPE_LABEL[s.type]} · {when(s)}
                      </div>
                      {s.reason && (
                        <p className="m-0 mt-0.5 line-clamp-3 text-xs text-muted-foreground" title={s.reason}>
                          {s.reason}
                        </p>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            ) : null}
            {!readOnly && (
              <div className="stack-sm pt-1">
                <Button
                  block
                  variant={suggestions.length ? 'default' : 'outline'}
                  disabled={loadingSuggestions}
                  onClick={onReview}
                >
                  {suggestions.length
                    ? `Revisar e criar ${suggestions.length === 1 ? 'a atividade' : `as ${suggestions.length} atividades`}`
                    : 'Criar atividades'}
                </Button>
              </div>
            )}
          </section>
        )}
        {p.activities.length > 0 && (
          <section
            aria-label="Atividades criadas a partir da publicação"
            className={cn('stack-sm', received && 'border-t border-border pt-3')}
          >
            {received && (
              <h4 className="m-0 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                Já criadas
              </h4>
            )}
            <ul className="m-0 list-none divide-y divide-border p-0">
              {p.activities.map((a: PublicationActivity) => (
                <li key={a.id} className="flex items-start gap-3 py-2.5 first:pt-0 last:pb-0">
                  <TypeBadge type={a.type} />
                  <div className="min-w-0 flex-1">
                    <Button
                      variant="link"
                      size="inline"
                      aria-label={`${ACTIVITY_TYPE_LABEL[a.type]}: ${a.title}`}
                      className={cn(
                        'activity-title max-w-full text-sm! text-left [overflow-wrap:anywhere]',
                        a.status !== 'OPEN' && 'line-through',
                      )}
                      onClick={() => openActivity(a.id)}
                    >
                      {a.title}
                    </Button>
                    <div className="text-xs text-muted-foreground tabular-nums">
                      {[when(a), a.responsibleName].filter(Boolean).join(' · ')}
                    </div>
                  </div>
                  {a.status === 'DONE' && <Badge tone="success">Concluída</Badge>}
                  {a.status === 'CANCELED' && <Badge tone="danger">Cancelada</Badge>}
                </li>
              ))}
            </ul>
          </section>
        )}
        {!received && p.activities.length === 0 && hidden === 0 && (
          <p className="m-0 text-sm text-muted-foreground">
            Nenhuma atividade criada a partir desta publicação.
          </p>
        )}
        {hidden > 0 && (
          <p className="m-0 text-xs text-muted-foreground">
            {hidden === 1
              ? 'Mais 1 atividade que você não tem acesso para ver.'
              : `Mais ${hidden} atividades que você não tem acesso para ver.`}
          </p>
        )}
      </div>
    </Card>
  );
}
