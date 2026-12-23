import type { PasswordResetChallenge } from '@orvya/shared';
import { api } from '@/lib/api';
import type { ResetRequest } from './RecoveryLayout';

/** Pede o código. O servidor responde igual para um e-mail sem conta, para não revelar quem tem uma. */
export async function requestReset(email: string): Promise<ResetRequest> {
  return { ...(await api.post<PasswordResetChallenge>('/auth/forgot-password', { email })), email };
}
