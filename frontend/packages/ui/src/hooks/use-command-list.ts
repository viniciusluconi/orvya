import { useCallback, useId, useState } from 'react';

/** Liga campos externos (input/Tiptap) aos IDs acessíveis que o cmdk gera. */
export function useCommandList(active: number, revision: unknown) {
  const fallbackId = useId();
  const [ids, setIds] = useState({ listId: fallbackId, activeId: undefined as string | undefined });
  const ref = useCallback(
    (node: HTMLDivElement | null) => {
      if (!node) return;
      const option = node.querySelector<HTMLElement>(`[cmdk-item][data-value="${active}"]`);
      const next = { listId: node.id, activeId: option?.id };
      setIds((current) =>
        current.listId === next.listId && current.activeId === next.activeId ? current : next,
      );
      option?.scrollIntoView?.({ block: 'nearest' });
    },
    [active, revision],
  );
  return { ...ids, ref };
}
