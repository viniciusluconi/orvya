import { useEffect, useState } from 'react';
import type { TabBarItem } from '@/components/TabBar';
import { useAssistant } from '@/features/assistente/status';
import { useReceivedBadge } from '@/features/publicacoes/queries';
import { useMe, usePerms } from '@/lib/auth';
import { storage } from '@/lib/storage';

export type Tab = Omit<TabBarItem, 'spoken'>;

/**
 * As abas do app, na mesma ordem na barra de baixo e no menu lateral. Publicações depende do plano e do perfil da pessoa; o
 * Assistente, de o escritório o ter.
 */
export function useTabs(): Tab[] {
  const perms = usePerms();
  const publications = perms.feature('publications') && perms.can('publications.access');
  const received = useReceivedBadge(publications);
  const assistant = useAssistantTab();
  const tabs: Tab[] = [
    { name: 'inicio', label: 'Início', icon: 'home' },
    { name: 'agenda', label: 'Agenda', icon: 'calendar-alt' },
    { name: 'processos', label: 'Processos', icon: 'folder' },
  ];
  if (publications)
    tabs.push({ name: 'publicacoes', label: 'Publicações', icon: 'bullhorn', badge: received });
  if (assistant) tabs.push({ name: 'assistente', label: 'Assistente', icon: 'assistant' });
  return tabs;
}

/** Último escritório que tinha o Assistente neste aparelho. */
const LAST = 'assistente-do-escritorio';

/** Até o servidor responder, vale a última resposta dele: a barra não muda de tamanho a cada abertura do app. */
function useAssistantTab(): boolean {
  const office = useMe().tenant?.id ?? null;
  const assistant = useAssistant();
  const [last] = useState(() => storage.get<string | null>(LAST));
  const answered = !assistant.loading && !assistant.error;
  const visible = assistant.visible('copilot');
  useEffect(() => {
    if (answered) storage.set(LAST, visible ? office : null);
  }, [answered, visible, office]);
  return answered ? visible : !!office && last === office;
}
