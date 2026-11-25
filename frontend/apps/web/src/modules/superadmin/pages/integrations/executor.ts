import { dateTime } from '@/lib/format';
import type { ExecutorTask } from './types';

/** Nome de cada tarefa do executor de revisões, para o painel dizer com o que ele está ocupado. */
export const EXECUTOR_TASK_LABEL: Record<string, string> = {
  'git.status': 'leitura do repositório',
  'git.commit': 'commit',
  'git.push': 'envio ao GitHub',
  'git.pull': 'pull do GitHub',
  'github.test': 'teste do GitHub',
  'anthropic.test': 'teste do Claude Code',
  'codex.login': 'conexão com o ChatGPT',
  'codex.test': 'teste do Codex CLI',
  'release.notes': 'geração das notas da versão',
  'release.changelog': 'gravação das notas no CHANGELOG.md',
  'assistant.reference': 'referência do produto do assistente',
};

/** "commit em andamento desde 11/11/2026 21:25". */
export const executorTaskText = (task: ExecutorTask) => `${EXECUTOR_TASK_LABEL[task.kind] ?? task.kind} em andamento desde ${dateTime(task.startedAt)}`;
