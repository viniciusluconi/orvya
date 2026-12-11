import type { IconName } from '@orvya/ui';

/**
 * Ícones do menu principal do escritório, todos regulares (contorno) e sem repetir o desenho de outro destino nem o de
 * outra função no menu do Console Admin. Atendimentos é a pessoa falando (o registro das conversas com os clientes).
 * Assinatura digital (pela conta ODSign do escritório) usa a marca do ODSign no mesmo traço dos demais (desde 10/12/2026;
 * antes o `file-signature`).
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
  // Monitor de buscas: o `monitor-cloud` (desde 11/12/2026; antes o `cast` de transmissão, o wifi do monitoramento do
  // processo e binóculos até 29/11/2026). Os avisos de movimentação do processo seguem este mesmo ícone
  // (alerts/alertIcons.ts).
  searches: 'monitor-cloud',
  reports: 'analytics',
  settings: 'cog',
  signatures: 'odsign',
} as const satisfies Record<string, IconName>;
