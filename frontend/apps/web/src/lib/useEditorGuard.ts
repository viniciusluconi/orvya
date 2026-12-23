import { useRef } from 'react';
import { useDraftGuard } from '@orvya/ui';

const plain = (item: unknown): item is Record<string, unknown> =>
  !!item && typeof item === 'object' && Object.getPrototypeOf(item) === Object.prototype;
const empty = (item: unknown) =>
  item === undefined ||
  item === null ||
  item === '' ||
  (Array.isArray(item) ? item.length === 0 : plain(item) && Object.keys(item).length === 0);

/**
 * Conteúdo sem o que está vazio: um campo que passa de ausente a `''` ao aparecer na tela não é uma alteração da pessoa.
 * As posições das listas continuam (uma linha nova, ainda em branco, conta como alteração) e a ordem das chaves não importa.
 */
function content(item: unknown): unknown {
  if (item instanceof File) return [item.name, item.size, item.lastModified];
  if (Array.isArray(item)) return item.map(content);
  if (!plain(item)) return item;
  return Object.fromEntries(
    Object.entries(item)
      .map(([key, value]) => [key, content(value)] as const)
      .filter(([, value]) => !empty(value))
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  );
}

/** Texto que identifica o conteúdo de um formulário, para comparar com o que foi carregado ou salvo. */
export function contentSignature(value: unknown) {
  const item = content(value);
  return empty(item) ? '' : JSON.stringify(item);
}

/** Baseline em memória; inclua também arquivos, arrays e controles fora do RHF. */
export function useEditorGuard(value: unknown, pending = false, enabled = true, remoteValue?: unknown) {
  const signature = contentSignature(value);
  const baseline = useRef(signature);
  const hydrating = useRef(false);
  if (!enabled) baseline.current = signature;
  if (hydrating.current) {
    baseline.current = signature;
    hydrating.current = false;
  }
  const dirty = signature !== baseline.current;
  const remoteSignature = JSON.stringify(remoteValue);
  const remoteBaseline = useRef(remoteSignature);
  if (!dirty) remoteBaseline.current = remoteSignature;
  const guard = useDraftGuard(dirty, pending);
  return {
    dirty,
    remoteChanged: dirty && remoteSignature !== remoteBaseline.current,
    close: guard.close,
    commit() {
      baseline.current = signature;
      guard.commit();
    },
    /** O que o servidor devolveu depois do próprio salvar não é mudança de outra sessão, mesmo com edição em curso. */
    adoptRemote(saved: unknown) {
      remoteBaseline.current = JSON.stringify(saved);
    },
    hydrate() {
      hydrating.current = true;
    },
  };
}
