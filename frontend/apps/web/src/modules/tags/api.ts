import { useQuery, type QueryClient } from '@tanstack/react-query';
import type { FilterGroup } from '@orvya/ui';
import { api } from '@/lib/api';

/** Registros que recebem etiquetas (backend: Tags\Schemas::ENTITIES). */
export type TagEntity = 'CONTACT' | 'MATTER' | 'CONSULTATION';

/** Paleta fixa das etiquetas (backend: Tags\Schemas::COLORS). */
export const TAG_COLORS = [
  { value: 'gray', label: 'Cinza' },
  { value: 'red', label: 'Vermelho' },
  { value: 'orange', label: 'Laranja' },
  { value: 'amber', label: 'Amarelo' },
  { value: 'green', label: 'Verde' },
  { value: 'teal', label: 'Verde-água' },
  { value: 'blue', label: 'Azul' },
  { value: 'indigo', label: 'Anil' },
  { value: 'purple', label: 'Roxo' },
  { value: 'pink', label: 'Rosa' },
] as const;
export type TagColor = (typeof TAG_COLORS)[number]['value'];

/** Etiqueta aplicada, como vem nas listas e fichas. */
export interface TagRef {
  id: string;
  name: string;
  color: TagColor;
}
/** Etiqueta do cadastro, com o uso de cada tipo de registro (só para administradores; os demais recebem zero). */
export interface Tag extends TagRef {
  usage: Record<TagEntity, number>;
}

/** Cor da bolinha: a paleta do Tailwind, a mesma nos dois temas. */
export const tagColorVar = (color: string) =>
  `var(--color-${color === 'gray' ? 'slate' : TAG_COLORS.some((c) => c.value === color) ? color : 'slate'}-500)`;

export const tagsKey = ['tags'] as const;
export function useTags(enabled = true) {
  return useQuery({
    queryKey: tagsKey,
    enabled,
    staleTime: 60_000,
    queryFn: ({ signal }) => api.get<Tag[]>('/tags', undefined, { signal }),
  });
}

/** Grupo "Etiquetas" do botão de filtros das listas (várias, separadas por vírgula na URL). */
export function tagFilterGroup(tags: TagRef[] | undefined): FilterGroup | null {
  if (!tags?.length) return null;
  return {
    key: 'tagIds',
    title: 'Etiquetas',
    multiple: true,
    options: tags.map((tag) => ({ value: tag.id, label: tag.name })),
  };
}

/** Listas e fichas que mostram etiquetas, para atualizar depois de etiquetar. */
export function invalidateTagged(qc: QueryClient, entity: TagEntity) {
  void qc.invalidateQueries({ queryKey: tagsKey });
  const keys: Record<TagEntity, string> = {
    CONTACT: 'contacts',
    MATTER: 'matters',
    CONSULTATION: 'consultations',
  };
  void qc.invalidateQueries({ queryKey: [keys[entity]] });
}
