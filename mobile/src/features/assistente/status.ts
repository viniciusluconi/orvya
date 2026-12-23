import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { LIMIT_REACHED, READ_ONLY } from './errors';
import type { AssistantCredits, AssistantFeature, StatusResponse } from './types';

export type { AssistantFeature } from './types';

export interface AssistantStatus {
  /** O escritório tem o Assistente nesta função: mostra o cartão ou o botão. */
  visible: (feature: AssistantFeature) => boolean;
  /** Dá para usar agora (ligado, com permissão e com créditos). */
  usable: (feature: AssistantFeature) => boolean;
  /** Por que não dá para usar, pronto para mostrar. */
  reason: string | null;
  /** A situação ainda não chegou: até lá, nada do Assistente aparece. */
  loading: boolean;
  /** Não deu para saber a situação (sem internet, por exemplo). */
  error: unknown;
  reload: () => void;
  /** Créditos do escritório no mês, para quem pode ver. */
  credits: AssistantCredits | null;
  /**
   * Dá para autorizar uma alteração já pedida: concluir a resposta não gasta créditos, então só o fim deles não impede.
   */
  canDecide: boolean;
}

export const STATUS_KEY = ['captain', 'status'] as const;

/** Situação do Assistente para a pessoa. Depois de cada uso, atualize a área `captain`. */
export function useAssistant(): AssistantStatus {
  const { readOnly } = usePerms();
  const { data, isPending, error, refetch } = useQuery({
    queryKey: STATUS_KEY,
    queryFn: ({ signal }) => api.get<StatusResponse>('/captain/status', undefined, { signal }),
    staleTime: 60_000,
    retry: false,
  });
  const visible = (feature: AssistantFeature) => !!data?.available && !!data.features?.[feature];
  const ready = !!data?.available && !!data.ready && !readOnly;
  const blocked = !!data?.credits?.blocked;
  /** Quem não pode usar por outra regra (só administradores) recebe esse motivo antes do dos créditos. */
  const onlyCredits = blocked && !!data?.ready && !/administradores/i.test(data.reason ?? '');
  return {
    visible,
    usable: (feature) => visible(feature) && ready && !!data?.canUse,
    reason: !data?.available
      ? null
      : readOnly
        ? READ_ONLY
        : onlyCredits
          ? LIMIT_REACHED
          : (data.reason ?? null),
    loading: isPending,
    error: data ? null : error,
    reload: () => void refetch(),
    credits: data?.available && data.credits && (data.canUse || blocked) ? data.credits : null,
    canDecide: visible('copilot') && ready && (!!data?.canUse || onlyCredits),
  };
}
