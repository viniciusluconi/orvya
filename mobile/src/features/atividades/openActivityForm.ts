import { useLocalSearchParams } from 'expo-router';
import { MODALITIES, type ActivityType } from '@orvya/shared';
import { openForm, type RecordContext } from '@/features/comum/context';
import { isCivilDate } from '@/lib/format';
import type { Responsible } from './ResponsibleSheet';
import type { ActivityDetail, Modality } from './types';

/** O que já se sabe da atividade: a pessoa confere e completa no formulário antes de salvar. */
export interface ActivityDraft {
  type: ActivityType;
  /** Muda esta atividade em vez de criar outra (audiência redesignada). */
  activityId?: string | null;
  /** Título já cadastrado; sem ele, vale o de mesmo nome (`title`). */
  titleItemId?: string | null;
  title?: string | null;
  date?: string | null;
  time?: string | null;
  description?: string | null;
  responsible?: Responsible | null;
  /** Andamento do tribunal que deu origem à atividade. */
  movementId?: string | null;
  /** Audiência lida de um andamento: título, data, horário e local do tribunal valem sobre os da atividade. */
  hearing?: {
    title: string;
    date: string | null;
    time: string | null;
    modality?: string | null;
    location?: string | null;
    meetingUrl?: string | null;
    excerpt?: string | null;
  } | null;
  /** Chamado com a atividade salva, para marcar a origem como tratada. */
  onSaved?: (activity: ActivityDetail) => void;
}

/** Só um formulário fica aberto por vez: quem espera o resultado fica guardado aqui, ligado ao endereço pela chave. */
let waiting: { key: string; onSaved: NonNullable<ActivityDraft['onSaved']> } | null = null;
let openings = 0;

/**
 * Abre o formulário já preenchido. Publicações, Assistente e sugestões de audiência entram por aqui:
 *
 *   openActivityForm({ type: 'DEADLINE', date, description, onSaved }, { matter, publication });
 */
export function openActivityForm(draft: ActivityDraft, context: RecordContext = {}) {
  const { hearing, responsible, onSaved } = draft;
  const key = onSaved ? String(++openings) : null;
  waiting = onSaved && key ? { key, onSaved } : null;
  const excerpt = hearing?.excerpt && `Andamento do tribunal:\n${hearing.excerpt}`;
  openForm(draft.activityId ? `/atividades/${draft.activityId}/editar` : '/atividades/nova', context, {
    tipo: draft.type,
    tituloId: draft.titleItemId,
    titulo: hearing?.title ?? draft.title,
    data: hearing ? hearing.date : draft.date,
    hora: hearing ? hearing.time : draft.time,
    descricao: draft.description ?? excerpt,
    responsavel: responsible?.id,
    responsavelNome: responsible?.name,
    equipe: responsible?.kind === 'TEAM' ? '1' : null,
    andamento: draft.movementId,
    sugestao: hearing?.title,
    modalidade: hearing?.modality,
    local: hearing?.location,
    link: hearing?.meetingUrl,
    retorno: key,
  });
}

type Param = string | undefined;
const TYPES: ActivityType[] = ['TASK', 'EVENT', 'DEADLINE', 'HEARING', 'RECORD'];

/** Preenchimento lido do endereço da tela. O que não faz sentido (data impossível, tipo desconhecido) fica de fora. */
export function useActivityDraft() {
  const params = useLocalSearchParams<Record<string, string>>() as Record<string, Param>;
  const clock = /^([01]\d|2[0-3]):[0-5]\d$/;
  return {
    type: TYPES.find((type) => type === params.tipo) ?? ('TASK' as const),
    titleItemId: params.tituloId ?? null,
    title: params.titulo ?? null,
    date: params.data && isCivilDate(params.data) ? params.data : null,
    time: params.hora && clock.test(params.hora) ? params.hora : null,
    description: params.descricao ?? '',
    responsible: params.responsavel
      ? ({
          id: params.responsavel,
          name: params.responsavelNome ?? '',
          kind: params.equipe ? 'TEAM' : 'USER',
        } satisfies Responsible)
      : null,
    movementId: params.andamento ?? null,
    /** Nome da audiência lida do andamento; preenchido, o formulário avisa que os dados vieram do tribunal. */
    suggestion: params.sugestao ?? null,
    modality: (MODALITIES as readonly string[]).includes(params.modalidade ?? '')
      ? (params.modalidade as Modality)
      : null,
    location: params.local ?? null,
    meetingUrl: params.link ?? null,
    /** Avisa quem abriu o formulário. */
    saved: (activity: ActivityDetail) => {
      if (!waiting || waiting.key !== params.retorno) return;
      const { onSaved } = waiting;
      waiting = null;
      onSaved(activity);
    },
  };
}

export type FormDraft = ReturnType<typeof useActivityDraft>;
