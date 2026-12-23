import type { IconName } from '@/components/Icon';

export type SearchType =
  | 'lawsuit'
  | 'case'
  | 'contact'
  | 'consultation'
  | 'deadline'
  | 'hearing'
  | 'task'
  | 'event'
  | 'appeal'
  | 'incident';

/** Item de GET /search. */
export interface SearchResult {
  id: string;
  title: string;
  type: SearchType;
  subtitle: string | null;
  /** Endereço do web; `openAppLink` leva à tela do app. */
  link: string;
}

/**
 * Tipos de resultado, com o nome da aba e o do grupo. Os que mais se procura no telefone vêm primeiro: na ordem do
 * servidor, os contatos ficariam depois de todos os processos e atividades.
 */
export const TYPES: { value: SearchType; label: string; group: string; icon: IconName }[] = [
  { value: 'lawsuit', label: 'Judiciais', group: 'Processos judiciais', icon: 'landmark' },
  { value: 'case', label: 'Extrajudiciais', group: 'Processos extrajudiciais', icon: 'briefcase' },
  { value: 'contact', label: 'Contatos', group: 'Contatos', icon: 'user' },
  { value: 'consultation', label: 'Atendimentos', group: 'Atendimentos', icon: 'user-sound' },
  { value: 'deadline', label: 'Prazos', group: 'Prazos', icon: 'stopwatch' },
  { value: 'hearing', label: 'Audiências', group: 'Audiências', icon: 'gavel' },
  { value: 'task', label: 'Tarefas', group: 'Tarefas', icon: 'clipboard-list' },
  { value: 'event', label: 'Eventos', group: 'Eventos', icon: 'calendar-alt' },
  { value: 'appeal', label: 'Recursos', group: 'Recursos', icon: 'layer-group' },
  { value: 'incident', label: 'Desdobramentos', group: 'Desdobramentos', icon: 'sitemap' },
];
