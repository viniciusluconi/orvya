import type { IconName } from '@orvya/ui';

/**
 * Ícones do menu principal do escritório, todos regulares (contorno) e sem repetir o desenho de outro destino nem o de
 * outra função no menu do Console Admin. Atendimentos é a pessoa falando (o registro das conversas com os clientes).
 * Assinatura digital (pela conta ODSign do escritório) usa a marca do ODSign no mesmo traço dos demais (desde 10/12/2026;
 * antes o `file-signature`).
 */
export const APP_NAV_ICONS = {
  // Área de trabalho: o `layout-dashboard` (desde 15/12/2026; antes o `computer`, o monitor do Lucide).
  workspace: 'layout-dashboard',
  calendar: 'calendar-alt',
  contacts: 'user',
  consultations: 'user-sound',
  matters: 'folder',
  financial: 'dollar-sign',
  charges: 'hand-holding-usd',
  calculations: 'calculator',
  documents: 'file-alt',
  publications: 'bullhorn',
  // Monitor de buscas (botão do cabeçalho): o `globe` (desde 15/12/2026; antes o `monitor-cloud` desde 11/12/2026, o
  // `cast` de transmissão, o wifi do monitoramento do processo e binóculos até 29/11/2026). Os avisos de movimentação do
  // processo seguem este mesmo ícone (alerts/alertIcons.ts).
  searches: 'globe',
  reports: 'analytics',
  settings: 'cog',
  signatures: 'odsign',
} as const satisfies Record<string, IconName>;
