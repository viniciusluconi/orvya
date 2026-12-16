import type { ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ACTIVITY_TYPE_LABEL, formatCnj, type ActivityType } from '@orvya/shared';
import { Badge, Skeleton } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { api } from '@/lib/api';
import { date, dateTime, money } from '@/lib/format';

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
type Charges = (Block<PeekCharge> & { value: string }) | null;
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
}
export interface MatterPeekData {
  deadlines: Block<PeekDeadline>;
  charges: Charges;
  parties: Block<PeekParty>;
}
export interface ContactPeekData {
  matters: Block<PeekMatter>;
  charges: Charges;
}

const linkClass = 'text-primary-text no-underline hover:text-primary-text-hover hover:underline';

function Section({ title, more, children }: { title: string; more?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-1.5" aria-label={title}>
      <h3 className="m-0 text-xs font-semibold uppercase text-muted-foreground">{title}</h3>
      <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm">{children}</ul>
      {more}
    </section>
  );
}
const Empty = ({ children }: { children: ReactNode }) => (
  <li className="text-muted-foreground">{children}</li>
);
const More = ({ shown, total, to }: { shown: number; total: number; to: string }) =>
  total > shown ? (
    <Link to={to} className={`text-sm ${linkClass}`}>
      e mais {total - shown}
    </Link>
  ) : null;

function ChargesSection({ charges, to }: { charges: Charges; to: string }) {
  if (!charges) return null;
  return (
    <Section
      title={`Cobranças em aberto${charges.total ? ` · ${money(charges.value)}` : ''}`}
      more={<More shown={charges.items.length} total={charges.total} to={to} />}
    >
      {!charges.items.length && <Empty>Nenhuma cobrança em aberto.</Empty>}
      {charges.items.map((c) => (
        <li key={c.id} className="flex min-w-0 flex-wrap items-baseline gap-x-2">
          <span className="min-w-0 truncate">{c.description}</span>
          <span className="tabular-nums">{money(c.value)}</span>
          <span className={c.overdue ? 'text-destructive' : 'text-muted-foreground'}>
            {c.overdue ? 'venceu' : 'vence'} em {date(c.dueDate)}
          </span>
          {c.chargeUrl && (
            <a href={c.chargeUrl} target="_blank" rel="noopener noreferrer" className={linkClass}>
              Fatura
            </a>
          )}
        </li>
      ))}
    </Section>
  );
}

const grid = 'grid gap-4 py-2 sm:grid-cols-2 lg:grid-cols-3';

function Loading() {
  return (
    <div className={grid} aria-busy>
      <Skeleton height={56} />
      <Skeleton height={56} />
      <Skeleton height={56} />
    </div>
  );
}

/** Linha que se expande na lista de Processos: próximos prazos e audiências, cobranças em aberto e partes. */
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
  return (
    <div className={grid}>
      <Section
        title="Prazos e audiências"
        more={
          <More
            shown={deadlines.items.length}
            total={deadlines.total}
            to={`/app/matters/${id}?tab=activities`}
          />
        }
      >
        {!deadlines.items.length && <Empty>Nenhum prazo ou audiência em aberto.</Empty>}
        {deadlines.items.map((a) => (
          <li key={a.id} className="flex min-w-0 flex-wrap items-baseline gap-x-2">
            <Badge tone={a.overdue ? 'danger' : 'neutral'}>{ACTIVITY_TYPE_LABEL[a.type]}</Badge>
            <Link to={activityHref(a.id)} className={`min-w-0 truncate ${linkClass}`}>
              {a.title}
            </Link>
            <span className={a.overdue ? 'text-destructive' : 'text-muted-foreground'}>
              {a.dueDate
                ? date(a.dueDate)
                : a.startAt
                  ? a.allDay
                    ? date(a.startAt)
                    : dateTime(a.startAt)
                  : 'Sem data'}
            </span>
          </li>
        ))}
      </Section>
      <ChargesSection charges={charges} to="/app/financial/entries" />
      <Section
        title="Partes"
        more={<More shown={parties.items.length} total={parties.total} to={`/app/matters/${id}`} />}
      >
        {!parties.items.length && <Empty>Nenhuma parte cadastrada.</Empty>}
        {parties.items.map((p) => (
          <li key={p.id} className="flex min-w-0 flex-wrap items-baseline gap-x-2">
            <Link to={`/app/contacts/${p.contactId}/data`} className={`min-w-0 truncate ${linkClass}`}>
              {p.name}
            </Link>
            <span className="text-muted-foreground">
              {[p.isClient ? 'Cliente' : null, p.roleName].filter(Boolean).join(' · ')}
            </span>
          </li>
        ))}
      </Section>
    </div>
  );
}

/** Linha que se expande na lista de Contatos: processos em que é parte e cobranças em aberto. */
export function ContactPeek({ id }: { id: string }) {
  const q = useQuery({
    queryKey: ['contacts', id, 'peek'],
    queryFn: ({ signal }) => api.get<ContactPeekData>(`/contacts/${id}/peek`, undefined, { signal }),
  });
  if (q.isLoading) return <Loading />;
  if (q.isError || !q.data) return <ErrorCard error={q.error} onRetry={() => q.refetch()} />;
  const { matters, charges } = q.data;
  return (
    <div className={grid}>
      <Section
        title="Processos"
        more={<More shown={matters.items.length} total={matters.total} to={`/app/contacts/${id}/matters`} />}
      >
        {!matters.items.length && <Empty>Nenhum processo.</Empty>}
        {matters.items.map((m) => (
          <li key={m.id} className="flex min-w-0 flex-wrap items-baseline gap-x-2">
            <Link to={`/app/matters/${m.id}`} className={`min-w-0 truncate ${linkClass}`}>
              {m.cnjNumber ? formatCnj(m.cnjNumber) : `Ficha ${m.recordNumber}`}
            </Link>
            <span className="min-w-0 truncate text-muted-foreground">{m.title}</span>
            {m.status === 'CLOSED' && <Badge>Encerrado</Badge>}
          </li>
        ))}
      </Section>
      <ChargesSection charges={charges} to={`/app/contacts/${id}/charges`} />
    </div>
  );
}
