import { Badge, Tooltip } from '@orvya/ui';
import { tagColorVar, type TagRef } from './api';

/** Bolinha da cor da etiqueta (decorativa: o nome vem ao lado). */
export function TagDot({ color }: { color: string }) {
  return (
    <span
      className="inline-block size-2 shrink-0 rounded-full"
      style={{ background: tagColorVar(color) }}
      aria-hidden
    />
  );
}

/** Uma etiqueta: selo neutro com a bolinha da cor. */
export function TagChip({ tag }: { tag: TagRef }) {
  return (
    <Badge tone="neutral" className="max-w-40 gap-1.5" data-tag={tag.id}>
      <TagDot color={tag.color} />
      <span className="truncate">{tag.name}</span>
    </Badge>
  );
}

/**
 * Etiquetas de um registro. Nas listas (`max`), mostra as primeiras e um "+N" com as demais na dica, para a linha não
 * crescer.
 */
export function TagChips({ tags, max }: { tags?: TagRef[] | null; max?: number }) {
  if (!tags?.length) return null;
  const shown = max ? tags.slice(0, max) : tags;
  const rest = tags.slice(shown.length);
  return (
    <span className="inline-flex max-w-full flex-wrap items-center gap-1" aria-label="Etiquetas">
      {shown.map((tag) => (
        <TagChip key={tag.id} tag={tag} />
      ))}
      {rest.length > 0 && (
        <Tooltip content={rest.map((tag) => tag.name).join(', ')}>
          <span className="inline-flex">
            <Badge tone="neutral">+{rest.length}</Badge>
          </span>
        </Tooltip>
      )}
    </span>
  );
}
