import { cloneElement, isValidElement, type ReactNode } from 'react';
import type { IconName } from '@orvya/ui';

/**
 * Ícones do menu principal do escritório, todos regulares (contorno) e sem repetir o desenho de outro destino nem o de
 * outra função no menu do Super Admin. Atendimentos é a pessoa falando (o registro das conversas com os clientes); o
 * fone de atendimento fica com o suporte do Super Admin. Assinaturas eletrônicas (pela conta ODSign do escritório) usa
 * um ícone comum, como os demais itens.
 */
export const APP_NAV_ICONS = {
  workspace: 'space_dashboard',
  crm: 'view_kanban',
  calendar: 'calendar_month',
  contacts: 'person',
  consultations: 'record_voice_over',
  matters: 'folder',
  financial: 'paid',
  charges: 'hand_coins',
  calculations: 'calculate',
  documents: 'description',
  publications: 'inbox',
  reports: 'analytics',
  settings: 'settings',
  signatures: 'ink_pen',
} as const satisfies Record<string, IconName>;

/**
 * Ícone de um item do menu lateral: sempre o regular (contorno), também no item ativo, que se distingue pelo fundo e
 * pelo rótulo em semibold. O preenchido (FILL 1) destoava do pacote de ícones no menu.
 */
export function navIcon(icon: ReactNode): ReactNode {
  return isValidElement<{ filled?: boolean }>(icon) ? cloneElement(icon, { filled: false }) : icon;
}
