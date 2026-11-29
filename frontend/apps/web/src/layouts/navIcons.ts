import type { IconName } from '@orvya/ui';

/**
 * Ícones do menu principal do escritório, todos regulares (contorno) e sem repetir o desenho de outro destino nem o de
 * outra função no menu do Super Admin. Atendimentos é a pessoa falando (o registro das conversas com os clientes);
 * o fone de atendimento fica com o suporte do Super Admin. Assinaturas eletrônicas (pela conta ODSign do escritório) usa
 * um ícone comum, como os demais itens.
 */
export const APP_NAV_ICONS = {
  workspace: 'computer',
  calendar: 'calendar-alt',
  contacts: 'user',
  consultations: 'user-sound',
  matters: 'folder',
  financial: 'dollar-sign',
  charges: 'hand-holding-usd',
  calculations: 'calculator',
  documents: 'file-alt',
  publications: 'bullhorn',
  // Monitor de buscas: o mesmo wifi do monitoramento do processo (desde 29/11/2026; antes binóculos).
  searches: 'wifi',
  reports: 'analytics',
  settings: 'cog',
  signatures: 'file-signature',
} as const satisfies Record<string, IconName>;
