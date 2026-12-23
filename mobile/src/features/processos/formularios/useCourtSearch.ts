import { isValidCnj, onlyDigits, type MatterLookupResult } from '@orvya/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useToast } from '@/components/Toast';
import { api, ApiError } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { isOffline } from '@/lib/errors';
import { courtError } from '../rules';
import { courtDataPatch, type MatterValues } from './matterForm';
import { useLatest } from './useLatest';

/** O tribunal é lido na hora do pedido, e alguns levam mais de um minuto. */
export const COURT_TIMEOUT = 150_000;

/**
 * "Buscar dados": lê a capa do processo no tribunal e preenche o que a pessoa não mexeu enquanto esperava. O formulário
 * segue livre durante a busca; mudar o número ou o tipo, cancelar ou sair da tela descarta a resposta.
 */
export function useCourtSearch(
  values: MatterValues,
  onFound: (patch: Partial<MatterValues>) => void,
  onInvalidNumber: (message: string) => void,
) {
  const perms = usePerms();
  const toast = useToast();
  const latest = useLatest(values);
  const request = useRef<AbortController>(null);
  const [searching, setSearching] = useState(false);
  const cancel = useCallback(() => request.current?.abort(), []);
  useEffect(() => cancel, [cancel, values.cnjNumber, values.type]);

  const search = async () => {
    const before = values;
    const cnjNumber = onlyDigits(before.cnjNumber);
    if (!isValidCnj(cnjNumber)) {
      onInvalidNumber('Informe um número CNJ válido para buscar os dados.');
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setSearching(true);
    try {
      const found = await api.post<MatterLookupResult>(
        '/matters/lookup',
        { cnjNumber, courtId: before.court?.id ?? null },
        { signal: controller.signal, timeout: COURT_TIMEOUT },
      );
      if (controller.signal.aborted) return;
      onFound(courtDataPatch(before, latest.current, found));
      toast.success('Os dados encontrados foram preenchidos. Revise os campos antes de salvar.');
    } catch (error) {
      if (controller.signal.aborted) return;
      const number = error instanceof ApiError ? error.fieldErrors.cnjNumber : undefined;
      if (number) onInvalidNumber(number);
      else
        toast.error(
          isOffline(error) && error.timedOut
            ? 'O tribunal não respondeu agora. Tente novamente em instantes.'
            : courtError(error),
        );
    } finally {
      if (request.current === controller) setSearching(false);
    }
  };

  return {
    available: perms.feature('lawsuitSearch') && values.type === 'LAWSUIT',
    searching,
    search: () => void search(),
    cancel,
  };
}
