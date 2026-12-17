import type { IconName } from '@orvya/ui/icons';

/** Itens do menu lateral de Configurações › Assistente, cada um com a sua página. */
export const CAPTAIN_CONFIG_SECTIONS = [
  { key: 'features', label: 'Funcionalidades', icon: 'sliders-h' },
  { key: 'access', label: 'Utilização', icon: 'users' },
  { key: 'usage', label: 'Uso e consumo', icon: 'chart-bar' },
  { key: 'assistant', label: 'Assistente do escritório', icon: 'captain' },
] as const satisfies readonly { key: string; label: string; icon: IconName }[];

export type CaptainConfigSection = (typeof CAPTAIN_CONFIG_SECTIONS)[number]['key'];

/** Subitens de «Assistente do escritório»: os assistentes e o que eles sabem. */
export const KNOWLEDGE_SECTIONS = [
  { key: 'assistants', label: 'Assistentes' },
  { key: 'documents', label: 'Documentos' },
  { key: 'responses', label: 'Perguntas' },
  { key: 'scenarios', label: 'Cenários' },
  { key: 'tools', label: 'Ferramentas' },
] as const;

export type KnowledgeSection = (typeof KNOWLEDGE_SECTIONS)[number]['key'];

export const captainConfigHref = (section: CaptainConfigSection, sub?: KnowledgeSection) =>
  `/app/config/captain/${section}${sub ? `/${sub}` : ''}`;
