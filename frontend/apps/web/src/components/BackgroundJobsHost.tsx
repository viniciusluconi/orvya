import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useToast } from '@orvya/ui';
import {
  jobRunningText,
  jobSummary,
  jobToastId,
  restoreBackgroundJobs,
  setBackgroundJobNotifier,
} from '@/lib/backgroundJobs';

/**
 * Ações em segundo plano do app: retoma as da sessão e mantém um único aviso por ação, do
 * "processando" (com o progresso real) à conclusão, mesmo fora da página que a iniciou.
 */
export function BackgroundJobsHost() {
  const toast = useToast();
  const qc = useQueryClient();
  useEffect(() => {
    // Só reenvia o aviso quando o texto muda (não recria a cada consulta um aviso que a pessoa dispensou).
    const shown = new Map<string, string>();
    setBackgroundJobNotifier({
      progress: (job) => {
        const text = jobRunningText(job);
        if (shown.get(job.key) === text) return;
        shown.set(job.key, text);
        toast.loading(text, {
          id: jobToastId(job.key),
          description: 'Continua em segundo plano: você pode usar o app normalmente.',
        });
      },
      done: (job, status, override) => {
        shown.delete(job.key);
        toast.result(override ?? jobSummary(job, status), { id: jobToastId(job.key) });
        for (const key of job.invalidate) void qc.invalidateQueries({ queryKey: key });
      },
    });
    restoreBackgroundJobs();
    return () => setBackgroundJobNotifier(null);
  }, [toast, qc]);
  return null;
}
