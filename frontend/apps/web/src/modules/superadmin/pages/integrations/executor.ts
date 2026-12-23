import { dateTime } from '@/lib/format';
import type { ExecutorTask } from './types';

/** Nome de cada tarefa do executor do repositório, para o painel dizer com o que ele está ocupado. */
export const EXECUTOR_TASK_LABEL: Record<string, string> = {
  'git.status': 'leitura do repositório',
  'git.message': 'mensagem do commit',
  'git.commit': 'commit',
  'git.push': 'envio ao GitHub',
  'git.pull': 'pull do GitHub',
  'github.test': 'teste do GitHub',
  'release.changelog': 'gravação das notas no CHANGELOG.md',
};

/** "commit em andamento desde 11/11/2026 21:25". */
export const executorTaskText = (task: ExecutorTask) =>
  `${EXECUTOR_TASK_LABEL[task.kind] ?? task.kind} em andamento desde ${dateTime(task.startedAt)}`;
