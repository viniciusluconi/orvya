import type { ActivityType } from '@orvya/shared';
import type { Href } from 'expo-router';
import type { TabItem } from '@/components/Tabs';
import { brasiliaParts } from '@/features/atividades/rules';
import { ApiError } from '@/lib/errors';
import { date, dateTime, plural } from '@/lib/format';
import type {
  ListAnalysis,
  Publication,
  PublicationDetail,
  PublicationKind,
  PublicationPeriod,
  PublicationSearch,
  PublicationStatus,
  PublicationSuggestion,
  MatterRef,
} from './types';

/** Regras e textos das publicações, iguais aos do web. Nada aqui busca dados nem lê o relógio. */

export const KINDS: TabItem<PublicationKind>[] = [
  { value: 'ALL', label: 'Todas', icon: 'layer-group' },
  { value: 'INTIMATION', label: 'Intimação', icon: 'gavel' },
  { value: 'PUBLICATION', label: 'Publicação', icon: 'newspaper' },
];

export const STATUSES: { value: PublicationStatus; label: string }[] = [
  { value: 'RECEIVED', label: 'Recebidas' },
  { value: 'ASSIGNED', label: 'Concluídas' },
  { value: 'REJECTED', label: 'Dispensadas' },
];

export const PERIODS: { value: PublicationPeriod; label: string }[] = [
  { value: 'all', label: 'Todo o período' },
  { value: '7d', label: 'Últimos 7 dias' },
  { value: '30d', label: 'Últimos 30 dias' },
  { value: '90d', label: 'Últimos 90 dias' },
  { value: '365d', label: 'Últimos 12 meses' },
];

/** Lista de onde a publicação foi aberta: a anterior e a próxima seguem os mesmos filtros. */
export interface ListContext {
  status: PublicationStatus;
  kind: PublicationKind;
  q: string;
  period: PublicationPeriod;
}

/** Endereço da publicação, com a lista de origem. Sem ela (aviso, processo), vale a situação da própria publicação. */
export function publicationHref(id: string, list?: ListContext): Href {
  const query = new URLSearchParams();
  if (list) {
    query.set('situacao', list.status);
    if (list.kind !== 'ALL') query.set('tipo', list.kind);
    if (list.q) query.set('q', list.q);
    if (list.period !== 'all') query.set('periodo', list.period);
  }
  const text = query.toString();
  return `/publicacoes/${id}${text ? `?${text}` : ''}` as Href;
}

/** Prazo do Assistente mostrado na lista. */
export type SuggestedDeadline = NonNullable<ListAnalysis['deadline']>;

/**
 * Formulário "Criar atividades e concluir". `from`: `assistente` traz as sugestões da leitura guardada da publicação, e um
 * prazo da lista já abre preenchido.
 */
export function assignHref(id: string, from?: 'assistente' | SuggestedDeadline): Href {
  const query = new URLSearchParams(
    !from
      ? undefined
      : from === 'assistente'
        ? { origem: from }
        : { origem: 'lista', titulo: from.title, data: from.dueDate },
  ).toString();
  return `/publicacoes/${id}/atribuir${query ? `?${query}` : ''}` as Href;
}

const known = <T extends string>(options: { value: T }[], value: string | undefined) =>
  options.find((option) => option.value === value)?.value;

export function listContextOf(
  params: { situacao?: string; tipo?: string; q?: string; periodo?: string },
  status: PublicationStatus,
): ListContext {
  return {
    status: known(STATUSES, params.situacao) ?? status,
    kind: known(KINDS, params.tipo) ?? 'ALL',
    q: params.q ?? '',
    period: known(PERIODS, params.periodo) ?? 'all',
  };
}

/**
 * Dia da publicação ('AAAA-MM-DD'). O servidor guarda uma data pura como instante e lê o dia sempre no horário de
 * Brasília; o fuso da pessoa e o do aparelho não entram na conta.
 */
export const publicationDay = (publishedAt: string) => brasiliaParts(publishedAt).date;
export const publicationDate = ({ publishedAt }: Pick<Publication, 'publishedAt'>) =>
  date(publicationDay(publishedAt));

export const processNumber = ({ cnjFormatted, cnjNumber }: Pick<Publication, 'cnjFormatted' | 'cnjNumber'>) =>
  cnjFormatted || cnjNumber;

/** "Ficha 4525 - 5003147-12.2026.8.24.0060 - Ana Prado x Loja Central". */
export const matterTitle = (matter: MatterRef, number?: string | null) =>
  [`Ficha ${matter.recordNumber}`, number || matter.sublabel, matter.label].filter(Boolean).join(' - ');

/** "Publicação de 21/12/2026 · DJE-SP": o nome da publicação nos formulários e na conversa com o Assistente. */
export const publicationName = (publication: Pick<Publication, 'publishedAt' | 'journal'>) =>
  [`Publicação de ${publicationDate(publication)}`, publication.journal].filter(Boolean).join(' · ');

