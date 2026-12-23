import { queryOptions } from '@tanstack/react-query';
import { z } from 'zod';
import type { LookupItem } from '@/components/Select';
import { api } from '@/lib/api';

/** Equipe do escritório (GET /office/teams), com as pessoas em ordem de nome. */
export interface OfficeTeam {
  id: string;
  name: string;
  members: { userId: string; name: string }[];
}

export const teamsQuery = queryOptions({
  queryKey: ['office', 'teams'],
  queryFn: ({ signal }) => api.get<OfficeTeam[]>('/office/teams', undefined, { signal }),
});

export interface TeamValues {
  name: string;
  /**
   * Pessoas da equipe. Quem foi desativado depois de entrar continua aqui, mesmo sem aparecer na pesquisa: o servidor só
   * aceita a pessoa inativa que já era da equipe.
   */
  memberIds: LookupItem[];
}

export const teamValues = (team?: OfficeTeam): TeamValues => ({
  name: team?.name ?? '',
  memberIds: team?.members.map((member) => ({ id: member.userId, label: member.name })) ?? [],
});

const schema = z.object({
  name: z.string().trim().min(1, 'Obrigatório').max(80, 'Máximo de 80 caracteres'),
  memberIds: z.array(z.string()).min(1, 'Adicione pelo menos uma pessoa'),
});

export const parseTeam = ({ name, memberIds }: TeamValues) =>
  schema.safeParse({ name, memberIds: memberIds.map((member) => member.id) });
