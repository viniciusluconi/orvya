import { useRef } from 'react';
import { useDraftGuard } from '@orvya/ui';

/** Baseline em memória; inclua também arquivos, arrays e controles fora do RHF. */
export function useEditorGuard(value: unknown, pending = false, enabled = true, remoteValue?: unknown) {
  const signature = JSON.stringify(value, (_key, item) => item instanceof File ? [item.name, item.size, item.lastModified] : item);
  const baseline = useRef(signature);
  const hydrating = useRef(false);
  if (!enabled) baseline.current = signature;
  if (hydrating.current) { baseline.current = signature; hydrating.current = false; }
  const dirty = signature !== baseline.current;
  const remoteSignature = JSON.stringify(remoteValue);
  const remoteBaseline = useRef(remoteSignature);
  if (!dirty) remoteBaseline.current = remoteSignature;
  const guard = useDraftGuard(dirty, pending);
  return {
    dirty,
    remoteChanged: dirty && remoteSignature !== remoteBaseline.current,
    close: guard.close,
    commit() { baseline.current = signature; guard.commit(); },
    hydrate() { hydrating.current = true; },
  };
}
