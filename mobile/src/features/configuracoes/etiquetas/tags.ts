import { queryOptions } from '@tanstack/react-query';
import { z } from 'zod';
import type { TagRef } from '@/features/etiquetas/api';
import { api } from '@/lib/api';
import { plural } from '@/lib/format';

/** Etiqueta do cadastro, com quantos registros a usam. A mesma lista que as outras telas usam, sem o `usage`. */
export interface Tag extends TagRef {
  usage: { CONTACT: number; MATTER: number; CONSULTATION: number };
}

export const tagsQuery = queryOptions({
  queryKey: ['tags'],
  queryFn: ({ signal }) => api.get<Tag[]>('/tags', undefined, { signal }),
});

/** As cores que o servidor aceita, com os nomes e na ordem do web. */
export const TAG_COLORS = [
  { value: 'gray', label: 'Cinza' },
  { value: 'red', label: 'Vermelho' },
  { value: 'amber', label: 'Laranja' },
  { value: 'yellow', label: 'Amarelo' },
  { value: 'green', label: 'Verde' },
  { value: 'blue', label: 'Azul' },
] as const;

/** "2 contatos · 1 processo", ou "Sem uso". */
export function usageText({ usage }: Tag): string {
  const parts = [
    usage.CONTACT && plural(usage.CONTACT, 'contato', 'contatos'),
    usage.MATTER && plural(usage.MATTER, 'processo', 'processos'),
    usage.CONSULTATION && plural(usage.CONSULTATION, 'atendimento', 'atendimentos'),
  ];
  return parts.filter(Boolean).join(' · ') || 'Sem uso';
}

export interface TagValues {
  name: string;
  color: string;
}

export const tagValues = (tag?: Tag): TagValues => ({ name: tag?.name ?? '', color: tag?.color ?? 'blue' });

const schema = z.object({
  name: z.string().trim().min(1, 'Obrigatório').max(40, 'Máximo de 40 caracteres'),
  color: z.string(),
});

export const parseTag = (values: TagValues) => schema.safeParse(values);
