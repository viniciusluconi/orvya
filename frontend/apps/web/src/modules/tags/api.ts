import { useQuery, type QueryClient } from '@tanstack/react-query';
import type { FilterGroup } from '@orvya/ui';
import { api } from '@/lib/api';

/** Registros que recebem etiquetas (backend: Tags\Schemas::ENTITIES). */
export type TagEntity = 'CONTACT' | 'MATTER' | 'CONSULTATION';

/**
 * Paleta fixa das etiquetas (backend: Tags\Schemas::COLORS): as famílias de cor da marca. O tema do app prende as demais
 * paletas do Tailwind a estas (roxo vira cinza, rosa vira vermelho…), então só elas saem diferentes entre si.
 */
export const TAG_COLORS = [
  { value: 'gray', label: 'Cinza' },
  { value: 'red', label: 'Vermelho' },
  { value: 'amber', label: 'Laranja' },
  { value: 'yellow', label: 'Amarelo' },
  { value: 'green', label: 'Verde' },
  { value: 'blue', label: 'Azul' },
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

/**
 * Cor de cada etiqueta: o fundo da badge (e a bolinha dos filtros e seletores) e o texto, claro ou escuro, o que der
 * mais contraste nesse fundo (ao menos 4,5:1, o mínimo de leitura). Classes escritas por extenso, para o Tailwind
 * gerá-las; uma cor desconhecida cai no cinza.
 */
const TAG_STYLE: Record<TagColor, { bg: string; text: string }> = {
  gray: { bg: 'bg-slate-600', text: 'text-white' },
  red: { bg: 'bg-red-600', text: 'text-white' },
  amber: { bg: 'bg-amber-400', text: 'text-black' },
  // O amarelo do Tailwind está preso ao âmbar no tema (shadcn.css): o dourado da identidade (16/12/2026, "Em análise").
  yellow: { bg: 'bg-[color:var(--identity-priority-gold)]', text: 'text-black' },
  green: { bg: 'bg-green-600', text: 'text-white' },
  blue: { bg: 'bg-blue-700', text: 'text-white' },
};
const styleOf = (color: string) => TAG_STYLE[color as TagColor] ?? TAG_STYLE.gray;
export const tagDotClass = (color: string) => styleOf(color).bg;
export const tagBadgeClass = (color: string) => `${styleOf(color).bg} ${styleOf(color).text}`;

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
