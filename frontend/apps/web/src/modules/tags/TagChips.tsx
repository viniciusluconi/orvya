import { Badge, Tooltip } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { tagBadgeClass, tagDotClass, type TagRef } from './api';

/** Bolinha da cor da etiqueta (decorativa: o nome vem ao lado). */
export function TagDot({ color }: { color: string }) {
  return <span className={cn('inline-block size-2 shrink-0 rounded-full', tagDotClass(color))} aria-hidden />;
}

/** Uma etiqueta: selo com o fundo na cor da etiqueta e o texto claro ou escuro, pelo contraste. */
export function TagChip({ tag }: { tag: TagRef }) {
  return (
    <Badge tone="neutral" className={cn('max-w-40 outline-0', tagBadgeClass(tag.color))} data-tag={tag.id}>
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
