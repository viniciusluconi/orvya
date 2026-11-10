import { useLayoutEffect } from 'react';
const positions = new Map<string, number>();
/** Mantém a posição de cada área ao alternar ou voltar de um registro relacionado. */
export function useMatterSectionScroll(matterId: string, section: string, ready: boolean) {
  useLayoutEffect(() => {
    if (!ready) return;
    const key = `${matterId}:${section}`;
    const top = positions.get(key) ?? 0;
    if (window.scrollY !== top) window.scrollTo({ top, behavior: 'auto' });
    const save = () => positions.set(key, window.scrollY);
    window.addEventListener('scroll', save, { passive: true });
    return () => {
      window.removeEventListener('scroll', save);
      if (positions.size > 100) positions.delete(positions.keys().next().value!);
    };
  }, [matterId, section, ready]);
}
