// Política de senha: mínimo de 6 caracteres, sem exigência de complexidade.
export const PASSWORD_MIN_LENGTH = 6;
export const PASSWORD_MIN_MESSAGE = `A senha deve ter pelo menos ${PASSWORD_MIN_LENGTH} caracteres.`;

export function passwordProblem(password: string, _email?: string): string | null {
  if (!password || password.length < PASSWORD_MIN_LENGTH) return PASSWORD_MIN_MESSAGE;
  return null;
}
