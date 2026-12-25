import { orvya } from '@/android/native';

/** Com o bloqueio ligado, a lista de apps recentes mostra uma folha em branco no lugar da tela do escritório. */
export const hideFromRecents = (hidden: boolean): void =>
  void orvya.hideFromRecents(hidden).catch(() => undefined);
