import { useQuery } from '@tanstack/react-query';
import type { IconName } from '@/components/Icon';
import { Tabs } from '@/components/Tabs';
import { api } from '@/lib/api';

export type ViewModule = 'CONTACTS' | 'MATTERS' | 'CONSULTATIONS' | 'TASKS' | 'CHARGES';

/** Uma aba: as fixas de cada lista e as visões salvas da pessoa, da equipe ou do escritório. */
export interface ViewChoice {
  id: string;
  name: string;
  icon?: IconName;
  /** Filtros da visão, com os mesmos nomes e valores do web. Abrir uma visão troca todos os filtros da lista. */
  params: Record<string, string>;
}

interface SavedView {
  id: string;
  name: string;
  visibility: 'PERSONAL' | 'TEAM' | 'OFFICE';
  teamName: string | null;
  config: { params: Record<string, string> };
}

/** O ícone diz quem vê a visão: só a pessoa, a equipe ou o escritório. */
const ICONS: Record<SavedView['visibility'], IconName> = {
  PERSONAL: 'filter',
  TEAM: 'users',
  OFFICE: 'building',
};

/** O mesmo que o ícone, em palavras, para o VoiceOver. */
const audienceOf = ({ visibility, teamName }: SavedView) =>
  visibility === 'OFFICE' ? 'escritório' : visibility === 'TEAM' ? `equipe ${teamName ?? ''}` : undefined;

/** Barra de visões acima de uma lista: as fixas primeiro e, depois, as salvas no web. */
export function ViewTabs({
  module,
  defaults,
  value,
  onOpen,
}: {
  module: ViewModule;
  defaults: ViewChoice[];
  /** Visão aberta. */
  value: string;
  onOpen: (view: ViewChoice) => void;
}) {
  // Sem resposta, a lista segue só com as visões fixas.
  const { data: saved = [] } = useQuery({
    queryKey: ['saved-views', module],
    queryFn: ({ signal }) => api.get<SavedView[]>('/saved-views', { module }, { signal }),
    staleTime: 60_000,
  });
  const views: (ViewChoice & { audience?: string })[] = [
    ...defaults,
    ...saved.map((view) => ({
      id: view.id,
      name: view.name,
      icon: ICONS[view.visibility],
      audience: audienceOf(view),
      params: view.config.params,
    })),
  ];
  // Uma visão apagada no web volta para a primeira aba.
  const current = views.find((view) => view.id === value) ?? views[0];
  const open = (id: string) => {
    const view = views.find((choice) => choice.id === id);
    if (view) onOpen(view);
  };
  return (
    <Tabs
      items={views.map(({ id, name, icon, audience }) => ({
        value: id,
        label: name,
        icon,
        description: audience,
      }))}
      value={current?.id ?? ''}
      onChange={open}
      // Tocar de novo na visão aberta desfaz os filtros mudados depois dela, como no web.
      onReselect={open}
    />
  );
}
