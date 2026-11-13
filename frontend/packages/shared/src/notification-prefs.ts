/**
 * E-mails que só saem com opção explícita do usuário; os demais saem até serem desligados. O resumo de tarefas
 * atrasadas é diário: por e-mail só para quem escolhe (mesma lista de NotificationPrefs.php).
 */
const EMAIL_OPT_IN_KEYS = new Set(['movements', 'overdueTasks']);

export function emailPrefEnabled(email: Record<string, unknown> | null | undefined, key: string): boolean {
  const value = email?.[key];
  return EMAIL_OPT_IN_KEYS.has(key) ? value === true : value !== false;
}