/** Observações com que nasce uma atividade criada a partir da publicação. */
export const originNote = (publication: Pick<Publication, 'publishedAt' | 'journal'>) =>
  `Criada a partir da publicação de ${publicationDate(publication)}${publication.journal ? ` (${publication.journal})` : ''}.`;

export const publicationsCount = (count: number) => plural(count, 'publicação', 'publicações');

/** "Citação", "Edital"… As intimações não repetem o tipo: é o esperado numa publicação. */
export const communicationLabel = ({ communicationType }: Pick<Publication, 'communicationType'>) =>
  communicationType && !/^intima/i.test(communicationType) ? communicationType : null;

/** "Concluída por Carla Mendes em 12/12/2026, 19:13"; `null` nas recebidas. */
export function treatedLabel({ status, treatedByName, treatedAt }: Publication): string | null {
  if (status === 'RECEIVED' || !treatedByName || !treatedAt) return null;
  return `${status === 'ASSIGNED' ? 'Concluída' : 'Dispensada'} por ${treatedByName} em ${dateTime(treatedAt)}`;
}

/** Vencimento (prazo e tarefa) ou início (audiência e evento), como nas listas de atividades. */
export function activityWhen(item: {
  type: ActivityType;
  dueDate?: string | null;
  startAt?: string | null;
  allDay?: boolean;
}): string {
  if ((item.type === 'HEARING' || item.type === 'EVENT') && item.startAt)
    return item.allDay ? date(item.startAt) : dateTime(item.startAt).replace(', ', ' às ');
  if (item.dueDate) return `${item.type === 'DEADLINE' ? 'Vence em' : 'Até'} ${date(item.dueDate)}`;
  return 'Sem data';
}

const NOT_CREATED = 'Concluir agora não cria nenhuma atividade na agenda.';

/**
 * Aviso antes de concluir quando o texto indica prazo ou audiência e nada foi criado na agenda; `null` quando dá para
 * concluir direto.
 */
export function pendingWarning(
  suggestions: PublicationSuggestion[],
  publication: Pick<PublicationDetail, 'activitiesCount'>,
): string | null {
  const pending = suggestions.filter(({ type }) => type === 'DEADLINE' || type === 'HEARING');
  if (!pending.length || publication.activitiesCount > 0) return null;
  const [first] = pending;
  const found =
    pending.length > 1
      ? `${pending.length} prazos ou audiências`
      : first.type === 'HEARING'
        ? 'uma audiência'
        : `um prazo (${first.dueDate ? `vence em ${date(first.dueDate)}` : first.title})`;
  return `O texto indica ${found}. ${NOT_CREATED}`;
}

/**
 * O mesmo aviso para as marcadas na lista: `pending` das `count` têm prazo e nada na agenda. "Ao menos" porque só se sabe
 * das que o Assistente já leu e a lista já trouxe.
 */
export const pendingInMany = (pending: number, count: number) =>
  `O texto ${pending < count ? `de ao menos ${pending} das` : 'das'} ${count} publicações indica prazo. ${NOT_CREATED}`;

/** Situação de um nome acompanhado: a primeira que valer. `now` é o instante atual. */
export function searchStatus(
  search: Pick<PublicationSearch, 'isActive' | 'activeFrom' | 'lastError'>,
  now: number,
): { label: string; tone: 'neutral' | 'warning' | 'danger' | 'success' } {
  if (!search.isActive) return { label: 'Inativa', tone: 'neutral' };
  if (Date.parse(search.activeFrom) > now)
    return { label: `Ativa a partir de ${dateTime(search.activeFrom)}`, tone: 'warning' };
  return search.lastError ? { label: 'Falha na busca', tone: 'danger' } : { label: 'Ativa', tone: 'success' };
}

/** O servidor ainda diz "atribuída" e "descartada"; a pessoa vê os nomes que o app usa. */
const TAKEN: Record<string, string> = {
  PUBLICATION_ALREADY_ASSIGNED: 'Esta publicação já foi concluída.',
  PUBLICATION_NOT_REJECTED: 'Somente publicações dispensadas podem ser restauradas.',
};

/** Outra pessoa tratou ou excluiu a publicação antes: a tela precisa buscar a situação atual. */
export const isTaken = (error: unknown) =>
  error instanceof ApiError && (error.code in TAKEN || error.status === 404);

/** Publicação de um processo em segredo de justiça: o Assistente não a lê. */
export const isSecret = (error: unknown) => error instanceof ApiError && error.code === 'CAPTAIN_SECRECY';

/** Erro ou texto pronto, para `toast.error`. */
export const publicationError = (error: unknown): unknown =>
  (error instanceof ApiError && TAKEN[error.code]) || error;
