import type { ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ACTIVITY_TYPE_LABEL, formatCnj, type ActivityType } from '@orvya/shared';
import { Badge, Skeleton } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { ErrorCard } from '@/components/ErrorCard';
import { api } from '@/lib/api';
import { date, dateTime, money, relative } from '@/lib/format';
import { WaitingBadge } from '@/modules/consultations/WaitingBadge';
import type { WaitingOn } from '@/modules/consultations/types';

interface Block<T> {
  total: number;
  items: T[];
}
interface PeekDeadline {
  id: string;
  type: ActivityType;
  title: string;
  dueDate: string | null;
  startAt: string | null;
  allDay: boolean;
  overdue: boolean;
  responsibleName: string | null;
}
interface PeekCharge {
  id: string;
  description: string;
  value: string;
  dueDate: string;
  overdue: boolean;
  chargeUrl: string | null;
}
type Charges = (Block<PeekCharge> & { value: string; overdue?: { total: number; value: string } }) | null;
interface PeekParty {
  id: string;
  contactId: string;
  name: string;
  isClient: boolean;
  roleName: string | null;
}
interface PeekMatter {
  id: string;
  title: string;
  type: 'LAWSUIT' | 'CASE';
  status: 'ACTIVE' | 'CLOSED';
  cnjNumber: string | null;
  recordNumber: string;
  lastMovementAt?: string | null;
}
interface PeekConsultation {
  id: string;
  subject: string;
  waitingOn: WaitingOn | null;
  waitingSince: string | null;
  lastNoteAt: string | null;
}
export interface MatterPeekData {
  deadlines: Block<PeekDeadline>;
  charges: Charges;
  parties: Block<PeekParty>;
}
export interface ContactPeekData {
  matters: Block<PeekMatter> & { active?: number };
  consultations?: Block<PeekConsultation>;
  charges: Charges;
}

const linkClass = 'text-primary-text no-underline hover:text-primary-text-hover hover:underline';
const grid = 'grid gap-3 py-1 md:grid-cols-2 xl:grid-cols-3';

/**
 * Um bloco do resumo: cartão com o título e a quantidade à esquerda, o resumo (total, vencidos) à direita, as linhas e,
 * quando há mais do que cabe, o "Ver todos".
 */
function PeekCard({
  title,
  total,
  summary,
  more,
  empty,
  children,
}: {
  title: string;
  total: number;
  summary?: ReactNode;
  more?: { shown: number; to: string };
  empty: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className="flex min-w-0 flex-col gap-2 rounded-md border border-border bg-background p-3"
    >
      <header className="flex min-w-0 items-baseline justify-between gap-3">
        <h3 className="m-0 flex items-baseline gap-1.5 text-sm font-semibold text-foreground">
          {title}
          {total > 0 && <span className="font-normal text-muted-foreground tabular-nums">{total}</span>}
        </h3>
        {summary && <div className="min-w-0 text-right text-sm">{summary}</div>}
      </header>
      {total === 0 ? (
        <p className="m-0 text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ul className="m-0 flex list-none flex-col divide-y divide-border p-0">{children}</ul>
      )}
      {more && total > more.shown && (
        <Link to={more.to} className={cn('text-sm', linkClass)}>
          Ver todos ({total})
        </Link>
      )}
    </section>
  );
}

/** Linha do resumo: o principal e o detalhe embaixo, à esquerda; o valor ou a situação, à direita. */
function PeekRow({ main, detail, side }: { main: ReactNode; detail?: ReactNode; side?: ReactNode }) {
  return (
    <li className="flex min-w-0 items-start justify-between gap-3 py-2 first:pt-0 last:pb-0">
      <div className="min-w-0">
        <div className="truncate text-sm">{main}</div>
        {detail && <div className="truncate text-xs text-muted-foreground">{detail}</div>}
      </div>
      {side && <div className="shrink-0 text-right text-sm tabular-nums">{side}</div>}
    </li>
  );
}

function ChargesCard({ charges, to }: { charges: Charges; to: string }) {
  if (!charges) return null;
  const overdue = charges.overdue;
  return (
    <PeekCard
      title="Cobranças em aberto"
      total={charges.total}
      empty="Nenhuma cobrança em aberto."
      more={{ shown: charges.items.length, to }}
      summary={
        charges.total > 0 && (
          <>
            <div className="font-semibold tabular-nums text-foreground">{money(charges.value)}</div>
            {!!overdue?.total && (
              <div className="text-xs text-destructive tabular-nums">{money(overdue.value)} vencido</div>
            )}
          </>
        )
      }
    >
      {charges.items.map((c) => (
        <PeekRow
          key={c.id}
          main={c.description}
          detail={
            <>
              <span className={c.overdue ? 'text-destructive' : undefined}>
                {c.overdue ? 'Venceu' : 'Vence'} em {date(c.dueDate)}
              </span>
              {c.chargeUrl && (
                <>
                  {' · '}
                  <a href={c.chargeUrl} target="_blank" rel="noopener noreferrer" className={linkClass}>
                    Fatura
                  </a>
                </>
              )}
            </>
          }
          side={<span className="font-medium text-foreground">{money(c.value)}</span>}
        />
      ))}
    </PeekCard>
  );
}

function Loading() {
  return (
    <div className={grid} aria-busy>
      {[0, 1, 2].map((i) => (
        <div key={i} className="flex flex-col gap-2 rounded-md border border-border bg-background p-3">
          <Skeleton height={16} width={120} />
          <Skeleton height={14} />
          <Skeleton height={14} />
        </div>
      ))}
    </div>
  );
}

