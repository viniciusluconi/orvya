import { cloneElement, isValidElement, type ReactNode } from 'react';
import type { IconName } from '@orvya/ui';

/**
 * Ícones do menu principal do escritório; o item ativo mostra a variante preenchida de cada um (`navIcon`). Assinaturas
 * eletrônicas (pela conta ODSign do escritório) usa um ícone comum, como os demais itens.
 */
export const APP_NAV_ICONS = {
  workspace: 'space_dashboard',
  crm: 'view_kanban',
  calendar: 'calendar_month',
  contacts: 'person',
  consultations: 'support_agent',
  matters: 'folder',
  financial: 'paid',
  charges: 'hand_coins',
  calculations: 'calculate',
  documents: 'description',
  publications: 'inbox',
  reports: 'analytics',
  settings: 'settings',
  signatures: 'signature',
} as const satisfies Record<string, IconName>;

/**
 * Ícone de um item do menu lateral: preenchido (FILL 1) no item ativo e vazado nos demais, como a navegação do
 * Material 3. A forma muda junto com a cor, e o destino atual não depende só do azul para ser reconhecido.
 */
export function navIcon(icon: ReactNode, active: boolean): ReactNode {
  return isValidElement<{ filled?: boolean }>(icon) ? cloneElement(icon, { filled: active }) : icon;
}
