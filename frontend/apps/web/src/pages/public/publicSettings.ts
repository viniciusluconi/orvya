import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';

/**
 * Configurações públicas das telas de acesso. `smsVerificationEnabled`: SMS+ ligado (código de acesso por SMS, cadastro
 * confirmado por SMS e recuperação de senha também por SMS).
 */
export type PublicSettings = {
  signupEnabled: boolean;
  googleLoginEnabled?: boolean;
  smsVerificationEnabled?: boolean;
  offer?: { trialEnabled: boolean; trialDays: number; cardRequiredForTrial?: boolean };
};

/** Linha do teste grátis ("10 dias grátis, sem exigência de cartão de crédito"); só promete "sem cartão" quando é verdade. */
export function trialLine(offer: PublicSettings['offer'], card = 'sem exigência de cartão de crédito') {
  if (!offer?.trialEnabled) return null;
  return `${offer.trialDays} dias grátis${offer.cardRequiredForTrial ? '' : `, ${card}`}`;
}

export const usePublicSettings = () =>
  useQuery({ queryKey: ['public', 'settings'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<PublicSettings>('/public/settings', undefined, { signal }), retry: false });

/**
 * E-mail levado de uma tela de acesso para outra (cadastro → login, login → recuperar senha) pelo estado da navegação,
 * nunca pelo endereço: não fica no histórico, nos registros do servidor nem no Referer.
 */
export function navigationEmail(state: unknown): string {
  const value = (state as { email?: unknown } | null)?.email;
  return typeof value === 'string' ? value.trim().slice(0, 254) : '';
}