/** Linha que se expande na lista de Processos: prazos e audiências em aberto, cobranças em aberto e partes. */
export function MatterPeek({ id }: { id: string }) {
  const loc = useLocation();
  const q = useQuery({
    queryKey: ['matters', id, 'peek'],
    queryFn: ({ signal }) => api.get<MatterPeekData>(`/matters/${id}/peek`, undefined, { signal }),
  });
  if (q.isLoading) return <Loading />;
  if (q.isError || !q.data) return <ErrorCard error={q.error} onRetry={() => q.refetch()} />;
  const { deadlines, charges, parties } = q.data;
  // A atividade abre por cima da lista (`?activity=`), sem sair dela.
  const activityHref = (activityId: string) => {
    const p = new URLSearchParams(loc.search);
    p.set('activity', activityId);
    return `${loc.pathname}?${p}`;
  };
  const late = deadlines.items.filter((a) => a.overdue).length;
  return (
    <div className={grid}>
      <PeekCard
        title="Prazos e audiências"
        total={deadlines.total}
        empty="Nenhum prazo ou audiência em aberto."
        more={{ shown: deadlines.items.length, to: `/app/matters/${id}?tab=activities` }}
        summary={
          late > 0 && (
            <span className="text-destructive">{late === 1 ? '1 atrasado' : `${late} atrasados`}</span>
          )
        }
      >
        {deadlines.items.map((a) => (
          <PeekRow
            key={a.id}
            main={
              <Link to={activityHref(a.id)} className={linkClass}>
                {a.title}
              </Link>
            }
            detail={[ACTIVITY_TYPE_LABEL[a.type], a.responsibleName].filter(Boolean).join(' · ')}
            side={
              <span className={a.overdue ? 'text-destructive' : 'text-foreground'}>
                {a.dueDate
                  ? date(a.dueDate)
                  : a.startAt
                    ? a.allDay
                      ? date(a.startAt)
                      : dateTime(a.startAt)
                    : 'Sem data'}
              </span>
            }
          />
        ))}
      </PeekCard>
      <ChargesCard charges={charges} to="/app/financial/entries" />
      <PeekCard
        title="Partes"
        total={parties.total}
        empty="Nenhuma parte cadastrada."
        more={{ shown: parties.items.length, to: `/app/matters/${id}` }}
      >
        {parties.items.map((p) => (
          <PeekRow
            key={p.id}
            main={
              <Link to={`/app/contacts/${p.contactId}/data`} className={linkClass}>
                {p.name}
              </Link>
            }
            detail={p.roleName ?? undefined}
            side={p.isClient ? <Badge tone="info">Cliente</Badge> : undefined}
          />
        ))}
      </PeekCard>
    </div>
  );
}

/** Linha que se expande na lista de Contatos: processos, atendimentos ativos e cobranças em aberto. */
export function ContactPeek({ id }: { id: string }) {
  const q = useQuery({
    queryKey: ['contacts', id, 'peek'],
    queryFn: ({ signal }) => api.get<ContactPeekData>(`/contacts/${id}/peek`, undefined, { signal }),
  });
  if (q.isLoading) return <Loading />;
  if (q.isError || !q.data) return <ErrorCard error={q.error} onRetry={() => q.refetch()} />;
  const { matters, consultations, charges } = q.data;
  const active = matters.active;
  return (
    <div className={grid}>
      <PeekCard
        title="Processos"
        total={matters.total}
        empty="Nenhum processo."
        more={{ shown: matters.items.length, to: `/app/contacts/${id}/matters` }}
        summary={
          active !== undefined &&
          matters.total > 0 && (
            <span className="text-muted-foreground">{active === 1 ? '1 ativo' : `${active} ativos`}</span>
          )
        }
      >
        {matters.items.map((m) => (
          <PeekRow
            key={m.id}
            main={
              <Link to={`/app/matters/${m.id}`} className={cn(linkClass, 'tabular-nums')}>
                {m.cnjNumber ? formatCnj(m.cnjNumber) : `Ficha ${m.recordNumber}`}
              </Link>
            }
            detail={m.title}
            side={
              m.status === 'CLOSED' ? (
                <Badge>Encerrado</Badge>
              ) : m.lastMovementAt ? (
                <>
                  <div className="text-xs text-muted-foreground">Últ. andamento</div>
                  <div className="text-foreground">{date(m.lastMovementAt)}</div>
                </>
              ) : (
                <span className="text-xs text-muted-foreground">Sem andamentos</span>
              )
            }
          />
        ))}
      </PeekCard>
      {consultations && (
        <PeekCard
          title="Atendimentos ativos"
          total={consultations.total}
          empty="Nenhum atendimento ativo."
          more={{ shown: consultations.items.length, to: `/app/contacts/${id}/consultations` }}
        >
          {consultations.items.map((c) => (
            <PeekRow
              key={c.id}
              main={
                <Link to={`/app/consultations/${c.id}`} className={linkClass}>
                  {c.subject}
                </Link>
              }
              detail={
                <span className="flex min-w-0 items-center gap-1.5">
                  <WaitingBadge waitingOn={c.waitingOn} since={c.waitingSince} />
                  <span className="truncate">
                    {c.lastNoteAt ? `Último registro ${relative(c.lastNoteAt)}` : 'Sem registros'}
                  </span>
                </span>
              }
            />
          ))}
        </PeekCard>
      )}
      <ChargesCard charges={charges} to={`/app/contacts/${id}/charges`} />
    </div>
  );
}
