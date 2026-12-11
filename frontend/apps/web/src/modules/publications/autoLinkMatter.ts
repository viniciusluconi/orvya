import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useToast } from '@orvya/ui';
import { LAWSUIT_MONITOR_PENDING_STATUSES, onlyDigits } from '@orvya/shared';
import { api, errorMessage } from '@/lib/api';
import type { LawsuitSearch } from '@/modules/lawsuitSearch/api';

/** Intervalo entre as leituras da busca e o tempo máximo que a tela espera por ela (a busca segue no servidor). */
const POLL_MS = 3000;
const WAIT_MS = 3 * 60_000;

const wait = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(signal.reason);
      },
      { once: true },
    );
  });

/**
 * Busca o processo da publicação nos tribunais pelo número CNJ (a mesma busca do Monitor de buscas), cadastra o
 * processo encontrado (partes e andamentos, sem ligar o monitoramento) e vincula a publicação a ele. Sem resultado, a
 * pessoa pode cadastrar o processo à mão, com o número preenchido. Se a busca demorar mais que a espera da tela, ela
 * continua no Monitor de buscas, de onde o processo pode ser importado depois.
 */
export function useAutoLinkMatter(onLinked: () => void) {
  const toast = useToast();
  const navigate = useNavigate();
  const [running, setRunning] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const start = useCallback(
    async (publication: { id: string; cnjNumber: string | null }) => {
      if (abort.current || !publication.cnjNumber) return;
      const controller = new AbortController();
      abort.current = controller;
      const { signal } = controller;
      const cnj = onlyDigits(publication.cnjNumber);
      const register = () =>
        navigate(
          `/app/matters/new?${new URLSearchParams({ type: 'LAWSUIT', cnj, returnTo: '/app/publications' })}`,
        );
      setRunning(publication.id);
      const toastId = toast.loading('Buscando o processo nos tribunais…');
      try {
        const created = await api.post<{ items: { id: string }[] }>('/lawsuit-monitors', {
          mode: 'CNJ',
          cnjNumbers: [cnj],
        });
        const searchId = created.items[0]?.id;
        if (!searchId) throw new Error('A busca não foi iniciada.');
        let search: LawsuitSearch | null = null;
        for (const deadline = Date.now() + WAIT_MS; Date.now() < deadline;) {
          search = await api.get<LawsuitSearch>(
            `/lawsuit-monitors/${encodeURIComponent(searchId)}`,
            undefined,
            {
              signal,
            },
          );
          if (!LAWSUIT_MONITOR_PENDING_STATUSES.includes(search.status)) break;
          await wait(POLL_MS, signal);
        }
        if (!search || LAWSUIT_MONITOR_PENDING_STATUSES.includes(search.status)) {
          toast.info(
            'A busca ainda está em andamento. Importe o processo pelo Monitor de buscas quando terminar.',
            {
              id: toastId,
              action: { label: 'Monitor de buscas', onClick: () => navigate('/app/lawsuit-search/results') },
            },
          );
          return;
        }
        const result =
          search.result.find((item) => onlyDigits(item.cnjNumber) === cnj) ?? search.result[0] ?? null;
        let matterId = search.matterId ?? result?.importedMatterId ?? null;
        if (!matterId && result) {
          toast.loading('Processo encontrado. Cadastrando e vinculando…', { id: toastId });
          const imported = await api.post<{ id: string }>(
            `/lawsuit-monitors/${encodeURIComponent(searchId)}/import`,
            { resultIndex: result.resultIndex, monitor: false },
          );
          matterId = imported.id;
        }
        if (!matterId) {
          toast.error(
            search.status === 'FAILED'
              ? search.errorMessage || 'Não foi possível consultar os tribunais agora.'
              : 'Processo não encontrado nos tribunais.',
            { id: toastId, action: { label: 'Cadastrar processo', onClick: register } },
          );
          return;
        }
        // A importação só vincula sozinha quando o processo é novo: o vínculo explícito vale nos dois casos.
        await api.post(`/publications/${publication.id}/link`, { matterId });
        const id = matterId;
        toast.success('Processo cadastrado e vinculado à publicação.', {
          id: toastId,
          action: { label: 'Abrir processo', onClick: () => navigate(`/app/matters/${id}`) },
        });
        onLinked();
      } catch (error) {
        if (signal.aborted) {
          toast.dismiss(toastId);
          return;
        }
        toast.error(errorMessage(error), {
          id: toastId,
          action: { label: 'Cadastrar processo', onClick: register },
        });
      } finally {
        if (abort.current === controller) abort.current = null;
        setRunning(null);
      }
    },
    [navigate, onLinked, toast],
  );

  return { start, running };
}
